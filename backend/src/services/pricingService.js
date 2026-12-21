import crypto from 'node:crypto';
import { prisma } from '../config/db.js';
import { isDemoMode } from '../config/env.js';
import { getDemoState, logDemoActivity } from '../demo/demoRepository.js';
import { logActivity } from './activityService.js';
import { AppError } from '../utils/AppError.js';
import { assertValidUuid, isValidUuid } from '../utils/crudFactory.js';
import { sanitizeStoredImageUrl } from '../utils/foodImageCatalog.js';
import {
  computePackageCustomizationQuote,
  isMenuItemEligibleForPackage,
  resolveMenuItemPriceForPackage,
  roundMoney,
} from './pricingEngine.js';

function toSafeBusinessSummary(business) {
  return {
    id: business.id,
    name: business.name,
    branchCity: business.branchCity,
    address: business.address,
    phone: business.phone,
    email: business.email,
    currency: business.preferences?.currency || 'INR',
  };
}

async function resolveTargetBusiness(requestedBusinessId) {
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

async function loadPackageCatalogForBusiness({ businessId, packageId, requireCustomerVisible = true }) {
  assertValidUuid(packageId, 'Package ID');

  if (isDemoMode()) {
    const state = getDemoState();
    const pkg = state.cateringPackages.find(
      (p) =>
        p.id === packageId &&
        p.businessId === businessId &&
        p.isActive &&
        (!requireCustomerVisible || p.isCustomerVisible !== false)
    );
    if (!pkg) {
      throw new AppError('Catering package not found or inactive', 404, 'NOT_FOUND');
    }
    const packageItems = state.packageItems
      .filter((pi) => pi.packageId === pkg.id && pi.businessId === businessId)
      .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
    const allMenuItems = state.menuItems.filter((m) => m.businessId === businessId);
    const bulkDiscountRules = (state.bulkDiscountRules || []).filter(
      (r) => r.businessId === businessId && r.isActive
    );
    return { pkg, packageItems, allMenuItems, bulkDiscountRules };
  }

  const pkg = await prisma.cateringPackage.findFirst({
    where: {
      id: packageId,
      businessId,
      isActive: true,
      ...(requireCustomerVisible ? { isCustomerVisible: true } : {}),
    },
    include: {
      items: {
        orderBy: { sortOrder: 'asc' },
      },
    },
  });
  if (!pkg) {
    throw new AppError('Catering package not found or inactive', 404, 'NOT_FOUND');
  }
  const [allMenuItems, bulkDiscountRules] = await Promise.all([
    prisma.menuItem.findMany({
      where: { businessId },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    }),
    prisma.bulkDiscountRule.findMany({
      where: { businessId, isActive: true },
      orderBy: [{ priority: 'desc' }, { minGuests: 'asc' }],
    }),
  ]);

  return { pkg, packageItems: pkg.items || [], allMenuItems, bulkDiscountRules };
}

export async function getPackageCustomizationOptions(packageId, query = {}) {
  const { isDemo, business } = await resolveTargetBusiness(query.businessId);
  const { pkg, packageItems, allMenuItems, bulkDiscountRules } = await loadPackageCatalogForBusiness({
    businessId: business.id,
    packageId,
    requireCustomerVisible: true,
  });

  const menuMap = new Map(allMenuItems.map((m) => [m.id, m]));
  const pkgItemMap = new Map(packageItems.map((pi) => [pi.menuItemId, pi]));
  const defaultIdSet = new Set(
    packageItems.filter((pi) => pi.isDefault !== false).map((pi) => pi.menuItemId)
  );

  // Eligible non-default catalog additions & replacement pool
  const eligibleAdditionsRaw = allMenuItems.filter(
    (m) => !defaultIdSet.has(m.id) && isMenuItemEligibleForPackage(pkg, m, pkgItemMap)
  );

  const availableAdditions = eligibleAdditionsRaw.map((m) => {
    const pkgItem = pkgItemMap.get(m.id) || null;
    const effectivePricePerPlate = resolveMenuItemPriceForPackage(pkg, m, pkgItem);
    return {
      menuItemId: m.id,
      name: m.name,
      category: m.category,
      mealType: m.mealType,
      description: m.description || '',
      imageUrl: sanitizeStoredImageUrl(m.imageUrl),
      isVegetarian: Boolean(m.isVegetarian),
      dietaryLabel: m.isVegetarian ? 'Veg' : 'Non-Veg',
      allergens: Array.isArray(m.allergens) ? m.allergens : [],
      effectivePricePerPlate,
      replaceableGroup: pkgItem?.replaceableGroup || '',
    };
  });

  const defaultItems = packageItems
    .filter((pi) => pi.isDefault !== false)
    .map((pi) => {
      const m = menuMap.get(pi.menuItemId);
      if (!m || m.isArchived || !m.isAvailable || m.isCustomerVisible === false) {
        return null;
      }
      const credit = roundMoney(pi.removalCreditPerPlate || 0);
      const groupNorm = String(pi.replaceableGroup || '').trim().toLowerCase();
      const catNorm = String(pi.categoryLabel || m.category || '').trim().toLowerCase();

      const replacementOptions = pi.isMandatory
        ? []
        : availableAdditions
            .filter((cand) => {
              if (pkg.dietaryType === 'veg' && !cand.isVegetarian) return false;
              if (!groupNorm) return String(cand.category || '').trim().toLowerCase() === catNorm;
              const candGroupNorm = String(cand.replaceableGroup || '').trim().toLowerCase();
              const candCatNorm = String(cand.category || '').trim().toLowerCase();
              return (
                (candGroupNorm && candGroupNorm === groupNorm) ||
                candCatNorm === catNorm ||
                candCatNorm.includes(groupNorm.replace(/-/g, ' '))
              );
            })
            .map((cand) => ({
              menuItemId: cand.menuItemId,
              name: cand.name,
              category: cand.category,
              imageUrl: sanitizeStoredImageUrl(cand.imageUrl),
              isVegetarian: cand.isVegetarian,
              addedPricePerPlate: cand.effectivePricePerPlate,
              netDifferencePerPlate: roundMoney(cand.effectivePricePerPlate - credit),
            }));

      return {
        id: pi.id,
        menuItemId: m.id,
        name: m.name,
        category: pi.categoryLabel || m.category,
        description: m.description || '',
        imageUrl: sanitizeStoredImageUrl(m.imageUrl),
        isVegetarian: Boolean(m.isVegetarian),
        dietaryLabel: m.isVegetarian ? 'Veg' : 'Non-Veg',
        allergens: Array.isArray(m.allergens) ? m.allergens : [],
        isDefault: true,
        isMandatory: Boolean(pi.isMandatory),
        additionalPricePerPlate: roundMoney(pi.additionalPricePerPlate || 0),
        removalCreditPerPlate: credit,
        replaceableGroup: pi.replaceableGroup || '',
        replacementOptions,
      };
    })
    .filter(Boolean);

  const requestedGuests = Number(query.guestCount);
  const initialGuests =
    Number.isInteger(requestedGuests) && requestedGuests > 0
      ? Math.max(requestedGuests, Number(pkg.minimumGuestCount || 1))
      : Number(pkg.minimumGuestCount || 50);

  const baselineQuote = computePackageCustomizationQuote({
    pkg,
    packageItems,
    allMenuItems,
    bulkDiscountRules,
    selection: {
      guestCount: initialGuests,
      eventType: query.eventType || '',
      addedMenuItemIds: [],
      removedDefaultItemIds: [],
      replacements: [],
    },
  });

  return {
    isDemo,
    business: toSafeBusinessSummary(business),
    package: {
      id: pkg.id,
      name: pkg.name,
      slug: pkg.slug,
      description: pkg.description || '',
      foodCategory: pkg.foodCategory,
      dietaryType: pkg.dietaryType,
      basePricePerPlate: roundMoney(pkg.basePricePerPlate || 0),
      minimumGuestCount: pkg.minimumGuestCount ?? null,
      minSelectableItems: pkg.minSelectableItems ?? null,
      maxSelectableItems: pkg.maxSelectableItems ?? null,
      categoryRules: pkg.categoryRules || {},
      imageUrl: sanitizeStoredImageUrl(pkg.imageUrl),
    },
    defaultItems,
    availableAdditions,
    baselineQuote,
  };
}

export async function calculateCustomerPackageQuote(payload = {}) {
  const { isDemo, business } = await resolveTargetBusiness(payload.businessId);
  const { pkg, packageItems, allMenuItems, bulkDiscountRules } = await loadPackageCatalogForBusiness({
    businessId: business.id,
    packageId: payload.packageId,
    requireCustomerVisible: true,
  });

  const quote = computePackageCustomizationQuote({
    pkg,
    packageItems,
    allMenuItems,
    bulkDiscountRules,
    selection: {
      guestCount: payload.guestCount,
      eventType: payload.eventType || '',
      evaluationDate: payload.evaluationDate || null,
      addedMenuItemIds: payload.addedMenuItemIds,
      removedDefaultItemIds: payload.removedDefaultItemIds,
      replacements: payload.replacements,
    },
  });

  return {
    isDemo,
    isEstimate: true,
    pricingLabel: 'Live Estimate (Unconfirmed until saved as quotation)',
    business: toSafeBusinessSummary(business),
    quote,
  };
}

export async function validateCustomerPackageSelection(payload = {}) {
  const result = await calculateCustomerPackageQuote(payload);
  return {
    valid: true,
    isDemo: result.isDemo,
    quote: result.quote,
  };
}

export async function buildAuthoritativeOrderPricingSnapshot({
  businessId,
  packageId,
  guestCount,
  eventType = '',
  evaluationDate = null,
  menuCustomization = {},
  requireCustomerVisible = false,
}) {
  const { pkg, packageItems, allMenuItems, bulkDiscountRules } = await loadPackageCatalogForBusiness({
    businessId,
    packageId,
    requireCustomerVisible,
  });

  const quote = computePackageCustomizationQuote({
    pkg,
    packageItems,
    allMenuItems,
    bulkDiscountRules,
    selection: {
      guestCount,
      eventType,
      evaluationDate,
      addedMenuItemIds: menuCustomization.addedMenuItemIds || [],
      removedDefaultItemIds: menuCustomization.removedDefaultItemIds || [],
      replacements: menuCustomization.replacements || [],
    },
  });

  const selectedMenu = quote.selectedItems.map((item) => ({
    menuItemId: item.menuItemId,
    name: item.name,
    category: item.category,
    isVegetarian: item.isVegetarian,
    isDefault: item.isDefault,
    priceAdjustmentPerPlate: item.priceAdjustmentPerPlate,
    pricingType: item.pricingType,
    servingFactor: 1,
  }));

  const appliedDiscountSnapshot = quote.breakdown.appliedDiscountRule
    ? {
        ruleId: quote.breakdown.appliedDiscountRule.id,
        ruleName: quote.breakdown.appliedDiscountRule.name,
        discountType: quote.breakdown.discountType,
        discountValue: quote.breakdown.discountValue,
        eligibleSubtotal: quote.breakdown.originalSubtotal,
        discountAmount: quote.breakdown.discountAmount,
        finalEstimatedAmount: quote.breakdown.finalEstimatedAmount,
        guestCount: quote.guestCount,
        isManualOverride: false,
        snapshotAt: new Date().toISOString(),
      }
    : null;

  const pricingSnapshot = {
    snapshotVersion: 2,
    savedAt: new Date().toISOString(),
    isEstimate: false,
    packageId: quote.packageId,
    packageName: quote.packageName,
    foodCategory: quote.foodCategory,
    dietaryType: quote.dietaryType,
    guestCount: quote.guestCount,
    breakdown: quote.breakdown,
    selectedItems: quote.selectedItems,
    removedItems: quote.removedItems,
    replacements: quote.replacements,
  };

  return {
    pkg,
    quote,
    selectedMenu,
    pricingSnapshot,
    originalSubtotal: quote.breakdown.originalSubtotal,
    discountAmount: quote.breakdown.discountAmount,
    appliedDiscountRuleId: quote.breakdown.appliedDiscountRule?.id || null,
    appliedDiscountSnapshot,
    authoritativeTotal: quote.breakdown.finalEstimatedAmount,
  };
}

function toPublicQuotationReceipt(order, business, isDemo) {
  return {
    isDemo,
    isEstimate: false,
    pricingLabel: 'Validated & Saved Quotation Snapshot',
    id: order.id,
    orderNumber: order.orderNumber,
    orderStatus: order.orderStatus,
    customerName: order.customerName,
    eventType: order.eventType,
    eventDate: order.eventDate,
    eventTime: order.eventTime,
    venue: order.venue,
    guestCount: order.guestCount,
    packageId: order.packageId,
    packageName: order.packageName,
    originalSubtotal: order.originalSubtotal ?? order.pricingSnapshot?.breakdown?.originalSubtotal ?? order.quotation,
    discountAmount: order.discountAmount ?? order.pricingSnapshot?.breakdown?.discountAmount ?? 0,
    appliedDiscountSnapshot: order.appliedDiscountSnapshot || null,
    quotation: order.quotation,
    pricingSnapshot: order.pricingSnapshot,
    createdAt: order.createdAt,
    business: business ? toSafeBusinessSummary(business) : null,
  };
}

export async function createPublicQuotation(payload = {}) {
  const { isDemo, business } = await resolveTargetBusiness(payload.businessId);
  const {
    pkg,
    selectedMenu,
    pricingSnapshot,
    originalSubtotal,
    discountAmount,
    appliedDiscountRuleId,
    appliedDiscountSnapshot,
    authoritativeTotal,
  } = await buildAuthoritativeOrderPricingSnapshot({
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

  const orderNumber = `QTN-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;

  if (isDemo) {
    const state = getDemoState();
    let customer = state.customers.find(
      (c) => c.businessId === business.id && c.phone === payload.phone
    );
    if (!customer) {
      customer = {
        id: crypto.randomUUID(),
        businessId: business.id,
        name: payload.customerName,
        phone: payload.phone,
        email: '',
        address: payload.venue || '',
        companyName: '',
        dietaryNotes: payload.dietaryRequirements || '',
        notes: 'Customer portal custom quotation',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      state.customers.push(customer);
    }

    const quotationOrder = {
      id: crypto.randomUUID(),
      businessId: business.id,
      orderNumber,
      customerId: customer.id,
      customerName: payload.customerName,
      phone: payload.phone,
      eventType: payload.eventType || 'Custom Catering Enquiry',
      eventDate: payload.eventDate || 'TBD',
      eventTime: payload.eventTime || '12:00',
      venue: payload.venue || 'TBD',
      guestCount: payload.guestCount,
      mealType: payload.mealType || 'Lunch',
      selectedMenu,
      dietaryRequirements: payload.dietaryRequirements || '',
      specialInstructions: payload.specialInstructions || '',
      packageId: pkg.id,
      packageName: pkg.name,
      pricingSnapshot,
      originalSubtotal,
      discountAmount,
      appliedDiscountRuleId,
      appliedDiscountSnapshot,
      quotation: authoritativeTotal,
      advancePayment: 0,
      paymentStatus: 'unpaid',
      orderStatus: 'Quotation',
      cancellationReason: '',
      createdBy: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    state.orders.unshift(quotationOrder);
    logDemoActivity({
      businessId: business.id,
      actorId: null,
      action: 'quotation.created_public',
      entityType: 'Order',
      entityId: quotationOrder.id,
      summary: `Customer portal saved quotation ${orderNumber} (${pkg.name}, ${payload.guestCount} guests, ₹${authoritativeTotal})`,
    });

    return toPublicQuotationReceipt(quotationOrder, business, true);
  }

  const created = await prisma.$transaction(async (tx) => {
    let customer = await tx.customer.findFirst({
      where: { businessId: business.id, phone: payload.phone },
    });
    if (!customer) {
      customer = await tx.customer.create({
        data: {
          businessId: business.id,
          name: payload.customerName,
          phone: payload.phone,
          dietaryNotes: payload.dietaryRequirements || '',
        },
      });
    }

    const order = await tx.order.create({
      data: {
        businessId: business.id,
        orderNumber,
        customerId: customer.id,
        customerName: payload.customerName,
        phone: payload.phone,
        eventType: payload.eventType || 'Custom Catering Enquiry',
        eventDate: payload.eventDate || 'TBD',
        eventTime: payload.eventTime || '12:00',
        venue: payload.venue || 'TBD',
        guestCount: payload.guestCount,
        mealType: payload.mealType || 'Lunch',
        selectedMenu,
        dietaryRequirements: payload.dietaryRequirements || '',
        specialInstructions: payload.specialInstructions || '',
        packageId: pkg.id,
        packageName: pkg.name,
        pricingSnapshot,
        quotation: authoritativeTotal,
        advancePayment: 0,
        paymentStatus: 'unpaid',
        orderStatus: 'Quotation',
        createdBy: null,
      },
    });

    await logActivity(
      {
        businessId: business.id,
        actorId: null,
        action: 'quotation.created_public',
        entityType: 'Order',
        entityId: order.id,
        summary: `Customer portal saved quotation ${orderNumber} (${pkg.name}, ${payload.guestCount} guests)`,
      },
      tx
    );

    return order;
  });

  return toPublicQuotationReceipt(created, business, false);
}

export async function getPublicQuotationReceipt(identifier, query = {}) {
  const { isDemo, business } = await resolveTargetBusiness(query.businessId);
  const key = String(identifier || '').trim();
  if (!key) throw new AppError('Quotation identifier is required', 400, 'INVALID_ID');

  let order = null;
  if (isDemo) {
    order = getDemoState().orders.find(
      (o) =>
        o.businessId === business.id &&
        (o.orderNumber === key || o.id === key) &&
        Boolean(o.pricingSnapshot)
    );
  } else {
    order = await prisma.order.findFirst({
      where: {
        businessId: business.id,
        ...(isValidUuid(key) ? { id: key } : { orderNumber: key }),
      },
    });
  }

  if (!order || !order.pricingSnapshot) {
    throw new AppError('Saved quotation not found', 404, 'NOT_FOUND');
  }

  return toPublicQuotationReceipt(order, business, isDemo);
}
