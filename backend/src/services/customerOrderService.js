import crypto from 'node:crypto';
import { prisma } from '../config/db.js';
import { isDemoMode } from '../config/env.js';
import { getDemoState, logDemoActivity } from '../demo/demoRepository.js';
import { logActivity } from './activityService.js';
import { buildAuthoritativeOrderPricingSnapshot } from './pricingService.js';
import { AppError } from '../utils/AppError.js';
import { ALLOWED_ORDER_TRANSITIONS } from '../utils/constants.js';
import { assertValidUuid, isValidUuid } from '../utils/crudFactory.js';
import { sanitizeStoredImageUrl } from '../utils/foodImageCatalog.js';

function normalizePhoneDigits(phone = '') {
  return String(phone).replace(/\D/g, '');
}

function phonesMatch(storedPhone = '', candidatePhone = '') {
  const a = normalizePhoneDigits(storedPhone);
  const b = normalizePhoneDigits(candidatePhone);
  if (a.length < 6 || b.length < 6) return false;
  if (a === b) return true;
  if (a.length >= 10 && b.length >= 10) {
    return a.slice(-10) === b.slice(-10);
  }
  return false;
}

function maskPhone(phone = '') {
  const trimmed = String(phone).trim();
  if (trimmed.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, trimmed.length - 4))}${trimmed.slice(-4)}`;
}

function generateTrackingToken() {
  return crypto.randomBytes(24).toString('base64url');
}

function buildCustomerUpdateEntry({ type, title, message, orderStatus, quotation }) {
  return {
    id: crypto.randomUUID(),
    type,
    title,
    message,
    orderStatus,
    quotation: quotation != null ? Number(quotation) : null,
    deliveryChannel: 'in_app_only',
    deliveryNotice: 'In-app update recorded (external email/SMS delivery is not configured).',
    createdAt: new Date().toISOString(),
  };
}

function sanitizeAppliedDiscountForCustomer(snapshot) {
  if (!snapshot) return null;
  return {
    ruleName: snapshot.ruleName || null,
    discountType: snapshot.discountType || null,
    discountValue: snapshot.discountValue ?? 0,
    discountAmount: snapshot.discountAmount ?? 0,
    eligibleSubtotal: snapshot.eligibleSubtotal ?? 0,
    finalEstimatedAmount: snapshot.finalEstimatedAmount ?? 0,
    isManualOverride: Boolean(snapshot.isManualOverride),
  };
}

export function toCustomerSafeOrderReceipt(order, business = null, { includeTrackingToken = false, isDemo = false } = {}) {
  return {
    isDemo,
    id: order.id,
    orderNumber: order.orderNumber,
    orderSource: order.orderSource || 'CUSTOMER_PORTAL',
    orderStatus: order.orderStatus,
    enquiryStatus: order.enquiryStatus || 'none',
    customerName: order.customerName,
    maskedPhone: maskPhone(order.phone),
    email: order.email || '',
    eventType: order.eventType,
    eventDate: order.eventDate,
    eventTime: order.eventTime,
    venue: order.venue,
    guestCount: order.guestCount,
    mealType: order.mealType,
    specialInstructions: order.specialInstructions || '',
    dietaryRequirements: order.dietaryRequirements || '',
    packageId: order.packageId || null,
    packageName: order.packageName || '',
        selectedMenu: Array.isArray(order.selectedMenu)
      ? order.selectedMenu.map((item) => ({
          menuItemId: item.menuItemId || null,
          name: item.name,
          category: item.category || '',
          imageUrl: sanitizeStoredImageUrl(item.imageUrl || ''),
          isVegetarian: item.isVegetarian,
          isDefault: Boolean(item.isDefault),
          priceAdjustmentPerPlate: Number(item.priceAdjustmentPerPlate || 0),
          pricingType: item.pricingType || 'included',
          servingFactor: Number(item.servingFactor || 1),
        }))
      : [],
    originalSubtotal:
      order.originalSubtotal ?? order.pricingSnapshot?.breakdown?.originalSubtotal ?? order.quotation,
    discountAmount:
      order.discountAmount ?? order.pricingSnapshot?.breakdown?.discountAmount ?? 0,
    appliedDiscountSnapshot: sanitizeAppliedDiscountForCustomer(order.appliedDiscountSnapshot),
    pricingSnapshot: order.pricingSnapshot || null,
    quotation: Number(order.quotation || 0),
    advancePayment: Number(order.advancePayment || 0),
    paymentStatus: order.paymentStatus || 'unpaid',
    cancellationReason: order.orderStatus === 'Cancelled' ? order.cancellationReason || '' : '',
    customerUpdates: Array.isArray(order.customerUpdates) ? order.customerUpdates : [],
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    ...(includeTrackingToken && order.trackingToken
      ? {
          trackingToken: order.trackingToken,
          trackingTokenExpiresAt: order.trackingTokenExpiresAt,
          trackingPath: `/customer/track?orderNumber=${encodeURIComponent(
            order.orderNumber
          )}&token=${encodeURIComponent(order.trackingToken)}`,
        }
      : {}),
    notificationDelivery: {
      inApp: true,
      emailConfigured: false,
      smsConfigured: false,
      message: 'In-app tracking updated. External email/SMS delivery is not configured.',
    },
    business: business
      ? {
          id: business.id,
          name: business.name,
          branchCity: business.branchCity,
          phone: business.phone,
          email: business.email,
        }
      : null,
  };
}

async function resolvePublicBusinessRecord(requestedBusinessId) {
  const reqId = requestedBusinessId ? String(requestedBusinessId).trim() : '';
  if (isDemoMode()) {
    const state = getDemoState();
    if (reqId && reqId !== state.business.id) {
      throw new AppError('Catering storefront not found', 404, 'NOT_FOUND');
    }
    return { isDemo: true, business: state.business };
  }

  let business = null;
  if (reqId) {
    assertValidUuid(reqId, 'Business ID');
    business = await prisma.business.findFirst({ where: { id: reqId, isActive: true } });
  } else {
    business = await prisma.business.findFirst({
      where: { isActive: true },
      orderBy: { createdAt: 'asc' },
    });
  }
  if (!business) {
    throw new AppError('No active catering storefront is configured yet.', 404, 'NOT_FOUND');
  }
  return { isDemo: false, business };
}

export async function submitCustomerPortalOrder(payload = {}) {
  const { isDemo, business } = await resolvePublicBusinessRecord(payload.businessId);
  const idempotencyKey = payload.idempotencyKey ? String(payload.idempotencyKey).trim() : null;

  // Idempotency fast-path: prevent duplicate submissions on repeated clicks or network retries
  if (idempotencyKey) {
    if (isDemo) {
      const existing = getDemoState().orders.find(
        (o) => o.businessId === business.id && o.idempotencyKey === idempotencyKey
      );
      if (existing) {
        return {
          deduplicated: true,
          ...toCustomerSafeOrderReceipt(existing, business, {
            includeTrackingToken: true,
            isDemo: true,
          }),
        };
      }
    } else {
      const existing = await prisma.order.findFirst({
        where: { businessId: business.id, idempotencyKey },
      });
      if (existing) {
        return {
          deduplicated: true,
          ...toCustomerSafeOrderReceipt(existing, business, {
            includeTrackingToken: true,
            isDemo: false,
          }),
        };
      }
    }
  }

  // Authoritatively revalidate package, dishes, customization prices, and bulk discount
  const authPricing = await buildAuthoritativeOrderPricingSnapshot({
    businessId: business.id,
    packageId: payload.packageId,
    guestCount: payload.guestCount,
    eventType: payload.eventType || '',
    evaluationDate: payload.evaluationDate || null,
    menuCustomization: {
      addedMenuItemIds: payload.addedMenuItemIds || [],
      removedDefaultItemIds: payload.removedDefaultItemIds || [],
      replacements: payload.replacements || [],
    },
    requireCustomerVisible: true,
  });

  const orderNumber = `ORD-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
  const trackingToken = generateTrackingToken();
  const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
  const initialUpdate = buildCustomerUpdateEntry({
    type: 'submitted',
    title: 'Order Enquiry Submitted',
    message: `Thank you, ${payload.customerName}! Your enquiry for ${payload.guestCount} guests (${authPricing.pkg.name}) is awaiting review by our catering coordinator.`,
    orderStatus: 'Enquiry',
    quotation: authPricing.authoritativeTotal,
  });

  if (isDemo) {
    const state = getDemoState();
    let customer = state.customers.find(
      (c) => c.businessId === business.id && phonesMatch(c.phone, payload.phone)
    );
    if (!customer) {
      customer = {
        id: crypto.randomUUID(),
        businessId: business.id,
        name: payload.customerName,
        phone: payload.phone,
        email: payload.email || '',
        address: payload.venue || '',
        companyName: '',
        dietaryNotes: payload.dietaryRequirements || '',
        notes: 'Created from Customer Portal submission',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      state.customers.push(customer);
    } else if (payload.email && !customer.email) {
      customer.email = payload.email;
    }

    const orderRecord = {
      id: crypto.randomUUID(),
      businessId: business.id,
      orderNumber,
      customerId: customer.id,
      customerName: payload.customerName,
      phone: payload.phone,
      email: payload.email || '',
      eventType: payload.eventType,
      eventDate: payload.eventDate,
      eventTime: payload.eventTime,
      venue: payload.venue,
      guestCount: Number(payload.guestCount),
      mealType: payload.mealType || 'Lunch',
      selectedMenu: authPricing.selectedMenu,
      dietaryRequirements: payload.dietaryRequirements || '',
      specialInstructions: payload.specialInstructions || '',
      orderSource: 'CUSTOMER_PORTAL',
      idempotencyKey,
      trackingToken,
      trackingTokenExpiresAt: expiresAt.toISOString(),
      enquiryStatus: 'pending_review',
      customerUpdates: [initialUpdate],
      packageId: authPricing.pkg.id,
      packageName: authPricing.pkg.name,
      pricingSnapshot: authPricing.pricingSnapshot,
      originalSubtotal: authPricing.originalSubtotal,
      discountAmount: authPricing.discountAmount,
      appliedDiscountRuleId: authPricing.appliedDiscountRuleId,
      appliedDiscountSnapshot: authPricing.appliedDiscountSnapshot,
      quotation: authPricing.authoritativeTotal,
      advancePayment: 0,
      paymentStatus: 'unpaid',
      orderStatus: 'Enquiry',
      cancellationReason: '',
      createdBy: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    state.orders.unshift(orderRecord);
    state.events.unshift({
      id: crypto.randomUUID(),
      businessId: business.id,
      orderId: orderRecord.id,
      title: `${orderRecord.eventType} — ${orderRecord.customerName}`,
      eventType: orderRecord.eventType,
      eventDate: orderRecord.eventDate,
      startTime: orderRecord.eventTime,
      venue: orderRecord.venue,
      guestCount: orderRecord.guestCount,
      mealType: orderRecord.mealType,
      assignedLeadId: null,
      assignedStaffIds: [],
      status: 'scheduled',
      notes: 'Customer portal enquiry',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    logDemoActivity({
      businessId: business.id,
      actorId: null,
      actorType: 'customer_portal',
      action: 'order.submitted_customer_portal',
      entityType: 'Order',
      entityId: orderRecord.id,
      summary: `New customer portal enquiry ${orderNumber} from ${orderRecord.customerName} (${orderRecord.guestCount} guests, ₹${orderRecord.quotation})`,
    });

    return {
      deduplicated: false,
      ...toCustomerSafeOrderReceipt(orderRecord, business, {
        includeTrackingToken: true,
        isDemo: true,
      }),
    };
  }

  try {
    const createdOrder = await prisma.$transaction(async (tx) => {
      let customer = await tx.customer.findFirst({
        where: { businessId: business.id, phone: payload.phone },
      });
      if (!customer) {
        customer = await tx.customer.create({
          data: {
            businessId: business.id,
            name: payload.customerName,
            phone: payload.phone,
            email: payload.email || '',
            address: payload.venue || '',
            dietaryNotes: payload.dietaryRequirements || '',
          },
        });
      } else if (payload.email && !customer.email) {
        customer = await tx.customer.update({
          where: { id: customer.id },
          data: { email: payload.email },
        });
      }

      const order = await tx.order.create({
        data: {
          businessId: business.id,
          orderNumber,
          customerId: customer.id,
          customerName: payload.customerName,
          phone: payload.phone,
          email: payload.email || '',
          eventType: payload.eventType,
          eventDate: payload.eventDate,
          eventTime: payload.eventTime,
          venue: payload.venue,
          guestCount: Number(payload.guestCount),
          mealType: payload.mealType || 'Lunch',
          selectedMenu: authPricing.selectedMenu,
          dietaryRequirements: payload.dietaryRequirements || '',
          specialInstructions: payload.specialInstructions || '',
          orderSource: 'CUSTOMER_PORTAL',
          idempotencyKey,
          trackingToken,
          trackingTokenExpiresAt: expiresAt,
          enquiryStatus: 'pending_review',
          customerUpdates: [initialUpdate],
          packageId: authPricing.pkg.id,
          packageName: authPricing.pkg.name,
          pricingSnapshot: authPricing.pricingSnapshot,
          originalSubtotal: authPricing.originalSubtotal,
          discountAmount: authPricing.discountAmount,
          appliedDiscountRuleId: authPricing.appliedDiscountRuleId,
          appliedDiscountSnapshot: authPricing.appliedDiscountSnapshot,
          quotation: authPricing.authoritativeTotal,
          advancePayment: 0,
          paymentStatus: 'unpaid',
          orderStatus: 'Enquiry',
          createdBy: null,
        },
      });

      await tx.event.create({
        data: {
          businessId: business.id,
          orderId: order.id,
          title: `${order.eventType} — ${order.customerName}`,
          eventType: order.eventType,
          eventDate: order.eventDate,
          startTime: order.eventTime,
          venue: order.venue,
          guestCount: order.guestCount,
          mealType: order.mealType,
          status: 'scheduled',
        },
      });

      await logActivity(
        {
          businessId: business.id,
          actorId: null,
          actorType: 'customer_portal',
          action: 'order.submitted_customer_portal',
          entityType: 'Order',
          entityId: order.id,
          summary: `New customer portal enquiry ${orderNumber} from ${order.customerName} (${order.guestCount} guests)`,
        },
        tx
      );

      return order;
    });

    return {
      deduplicated: false,
      ...toCustomerSafeOrderReceipt(createdOrder, business, {
        includeTrackingToken: true,
        isDemo: false,
      }),
    };
  } catch (err) {
    // Concurrent duplicate idempotency key race fallback
    if (err?.code === 'P2002' && idempotencyKey) {
      const existing = await prisma.order.findFirst({
        where: { businessId: business.id, idempotencyKey },
      });
      if (existing) {
        return {
          deduplicated: true,
          ...toCustomerSafeOrderReceipt(existing, business, {
            includeTrackingToken: true,
            isDemo: false,
          }),
        };
      }
    }
    throw err;
  }
}

export async function trackCustomerOrder(query = {}) {
  const { isDemo, business } = await resolvePublicBusinessRecord(query.businessId);
  const orderNumber = String(query.orderNumber || '').trim();
  const token = String(query.token || '').trim();
  const phone = String(query.phone || '').trim();

  if (!orderNumber) {
    throw new AppError('Order reference number is required for tracking.', 400, 'VALIDATION_ERROR');
  }
  if (!token && !phone) {
    throw new AppError(
      'Provide your secure tracking link token or registered mobile number to verify access.',
      401,
      'TRACKING_VERIFICATION_REQUIRED'
    );
  }

  let order = null;
  if (isDemo) {
    order = getDemoState().orders.find(
      (o) =>
        o.businessId === business.id &&
        String(o.orderNumber).toLowerCase() === orderNumber.toLowerCase()
    );
  } else {
    order = await prisma.order.findFirst({
      where: {
        businessId: business.id,
        orderNumber: { equals: orderNumber, mode: 'insensitive' },
      },
    });
  }

  if (!order) {
    throw new AppError('Order not found or verification failed.', 404, 'NOT_FOUND');
  }

  let verified = false;
  if (token && order.trackingToken) {
    if (order.trackingTokenExpiresAt && new Date(order.trackingTokenExpiresAt).getTime() < Date.now()) {
      throw new AppError(
        'Tracking link token has expired. Verify using your registered mobile number instead.',
        401,
        'TRACKING_TOKEN_EXPIRED'
      );
    }
    if (order.trackingToken === token) {
      verified = true;
    }
  }
  if (!verified && phone && phonesMatch(order.phone, phone)) {
    verified = true;
  }

  if (!verified) {
    throw new AppError('Order not found or verification failed.', 403, 'TRACKING_ACCESS_DENIED');
  }

  return toCustomerSafeOrderReceipt(order, business, {
    includeTrackingToken: false,
    isDemo,
  });
}

export async function processAdminEnquiryAction(
  businessId,
  orderId,
  { action, customerMessage = '', note = '', proposedQuotation },
  actorId
) {
  assertValidUuid(orderId, 'Order ID');

  const applyActionLogic = (existing) => {
    const prevUpdates = Array.isArray(existing.customerUpdates) ? existing.customerUpdates : [];
    const prevQuotation = Number(existing.quotation || 0);
    let nextStatus = existing.orderStatus;
    let nextEnquiryStatus = existing.enquiryStatus || 'none';
    let nextQuotation = prevQuotation;
    let nextCancellationReason = existing.cancellationReason || '';
    let updateEntry = null;
    let logActionName = '';
    let logSummary = '';

    if (action === 'accept_enquiry') {
      nextEnquiryStatus = 'accepted';
      updateEntry = buildCustomerUpdateEntry({
        type: 'enquiry_accepted',
        title: 'Enquiry Accepted',
        message:
          customerMessage.trim() ||
          `We accepted your event enquiry for ${existing.eventDate} and are preparing your formal quotation.`,
        orderStatus: nextStatus,
        quotation: nextQuotation,
      });
      logActionName = 'order.enquiry_accepted';
      logSummary = `Accepted customer enquiry ${existing.orderNumber}`;
    } else if (action === 'request_info') {
      nextEnquiryStatus = 'info_requested';
      updateEntry = buildCustomerUpdateEntry({
        type: 'info_requested',
        title: 'Additional Information Requested',
        message: customerMessage.trim(),
        orderStatus: nextStatus,
        quotation: nextQuotation,
      });
      logActionName = 'order.info_requested';
      logSummary = `Requested additional details on ${existing.orderNumber}: ${customerMessage.trim()}`;
    } else if (action === 'send_quotation') {
      if (!['Enquiry', 'Quotation'].includes(existing.orderStatus)) {
        throw new AppError(
          `Cannot send initial quotation when order is already "${existing.orderStatus}".`,
          400,
          'INVALID_STATUS_TRANSITION'
        );
      }
      if (proposedQuotation !== undefined && Number(proposedQuotation) >= 0) {
        nextQuotation = Number(proposedQuotation);
        if (Number(existing.advancePayment || 0) > nextQuotation) {
          throw new AppError(
            'Proposed quotation cannot be lower than recorded advance payment',
            400,
            'INVALID_PAYMENT'
          );
        }
      }
      nextStatus = 'Quotation';
      nextEnquiryStatus = 'quotation_sent';
      updateEntry = buildCustomerUpdateEntry({
        type: 'quotation_sent',
        title: 'Formal Quotation Ready',
        message:
          customerMessage.trim() ||
          `Your quotation for ${existing.orderNumber} is ₹${nextQuotation.toLocaleString('en-IN')}. Review and confirm with our catering desk.`,
        orderStatus: nextStatus,
        quotation: nextQuotation,
      });
      logActionName =
        nextQuotation !== prevQuotation ? 'order.quotation_edited_and_sent' : 'order.quotation_sent';
      logSummary =
        nextQuotation !== prevQuotation
          ? `Updated quotation on ${existing.orderNumber} from ₹${prevQuotation} to ₹${nextQuotation} and sent to customer`
          : `Sent formal quotation ₹${nextQuotation} on ${existing.orderNumber}`;
    } else if (action === 'reject_enquiry') {
      const allowed = ALLOWED_ORDER_TRANSITIONS[existing.orderStatus] || [];
      if (!allowed.includes('Cancelled')) {
        throw new AppError(
          `Cannot reject/cancel order in "${existing.orderStatus}" status.`,
          400,
          'INVALID_STATUS_TRANSITION'
        );
      }
      nextStatus = 'Cancelled';
      nextEnquiryStatus = 'rejected';
      nextCancellationReason = note.trim();
      updateEntry = buildCustomerUpdateEntry({
        type: 'enquiry_rejected',
        title: 'Enquiry Declined',
        message: customerMessage.trim() || `Enquiry declined: ${note.trim()}`,
        orderStatus: nextStatus,
        quotation: nextQuotation,
      });
      logActionName = 'order.enquiry_rejected';
      logSummary = `Rejected customer enquiry ${existing.orderNumber}. Reason: ${note.trim()}`;
    }

    return {
      prevQuotation,
      nextStatus,
      nextEnquiryStatus,
      nextQuotation,
      nextCancellationReason,
      nextUpdates: updateEntry ? [...prevUpdates, updateEntry] : prevUpdates,
      logActionName,
      logSummary,
    };
  };

  if (isDemoMode()) {
    const state = getDemoState();
    const order = state.orders.find((o) => o.id === orderId && o.businessId === businessId);
    if (!order) throw new AppError('Order not found', 404, 'NOT_FOUND');

    const resData = applyActionLogic(order);
    order.orderStatus = resData.nextStatus;
    order.enquiryStatus = resData.nextEnquiryStatus;
    order.quotation = resData.nextQuotation;
    order.cancellationReason = resData.nextCancellationReason;
    order.customerUpdates = resData.nextUpdates;
    order.updatedAt = new Date().toISOString();

    if (resData.nextStatus === 'Cancelled') {
      for (const evt of state.events) {
        if (evt.businessId === businessId && evt.orderId === order.id) {
          evt.status = 'cancelled';
        }
      }
    }

    logDemoActivity({
      businessId,
      actorId,
      action: resData.logActionName,
      entityType: 'Order',
      entityId: order.id,
      summary: resData.logSummary,
      metadata: {
        previousQuotation: resData.prevQuotation,
        nextQuotation: resData.nextQuotation,
        note: note || '',
        action,
      },
    });
    return order;
  }

  return prisma.$transaction(async (tx) => {
    const existing = await tx.order.findFirst({ where: { id: orderId, businessId } });
    if (!existing) throw new AppError('Order not found', 404, 'NOT_FOUND');

    const resData = applyActionLogic(existing);
    const updated = await tx.order.update({
      where: { id: existing.id },
      data: {
        orderStatus: resData.nextStatus,
        enquiryStatus: resData.nextEnquiryStatus,
        quotation: resData.nextQuotation,
        cancellationReason: resData.nextCancellationReason,
        customerUpdates: resData.nextUpdates,
      },
    });

    if (resData.nextStatus === 'Cancelled') {
      await tx.event.updateMany({
        where: { businessId, orderId: updated.id },
        data: { status: 'cancelled' },
      });
    }

    await logActivity(
      {
        businessId,
        actorId,
        action: resData.logActionName,
        entityType: 'Order',
        entityId: updated.id,
        summary: resData.logSummary,
        metadata: {
          previousQuotation: resData.prevQuotation,
          nextQuotation: resData.nextQuotation,
          note: note || '',
          action,
        },
      },
      tx
    );

    return updated;
  });
}

export function buildCustomerStatusUpdateEntry({ orderNumber, nextStatus, quotation }) {
  return buildCustomerUpdateEntry({
    type: 'status_updated',
    title: `Order Status: ${nextStatus}`,
    message: `Your catering order ${orderNumber} moved to ${nextStatus}.`,
    orderStatus: nextStatus,
    quotation,
  });
}
