import crypto from 'node:crypto';
import { prisma } from '../config/db.js';
import { isDemoMode } from '../config/env.js';
import { getDemoState, logDemoActivity } from '../demo/demoRepository.js';
import { logActivity } from './activityService.js';
import { AppError } from '../utils/AppError.js';
import { assertValidUuid } from '../utils/crudFactory.js';
import {
  evaluateBulkDiscount,
  fromPaise,
  getTodayIsoDate,
  isRuleDateValid,
  toPaise,
  validateDiscountRuleFields,
} from './discountEngine.js';

export async function listBulkDiscountRules(businessId, query = {}) {
  const includeInactive = query.includeInactive !== 'false';
  if (isDemoMode()) {
    const state = getDemoState();
    let list = (state.bulkDiscountRules || []).filter((r) => r.businessId === businessId);
    if (!includeInactive) {
      list = list.filter((r) => r.isActive);
    }
    return list.sort(
      (a, b) =>
        Number(b.priority || 0) - Number(a.priority || 0) ||
        Number(a.minGuests || 0) - Number(b.minGuests || 0)
    );
  }

  return prisma.bulkDiscountRule.findMany({
    where: {
      businessId,
      ...(includeInactive ? {} : { isActive: true }),
    },
    orderBy: [{ priority: 'desc' }, { minGuests: 'asc' }],
  });
}

