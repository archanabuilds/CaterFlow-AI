import { prisma, withDatabaseRetry } from '../config/db.js';
import { AppError } from '../utils/AppError.js';
import { ALLOWED_ORDER_TRANSITIONS } from '../utils/constants.js';
import {
  assertValidUuid,
  getScopedRecordById,
  listScopedRecords,
  sanitizeBusinessPayload,
} from '../utils/crudFactory.js';
import { snapshotApprovedRecipesOnSelectedMenu } from '../utils/recipeSnapshot.js';
import { runIdempotentOperation } from '../utils/requestIdempotency.js';
import { logActivity } from './activityService.js';
import { buildCustomerStatusUpdateEntry } from './customerOrderService.js';
import { buildAuthoritativeOrderPricingSnapshot } from './pricingService.js';
import {
  deductStockForOrderPreparation,
  releaseReservationsForOrder,
  reserveStockForOrder,
} from './inventoryCheckService.js';

function computePaymentStatus(quotation, advancePayment, requestedStatus) {
  if (requestedStatus) return requestedStatus;
  if (advancePayment <= 0) return 'unpaid';
  if (advancePayment >= quotation) return 'paid';
  return 'partial';
}

function mapOrderStatusToEventStatus(orderStatus) {
  if (orderStatus === 'Cancelled') return 'cancelled';
  if (orderStatus === 'Completed') return 'completed';
  if (orderStatus === 'Preparing' || orderStatus === 'Ready') return 'in_prep';
  return 'scheduled';
}

export async function listOrders(businessId, query = {}) {
  const where = {};
  if (query.orderStatus && query.orderStatus !== 'all') where.orderStatus = query.orderStatus;
  if (query.paymentStatus && query.paymentStatus !== 'all') where.paymentStatus = query.paymentStatus;
  if (query.mealType && query.mealType !== 'all') where.mealType = query.mealType;
  if (query.search && query.search.trim()) {
    const q = query.search.trim();
    where.OR = [
      { orderNumber: { contains: q, mode: 'insensitive' } },
      { customerName: { contains: q, mode: 'insensitive' } },
      { venue: { contains: q, mode: 'insensitive' } },
      { phone: { contains: q, mode: 'insensitive' } },
      { eventType: { contains: q, mode: 'insensitive' } },
    ];
  }
  return listScopedRecords('order', businessId, where);
}

export async function getOrder(businessId, id) {
  return getScopedRecordById('order', businessId, id, 'Order', {
    customer: {
      select: { id: true, name: true, phone: true, email: true, address: true, companyName: true },
    },
  });
}