export async function createBulkDiscountRule(businessId, payload, actorId) {
  validateDiscountRuleFields(payload);

  const normalized = {
    name: payload.name.trim(),
    minGuests: Number(payload.minGuests),
    maxGuests: payload.maxGuests != null && payload.maxGuests !== '' ? Number(payload.maxGuests) : null,
    discountType: payload.discountType,
    discountValue: Number(payload.discountValue),
    eligiblePackageTypes: Array.isArray(payload.eligiblePackageTypes)
      ? payload.eligiblePackageTypes.map((p) => String(p).trim()).filter(Boolean)
      : [],
    eligibleEventTypes: Array.isArray(payload.eligibleEventTypes)
      ? payload.eligibleEventTypes.map((e) => String(e).trim()).filter(Boolean)
      : [],
    startDate: payload.startDate ? String(payload.startDate).trim() : null,
    endDate: payload.endDate ? String(payload.endDate).trim() : null,
    isActive: payload.isActive !== false,
    priority: Number(payload.priority || 0),
  };

  if (isDemoMode()) {
    const state = getDemoState();
    const rule = {
      id: crypto.randomUUID(),
      businessId,
      ...normalized,
      createdBy: actorId,
      updatedBy: actorId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    state.bulkDiscountRules = state.bulkDiscountRules || [];
    state.bulkDiscountRules.push(rule);
    logDemoActivity({
      businessId,
      actorId,
      action: 'discount_rule.created',
      entityType: 'BulkDiscountRule',
      entityId: rule.id,
      summary: `Created demo discount rule "${rule.name}" (${rule.minGuests}+ guests)`,
    });
    return rule;
  }

  const created = await prisma.bulkDiscountRule.create({
    data: {
      businessId,
      ...normalized,
      createdBy: actorId,
      updatedBy: actorId,
    },
  });

  await logActivity({
    businessId,
    actorId,
    action: 'discount_rule.created',
    entityType: 'BulkDiscountRule',
    entityId: created.id,
    summary: `Created discount rule "${created.name}" (${created.minGuests}${
      created.maxGuests ? `-${created.maxGuests}` : '+'
    } guests, ${created.discountType === 'percentage' ? `${created.discountValue}%` : `₹${created.discountValue}`})`,
  });

  return created;
}

export async function updateBulkDiscountRule(businessId, id, payload, actorId) {
  assertValidUuid(id, 'Discount Rule ID');

  if (isDemoMode()) {
    const state = getDemoState();
    const rule = (state.bulkDiscountRules || []).find((r) => r.id === id && r.businessId === businessId);
    if (!rule) throw new AppError('Bulk discount rule not found', 404, 'NOT_FOUND');

    const merged = {
      ...rule,
      ...payload,
      maxGuests:
        payload.maxGuests === '' ? null : payload.maxGuests !== undefined ? payload.maxGuests : rule.maxGuests,
      startDate:
        payload.startDate === '' ? null : payload.startDate !== undefined ? payload.startDate : rule.startDate,
      endDate:
        payload.endDate === '' ? null : payload.endDate !== undefined ? payload.endDate : rule.endDate,
    };
    validateDiscountRuleFields(merged);
    Object.assign(rule, merged, {
      updatedBy: actorId,
      updatedAt: new Date().toISOString(),
    });

    logDemoActivity({
      businessId,
      actorId,
      action: 'discount_rule.updated',
      entityType: 'BulkDiscountRule',
      entityId: rule.id,
      summary: `Updated demo discount rule "${rule.name}"`,
    });
    return rule;
  }

  const existing = await prisma.bulkDiscountRule.findFirst({ where: { id, businessId } });
  if (!existing) throw new AppError('Bulk discount rule not found', 404, 'NOT_FOUND');

  const merged = {
    name: payload.name !== undefined ? payload.name.trim() : existing.name,
    minGuests: payload.minGuests !== undefined ? Number(payload.minGuests) : existing.minGuests,
    maxGuests:
      payload.maxGuests === ''
        ? null
        : payload.maxGuests !== undefined
          ? payload.maxGuests == null
            ? null
            : Number(payload.maxGuests)
          : existing.maxGuests,
    discountType: payload.discountType ?? existing.discountType,
    discountValue: payload.discountValue !== undefined ? Number(payload.discountValue) : existing.discountValue,
    eligiblePackageTypes:
      payload.eligiblePackageTypes !== undefined
        ? payload.eligiblePackageTypes
        : existing.eligiblePackageTypes,
    eligibleEventTypes:
      payload.eligibleEventTypes !== undefined
        ? payload.eligibleEventTypes
        : existing.eligibleEventTypes,
    startDate:
      payload.startDate === ''
        ? null
        : payload.startDate !== undefined
          ? payload.startDate
          : existing.startDate,
    endDate:
      payload.endDate === '' ? null : payload.endDate !== undefined ? payload.endDate : existing.endDate,
    isActive: payload.isActive !== undefined ? Boolean(payload.isActive) : existing.isActive,
    priority: payload.priority !== undefined ? Number(payload.priority) : existing.priority,
  };
  validateDiscountRuleFields(merged);

  const updated = await prisma.bulkDiscountRule.update({
    where: { id },
    data: {
      ...merged,
      updatedBy: actorId,
    },
  });

  await logActivity({
    businessId,
    actorId,
    action: 'discount_rule.updated',
    entityType: 'BulkDiscountRule',
    entityId: updated.id,
    summary: `Updated discount rule "${updated.name}"`,
  });

  return updated;
}

export async function setBulkDiscountRuleStatus(businessId, id, isActive, actorId) {
  return updateBulkDiscountRule(businessId, id, { isActive: Boolean(isActive) }, actorId);
}

export async function deleteBulkDiscountRule(businessId, id, actorId) {
  assertValidUuid(id, 'Discount Rule ID');

  if (isDemoMode()) {
    const state = getDemoState();
    const idx = (state.bulkDiscountRules || []).findIndex(
      (r) => r.id === id && r.businessId === businessId
    );
    if (idx === -1) throw new AppError('Bulk discount rule not found', 404, 'NOT_FOUND');
    const [removed] = state.bulkDiscountRules.splice(idx, 1);
    logDemoActivity({
      businessId,
      actorId,
      action: 'discount_rule.deleted',
      entityType: 'BulkDiscountRule',
      entityId: id,
      summary: `Deleted demo discount rule "${removed.name}"`,
    });
    return { id, deleted: true };
  }

  const existing = await prisma.bulkDiscountRule.findFirst({ where: { id, businessId } });
  if (!existing) throw new AppError('Bulk discount rule not found', 404, 'NOT_FOUND');

  await prisma.bulkDiscountRule.delete({ where: { id } });
  await logActivity({
    businessId,
    actorId,
    action: 'discount_rule.deleted',
    entityType: 'BulkDiscountRule',
    entityId: id,
    summary: `Deleted discount rule "${existing.name}"`,
  });

  return { id, deleted: true };
}

export async function previewBulkDiscountForAdmin(businessId, payload) {
  const rules = await listBulkDiscountRules(businessId, { includeInactive: 'false' });
  let pkg = null;
  if (payload.packageId) {
    assertValidUuid(payload.packageId, 'Package ID');
    if (isDemoMode()) {
      pkg = getDemoState().cateringPackages.find(
        (p) => p.id === payload.packageId && p.businessId === businessId
      );
    } else {
      pkg = await prisma.cateringPackage.findFirst({
        where: { id: payload.packageId, businessId },
      });
    }
  }
  return evaluateBulkDiscount({
    rules,
    guestCount: payload.guestCount,
    eligibleSubtotal: payload.subtotal,
    pkg,
    eventType: payload.eventType || '',
    evaluationDate: payload.evaluationDate || null,
  });
}

export async function listPublicBulkDiscountTiers(query = {}) {
  const checkDate = getTodayIsoDate();
  if (isDemoMode()) {
    const state = getDemoState();
    if (query.businessId && query.businessId !== state.business.id) {
      throw new AppError('Catering storefront not found', 404, 'NOT_FOUND');
    }
    const tiers = (state.bulkDiscountRules || [])
      .filter((r) => r.businessId === state.business.id && r.isActive && isRuleDateValid(r, checkDate))
      .sort((a, b) => Number(a.minGuests) - Number(b.minGuests))
      .map((r) => ({
        id: r.id,
        name: r.name,
        minGuests: r.minGuests,
        maxGuests: r.maxGuests ?? null,
        discountType: r.discountType,
        discountValue: r.discountValue,
        eligiblePackageTypes: r.eligiblePackageTypes || [],
        eligibleEventTypes: r.eligibleEventTypes || [],
        priority: r.priority,
      }));
    return { isDemo: true, tiers };
  }

  let business = null;
  if (query.businessId) {
    assertValidUuid(query.businessId, 'Business ID');
    business = await prisma.business.findFirst({ where: { id: query.businessId, isActive: true } });
  } else {
    business = await prisma.business.findFirst({
      where: { isActive: true },
      orderBy: { createdAt: 'asc' },
    });
  }
  if (!business) return { isDemo: false, tiers: [] };

  const dbRules = await prisma.bulkDiscountRule.findMany({
    where: { businessId: business.id, isActive: true },
    orderBy: [{ minGuests: 'asc' }, { priority: 'desc' }],
  });

  const tiers = dbRules
    .filter((r) => isRuleDateValid(r, checkDate))
    .map((r) => ({
      id: r.id,
      name: r.name,
      minGuests: r.minGuests,
      maxGuests: r.maxGuests ?? null,
      discountType: r.discountType,
      discountValue: r.discountValue,
      eligiblePackageTypes: r.eligiblePackageTypes || [],
      eligibleEventTypes: r.eligibleEventTypes || [],
      priority: r.priority,
    }));

  return { isDemo: false, tiers };
}

export async function overrideOrderDiscount(businessId, orderId, { discountAmount, reason }, actorId) {
  assertValidUuid(orderId, 'Order ID');
  const requestedDiscountPaise = toPaise(discountAmount);
  if (requestedDiscountPaise < 0) {
    throw new AppError('Discount amount cannot be negative', 400, 'INVALID_DISCOUNT');
  }

  if (isDemoMode()) {
    const state = getDemoState();
    const order = state.orders.find((o) => o.id === orderId && o.businessId === businessId);
    if (!order) throw new AppError('Order not found', 404, 'NOT_FOUND');

    const baseSubtotal =
      order.originalSubtotal != null
        ? Number(order.originalSubtotal)
        : Number(order.pricingSnapshot?.breakdown?.originalSubtotal ?? order.pricingSnapshot?.breakdown?.subtotal ?? order.quotation);
    const subtotalPaise = toPaise(baseSubtotal);
    if (requestedDiscountPaise > subtotalPaise) {
      throw new AppError(
        `Discount amount (₹${fromPaise(requestedDiscountPaise)}) cannot exceed order subtotal (₹${fromPaise(subtotalPaise)})`,
        400,
        'INVALID_DISCOUNT'
      );
    }

    const finalPaise = subtotalPaise - requestedDiscountPaise;
    const nextQuotation = fromPaise(finalPaise);
    if (Number(order.advancePayment || 0) > nextQuotation) {
      throw new AppError(
        'Adjusted quotation cannot be lower than recorded advance payment',
        400,
        'INVALID_PAYMENT'
      );
    }

    const prevSnapshot = order.appliedDiscountSnapshot || {};
    order.originalSubtotal = fromPaise(subtotalPaise);
    order.discountAmount = fromPaise(requestedDiscountPaise);
    order.quotation = nextQuotation;
    order.paymentStatus =
      Number(order.advancePayment || 0) <= 0
        ? 'unpaid'
        : Number(order.advancePayment || 0) >= nextQuotation
          ? 'paid'
          : 'partial';
    order.appliedDiscountSnapshot = {
      ...prevSnapshot,
      ruleId: prevSnapshot.ruleId || order.appliedDiscountRuleId || null,
      ruleName: 'Manual Admin Discount Override',
      discountType: 'fixed_amount',
      discountValue: order.discountAmount,
      eligibleSubtotal: order.originalSubtotal,
      discountAmount: order.discountAmount,
      finalEstimatedAmount: nextQuotation,
      isManualOverride: true,
      overrideReason: reason.trim(),
      overriddenBy: actorId,
      overriddenAt: new Date().toISOString(),
    };
    if (order.pricingSnapshot?.breakdown) {
      order.pricingSnapshot = {
        ...order.pricingSnapshot,
        breakdown: {
          ...order.pricingSnapshot.breakdown,
          discountAmount: order.discountAmount,
          finalEstimatedAmount: nextQuotation,
          appliedDiscountRule: null,
          discountLabel: `Manual Override: ${reason.trim()}`,
        },
      };
    }
    order.updatedAt = new Date().toISOString();

    logDemoActivity({
      businessId,
      actorId,
      action: 'order.discount_overridden',
      entityType: 'Order',
      entityId: order.id,
      summary: `Manually overrode discount on ${order.orderNumber} to ₹${order.discountAmount} (Final: ₹${nextQuotation}). Reason: ${reason.trim()}`,
      metadata: {
        orderNumber: order.orderNumber,
        originalSubtotal: order.originalSubtotal,
        discountAmount: order.discountAmount,
        finalQuotation: nextQuotation,
        reason: reason.trim(),
      },
    });
    return order;
  }

  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findFirst({ where: { id: orderId, businessId } });
    if (!order) throw new AppError('Order not found', 404, 'NOT_FOUND');

    const baseSubtotal =
      order.originalSubtotal != null
        ? Number(order.originalSubtotal)
        : Number(order.pricingSnapshot?.breakdown?.originalSubtotal ?? order.pricingSnapshot?.breakdown?.subtotal ?? order.quotation);
    const subtotalPaise = toPaise(baseSubtotal);

    if (requestedDiscountPaise > subtotalPaise) {
      throw new AppError(
        `Discount amount (₹${fromPaise(requestedDiscountPaise)}) cannot exceed order subtotal (₹${fromPaise(subtotalPaise)})`,
        400,
        'INVALID_DISCOUNT'
      );
    }

    const finalPaise = subtotalPaise - requestedDiscountPaise;
    const nextQuotation = fromPaise(finalPaise);
    if (Number(order.advancePayment || 0) > nextQuotation) {
      throw new AppError(
        'Adjusted quotation cannot be lower than recorded advance payment',
        400,
        'INVALID_PAYMENT'
      );
    }

    const nextPaymentStatus =
      Number(order.advancePayment || 0) <= 0
        ? 'unpaid'
        : Number(order.advancePayment || 0) >= nextQuotation
          ? 'paid'
          : 'partial';

    const prevSnapshot = order.appliedDiscountSnapshot || {};
    const nextDiscountSnapshot = {
      ...prevSnapshot,
      ruleId: prevSnapshot.ruleId || order.appliedDiscountRuleId || null,
      ruleName: 'Manual Admin Discount Override',
      discountType: 'fixed_amount',
      discountValue: fromPaise(requestedDiscountPaise),
      eligibleSubtotal: fromPaise(subtotalPaise),
      discountAmount: fromPaise(requestedDiscountPaise),
      finalEstimatedAmount: nextQuotation,
      isManualOverride: true,
      overrideReason: reason.trim(),
      overriddenBy: actorId,
      overriddenAt: new Date().toISOString(),
    };

    const nextPricingSnapshot = order.pricingSnapshot?.breakdown
      ? {
          ...order.pricingSnapshot,
          breakdown: {
            ...order.pricingSnapshot.breakdown,
            discountAmount: fromPaise(requestedDiscountPaise),
            finalEstimatedAmount: nextQuotation,
            appliedDiscountRule: null,
            discountLabel: `Manual Override: ${reason.trim()}`,
          },
        }
      : order.pricingSnapshot;

    const updated = await tx.order.update({
      where: { id: order.id },
      data: {
        originalSubtotal: fromPaise(subtotalPaise),
        discountAmount: fromPaise(requestedDiscountPaise),
        quotation: nextQuotation,
        paymentStatus: nextPaymentStatus,
        appliedDiscountSnapshot: nextDiscountSnapshot,
        pricingSnapshot: nextPricingSnapshot,
      },
    });

    await logActivity(
      {
        businessId,
        actorId,
        action: 'order.discount_overridden',
        entityType: 'Order',
        entityId: order.id,
        summary: `Manually overrode discount on ${order.orderNumber} to ₹${updated.discountAmount} (Final: ₹${nextQuotation}). Reason: ${reason.trim()}`,
        metadata: {
          orderNumber: order.orderNumber,
          originalSubtotal: updated.originalSubtotal,
          discountAmount: updated.discountAmount,
          finalQuotation: nextQuotation,
          reason: reason.trim(),
        },
      },
      tx
    );

    return updated;
  });
}