export async function createOrderIdempotent(businessId, payload, actorId, options = {}) {
  const rawClean = sanitizeBusinessPayload(payload);
  const effectiveKey = String(options.idempotencyKey || rawClean.idempotencyKey || '').trim() || null;
  const clean = { ...rawClean };
  delete clean.idempotencyKey;

  const menuCustomization = clean.menuCustomization;
  delete clean.menuCustomization;

  const findCommittedOrderByKey = async (fingerprint) => {
    if (!effectiveKey) {
      return null;
    }
    const recentLogs = await prisma.activityLog.findMany({
      where: {
        businessId,
        action: 'order.created',
        entityType: 'Order',
      },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    const match = recentLogs.find((entry) => entry?.metadata?.idempotencyKey === effectiveKey);
    if (!match || !match.entityId) {
      return null;
    }
    if (match.metadata?.payloadHash && match.metadata.payloadHash !== fingerprint) {
      throw new AppError(
        'Idempotency-Key was already used with different order data.',
        409,
        'IDEMPOTENCY_KEY_REUSE'
      );
    }
    return prisma.order.findFirst({
      where: { id: match.entityId, businessId },
    });
  };

  return runIdempotentOperation({
    businessId,
    scope: 'order.create',
    idempotencyKey: effectiveKey,
    payload: { ...clean, menuCustomization: menuCustomization || null },
    recoverExisting: findCommittedOrderByKey,
    execute: async (fingerprint) => {
      const workingClean = { ...clean };
      if (workingClean.packageId) {
        const authPricing = await buildAuthoritativeOrderPricingSnapshot({
          businessId,
          packageId: workingClean.packageId,
          guestCount: workingClean.guestCount,
          eventType: workingClean.eventType || '',
          menuCustomization: menuCustomization || {},
          requireCustomerVisible: false,
        });
        workingClean.packageId = authPricing.pkg.id;
        workingClean.packageName = authPricing.pkg.name;
        workingClean.pricingSnapshot = authPricing.pricingSnapshot;
        workingClean.originalSubtotal = authPricing.originalSubtotal;
        workingClean.discountAmount = authPricing.discountAmount;
        workingClean.appliedDiscountRuleId = authPricing.appliedDiscountRuleId;
        workingClean.appliedDiscountSnapshot = authPricing.appliedDiscountSnapshot;
        workingClean.quotation = authPricing.authoritativeTotal;
        if (!Array.isArray(workingClean.selectedMenu) || workingClean.selectedMenu.length === 0) {
          workingClean.selectedMenu = authPricing.selectedMenu;
        }
      } else {
        delete workingClean.packageId;
      }

      if (payload.advancePayment > workingClean.quotation) {
        throw new AppError('Advance payment cannot exceed quotation', 400, 'INVALID_PAYMENT');
      }

      let requestedCustomerId = payload.customerId || null;
      if (requestedCustomerId) {
        assertValidUuid(requestedCustomerId, 'Customer ID');
        const existingCust = await prisma.customer.findFirst({
          where: { id: requestedCustomerId, businessId },
          select: { id: true },
        });
        if (!existingCust) {
          throw new AppError('Associated customer not found', 404, 'NOT_FOUND');
        }
      }

      const paymentStatus = computePaymentStatus(
        workingClean.quotation,
        payload.advancePayment,
        payload.paymentStatus
      );

      const executeOrderCreate = async () => {
        if (effectiveKey) {
          const recovered = await findCommittedOrderByKey(fingerprint);
          if (recovered) {
            return recovered;
          }
        }

        const orderNumber = `ORD-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
        return prisma.$transaction(async (tx) => {
          let customerId = requestedCustomerId;
          if (!customerId) {
            let customer = await tx.customer.findFirst({
              where: { businessId, phone: payload.phone },
            });
            if (!customer) {
              customer = await tx.customer.create({
                data: {
                  businessId,
                  name: payload.customerName,
                  phone: payload.phone,
                  dietaryNotes: payload.dietaryRequirements || '',
                },
              });
            }
            customerId = customer.id;
          }

          let initialSelectedMenu = workingClean.selectedMenu || [];
          if (workingClean.orderStatus === 'Confirmed' && initialSelectedMenu.length > 0) {
            const [menuItems, recipes] = await Promise.all([
              tx.menuItem.findMany({ where: { businessId } }),
              tx.recipe.findMany({ where: { businessId } }),
            ]);
            initialSelectedMenu = snapshotApprovedRecipesOnSelectedMenu(
              initialSelectedMenu,
              menuItems,
              recipes
            );
          }

          const order = await tx.order.create({
            data: {
              ...workingClean,
              selectedMenu: initialSelectedMenu,
              businessId,
              customerId,
              paymentStatus,
              orderNumber,
              createdBy: actorId,
            },
          });

          await tx.event.create({
            data: {
              businessId,
              orderId: order.id,
              title: `${order.eventType} — ${order.customerName}`,
              eventType: order.eventType,
              eventDate: order.eventDate,
              startTime: order.eventTime,
              venue: order.venue,
              guestCount: order.guestCount,
              mealType: order.mealType,
              status: mapOrderStatusToEventStatus(order.orderStatus),
            },
          });

          await logActivity(
            {
              businessId,
              actorId,
              action: 'order.created',
              entityType: 'Order',
              entityId: order.id,
              summary: `Created order ${order.orderNumber} for ${order.customerName} (${order.guestCount} guests)`,
              metadata: effectiveKey
                ? { idempotencyKey: effectiveKey, payloadHash: fingerprint }
                : {},
            },
            tx
          );

          return order;
        });
      };

      if (effectiveKey) {
        return withDatabaseRetry(executeOrderCreate, {
          maxRetries: 1,
          baseDelayMs: 100,
          operationName: 'createOrder',
        });
      }
      return executeOrderCreate();
    },
  });
}

export async function createOrder(businessId, payload, actorId, options = {}) {
  const { result } = await createOrderIdempotent(businessId, payload, actorId, options);
  return result;
}

export async function updateOrder(businessId, id, payload, actorId) {
  const existing = await getScopedRecordById('order', businessId, id, 'Order');

  const nextQuotation =
    payload.quotation !== undefined ? Number(payload.quotation) : Number(existing.quotation);
  const nextAdvance =
    payload.advancePayment !== undefined
      ? Number(payload.advancePayment)
      : Number(existing.advancePayment);

  if (nextAdvance > nextQuotation) {
    throw new AppError('Advance payment cannot exceed quotation', 400, 'INVALID_PAYMENT');
  }

  const { orderStatus: requestedStatus, ...restPayload } = sanitizeBusinessPayload(payload);
  if (requestedStatus && requestedStatus !== existing.orderStatus) {
    const allowed = ALLOWED_ORDER_TRANSITIONS[existing.orderStatus] || [];
    if (!allowed.includes(requestedStatus)) {
      throw new AppError(
        `Invalid order status transition from ${existing.orderStatus} to ${requestedStatus}`,
        400,
        'INVALID_STATUS_TRANSITION'
      );
    }
    restPayload.orderStatus = requestedStatus;
  }

  const quoteChanged =
    payload.quotation !== undefined && Number(payload.quotation) !== Number(existing.quotation);

  return prisma.$transaction(async (tx) => {
    const updated = await tx.order.update({
      where: { id: existing.id },
      data: restPayload,
    });

    await tx.event.updateMany({
      where: { businessId, orderId: updated.id },
      data: {
        title: `${updated.eventType} — ${updated.customerName}`,
        eventType: updated.eventType,
        eventDate: updated.eventDate,
        startTime: updated.eventTime,
        venue: updated.venue,
        guestCount: updated.guestCount,
        mealType: updated.mealType,
        status: mapOrderStatusToEventStatus(updated.orderStatus),
      },
    });

    await logActivity(
      {
        businessId,
        actorId,
        action: quoteChanged ? 'order.quotation_edited' : 'order.updated',
        entityType: 'Order',
        entityId: updated.id,
        summary: quoteChanged
          ? `Edited quotation on ${updated.orderNumber} from ₹${existing.quotation} to ₹${updated.quotation}`
          : `Updated order ${updated.orderNumber}`,
        ...(quoteChanged
          ? { metadata: { previousQuotation: existing.quotation, nextQuotation: updated.quotation } }
          : {}),
      },
      tx
    );

    return updated;
  });
}

export async function updateOrderStatus(businessId, id, nextStatus, actorId, reason = '') {
  const order = await getScopedRecordById('order', businessId, id, 'Order');

  if (order.orderStatus === nextStatus) {
    return order;
  }

  const allowed = ALLOWED_ORDER_TRANSITIONS[order.orderStatus] || [];
  if (!allowed.includes(nextStatus)) {
    throw new AppError(
      `Invalid status transition from "${order.orderStatus}" to "${nextStatus}". Allowed next statuses: ${
        allowed.length ? allowed.join(', ') : 'none'
      }`,
      400,
      'INVALID_STATUS_TRANSITION'
    );
  }

  let nextSelectedMenu = order.selectedMenu;
  if (nextStatus === 'Confirmed' && Array.isArray(order.selectedMenu) && order.selectedMenu.length > 0) {
    const [menuItems, recipes] = await Promise.all([
      prisma.menuItem.findMany({ where: { businessId } }),
      prisma.recipe.findMany({ where: { businessId } }),
    ]);
    nextSelectedMenu = snapshotApprovedRecipesOnSelectedMenu(order.selectedMenu, menuItems, recipes);
  }

  const prevUpdates = Array.isArray(order.customerUpdates) ? order.customerUpdates : [];
  const nextUpdates = [
    ...prevUpdates,
    buildCustomerStatusUpdateEntry({
      orderNumber: order.orderNumber,
      nextStatus,
      quotation: order.quotation,
    }),
  ];

  const updated = await prisma.order.update({
    where: { id: order.id },
    data: {
      orderStatus: nextStatus,
      customerUpdates: nextUpdates,
      ...(nextStatus === 'Confirmed' ? { selectedMenu: nextSelectedMenu } : {}),
      ...(nextStatus === 'Cancelled' && reason ? { cancellationReason: reason } : {}),
    },
  });

  try {
    if (nextStatus === 'Confirmed') {
      await reserveStockForOrder(businessId, updated.id, actorId);
    } else if (nextStatus === 'Cancelled') {
      await releaseReservationsForOrder(businessId, updated.id);
    } else if (nextStatus === 'Preparing') {
      await deductStockForOrderPreparation(businessId, updated.id, actorId);
    }
  } catch {
    // Orders without full approved recipes still transition cleanly
  }

  await prisma.event.updateMany({
    where: { businessId, orderId: updated.id },
    data: { status: mapOrderStatusToEventStatus(nextStatus) },
  });

  await logActivity({
    businessId,
    actorId,
    action: 'order.status_updated',
    entityType: 'Order',
    entityId: updated.id,
    summary: `Order ${updated.orderNumber} transitioned to ${nextStatus}`,
  });

  return updated;
}

export async function updateOrderPayment(
  businessId,
  id,
  { advancePayment, paymentStatus },
  actorId
) {
  const order = await getScopedRecordById('order', businessId, id, 'Order');
  const nextAdvance =
    advancePayment !== undefined ? Number(advancePayment) : Number(order.advancePayment);

  if (nextAdvance < 0 || nextAdvance > order.quotation) {
    throw new AppError(
      'Advance payment must be between 0 and the order quotation',
      400,
      'INVALID_PAYMENT'
    );
  }

  const nextPaymentStatus = computePaymentStatus(order.quotation, nextAdvance, paymentStatus);
  const updated = await prisma.order.update({
    where: { id: order.id },
    data: {
      advancePayment: nextAdvance,
      paymentStatus: nextPaymentStatus,
    },
  });

  await logActivity({
    businessId,
    actorId,
    action: 'order.payment_updated',
    entityType: 'Order',
    entityId: updated.id,
    summary: `Order ${updated.orderNumber} payment updated (${updated.paymentStatus})`,
  });

  return updated;
}
