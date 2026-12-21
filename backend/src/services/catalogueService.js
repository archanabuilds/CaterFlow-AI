import crypto from 'node:crypto';
import { prisma } from '../config/db.js';
import { isDemoMode } from '../config/env.js';
import { getDemoState, logDemoActivity } from '../demo/demoRepository.js';
import { logActivity } from './activityService.js';
import { AppError } from '../utils/AppError.js';
import { assertValidUuid, isValidUuid } from '../utils/crudFactory.js';
import {
  isLegacySvgPlaceholder,
  sanitizeStoredImageUrl,
  suggestFoodPhotoUrl,
  suggestPackagePhotoUrl,
} from '../utils/foodImageCatalog.js';

export const DEFAULT_FOOD_CATEGORIES = [
  'Welcome Drinks',
  'Starters',
  'Main Course',
  'Rice & Biryani',
  'Breads',
  'Desserts',
  'Ice Creams',
  'Beverages',
];

function slugify(name = '') {
  return String(name)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'package';
}

function resolveItemPhotoUrl(item) {
  if (!item) return '';
  if (isLegacySvgPlaceholder(item.imageUrl)) {
    return suggestFoodPhotoUrl(item);
  }
  return sanitizeStoredImageUrl(item.imageUrl);
}

function resolvePackagePhotoUrl(pkg) {
  if (!pkg) return '';
  if (isLegacySvgPlaceholder(pkg.imageUrl)) {
    return suggestPackagePhotoUrl(pkg);
  }
  return sanitizeStoredImageUrl(pkg.imageUrl);
}

function toPublicBusiness(business) {
  if (!business) return null;
  const configuredCategories = Array.isArray(business.preferences?.foodCategories)
    ? business.preferences.foodCategories
    : DEFAULT_FOOD_CATEGORIES;
  return {
    id: business.id,
    name: business.name,
    branchCity: business.branchCity,
    address: business.address,
    phone: business.phone,
    email: business.email,
    currency: business.preferences?.currency || 'INR',
    categories: configuredCategories,
  };
}

function toPublicMenuItem(item) {
  return {
    id: item.id,
    name: item.name,
    category: item.category,
    mealType: item.mealType,
    description: item.description || '',
    imageUrl: resolveItemPhotoUrl(item),
    isVegetarian: Boolean(item.isVegetarian),
    dietaryLabel: item.isVegetarian ? 'Veg' : 'Non-Veg',
    priceAdjustmentPerPlate: Number(item.priceAdjustmentPerPlate ?? 0),
    isAvailable: Boolean(item.isAvailable),
    allergens: Array.isArray(item.allergens) ? item.allergens : [],
    eligiblePackageCategories: Array.isArray(item.eligiblePackageCategories)
      ? item.eligiblePackageCategories
      : [],
  };
}

function toPublicPackage(pkg, itemsWithMenu = []) {
  const safeItems = itemsWithMenu
    .filter(
      (pi) =>
        pi.menuItem &&
        !pi.menuItem.isArchived &&
        pi.menuItem.isAvailable &&
        pi.menuItem.isCustomerVisible !== false
    )
    .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0))
    .map((pi) => ({
      id: pi.id,
      menuItemId: pi.menuItem.id,
      name: pi.menuItem.name,
      category: pi.categoryLabel || pi.menuItem.category,
      description: pi.menuItem.description || '',
      imageUrl: resolveItemPhotoUrl(pi.menuItem),
      isVegetarian: Boolean(pi.menuItem.isVegetarian),
      allergens: pi.menuItem.allergens || [],
      isDefault: Boolean(pi.isDefault),
      isMandatory: Boolean(pi.isMandatory),
      additionalPricePerPlate: Number(pi.additionalPricePerPlate || 0),
      removalCreditPerPlate: Number(pi.removalCreditPerPlate || 0),
      replaceableGroup: pi.replaceableGroup || '',
    }));

  return {
    id: pkg.id,
    name: pkg.name,
    slug: pkg.slug,
    description: pkg.description || '',
    foodCategory: pkg.foodCategory,
    dietaryType: pkg.dietaryType,
    basePricePerPlate: Number(pkg.basePricePerPlate || 0),
    minimumGuestCount: pkg.minimumGuestCount ?? null,
    minSelectableItems: pkg.minSelectableItems ?? null,
    maxSelectableItems: pkg.maxSelectableItems ?? null,
    categoryRules: pkg.categoryRules || {},
    imageUrl: resolvePackagePhotoUrl(pkg),
    isActive: Boolean(pkg.isActive),
    defaultItems: safeItems,
    defaultItemsCount: safeItems.filter((i) => i.isDefault).length,
  };
}

async function resolvePublicBusiness(query = {}) {
  const requestedId = query.businessId ? String(query.businessId).trim() : '';
  if (isDemoMode()) {
    const demoState = getDemoState();
    if (requestedId && requestedId !== demoState.business.id) {
      throw new AppError('Catering storefront not found', 404, 'NOT_FOUND');
    }
    return { isDemo: true, business: demoState.business };
  }

  let business = null;
  if (requestedId) {
    assertValidUuid(requestedId, 'Business ID');
    business = await prisma.business.findFirst({
      where: { id: requestedId, isActive: true },
    });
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

export async function getPublicStorefrontInfo(query = {}) {
  const { isDemo, business } = await resolvePublicBusiness(query);
  return {
    isDemo,
    business: toPublicBusiness(business),
  };
}

export async function listPublicFoodCategories(query = {}) {
  const { isDemo, business } = await resolvePublicBusiness(query);
  const configured = Array.isArray(business.preferences?.foodCategories)
    ? business.preferences.foodCategories
    : DEFAULT_FOOD_CATEGORIES;

  let visibleItems;
  if (isDemo) {
    visibleItems = getDemoState().menuItems.filter(
      (m) =>
        m.businessId === business.id &&
        !m.isArchived &&
        m.isAvailable &&
        m.isCustomerVisible !== false
    );
  } else {
    visibleItems = await prisma.menuItem.findMany({
      where: {
        businessId: business.id,
        isArchived: false,
        isAvailable: true,
        isCustomerVisible: true,
      },
      select: { name: true, category: true, isVegetarian: true, imageUrl: true },
    });
  }

  const counts = new Map();
  const coverMap = new Map();
  for (const item of visibleItems) {
    counts.set(item.category, (counts.get(item.category) || 0) + 1);
    if (!coverMap.has(item.category)) {
      const resolved = resolveItemPhotoUrl(item);
      if (resolved) coverMap.set(item.category, resolved);
    }
  }

  const orderedNames = [...configured];
  for (const cat of counts.keys()) {
    if (!orderedNames.includes(cat)) orderedNames.push(cat);
  }

  return {
    isDemo,
    categories: orderedNames.map((name) => ({
      name,
      itemCount: counts.get(name) || 0,
      coverImageUrl: coverMap.get(name) || '',
    })),
  };
}

export async function listPublicFoodCatalogue(query = {}) {
  const { isDemo, business } = await resolvePublicBusiness(query);
  const configured = Array.isArray(business.preferences?.foodCategories)
    ? business.preferences.foodCategories
    : DEFAULT_FOOD_CATEGORIES;

  let rawItems;
  if (isDemo) {
    rawItems = getDemoState().menuItems.filter(
      (m) =>
        m.businessId === business.id &&
        !m.isArchived &&
        m.isAvailable &&
        m.isCustomerVisible !== false
    );
  } else {
    rawItems = await prisma.menuItem.findMany({
      where: {
        businessId: business.id,
        isArchived: false,
        isAvailable: true,
        isCustomerVisible: true,
      },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    });
  }

  const filtered = rawItems.filter((item) => {
    if (query.category && query.category !== 'all') {
      if (String(item.category).toLowerCase() !== String(query.category).trim().toLowerCase()) {
        return false;
      }
    }
    if (query.dietary === 'veg' && !item.isVegetarian) return false;
    if (query.dietary === 'non_veg' && item.isVegetarian) return false;
    if (query.packageCategory && query.packageCategory !== 'all') {
      const eligible = Array.isArray(item.eligiblePackageCategories)
        ? item.eligiblePackageCategories
        : [];
      if (
        eligible.length > 0 &&
        !eligible.some((c) => c.toLowerCase() === String(query.packageCategory).trim().toLowerCase())
      ) {
        return false;
      }
    }
    if (query.search && query.search.trim()) {
      const q = query.search.trim().toLowerCase();
      return (
        item.name.toLowerCase().includes(q) ||
        String(item.description || '').toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const publicItems = filtered.map(toPublicMenuItem);
  const groupedMap = new Map();
  for (const cat of configured) {
    groupedMap.set(cat, []);
  }
  for (const item of publicItems) {
    if (!groupedMap.has(item.category)) {
      groupedMap.set(item.category, []);
    }
    groupedMap.get(item.category).push(item);
  }

  const grouped = Array.from(groupedMap.entries())
    .filter(([, list]) => list.length > 0)
    .map(([category, items]) => ({ category, items }));

  return {
    isDemo,
    business: toPublicBusiness(business),
    categories: grouped.map((g) => g.category),
    grouped,
    items: publicItems,
  };
}

export async function listPublicPackages(query = {}) {
  const { isDemo, business } = await resolvePublicBusiness(query);

  let packages;
  if (isDemo) {
    const state = getDemoState();
    const menuMap = new Map(state.menuItems.map((m) => [m.id, m]));
    packages = state.cateringPackages
      .filter((p) => p.businessId === business.id && p.isActive && p.isCustomerVisible !== false)
      .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0))
      .map((pkg) => {
        const pkgItems = state.packageItems
          .filter((pi) => pi.packageId === pkg.id)
          .map((pi) => ({ ...pi, menuItem: menuMap.get(pi.menuItemId) || null }));
        return toPublicPackage(pkg, pkgItems);
      });
  } else {
    const dbPkgs = await prisma.cateringPackage.findMany({
      where: {
        businessId: business.id,
        isActive: true,
        isCustomerVisible: true,
      },
      include: {
        items: {
          include: { menuItem: true },
          orderBy: { sortOrder: 'asc' },
        },
      },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    packages = dbPkgs.map((pkg) => toPublicPackage(pkg, pkg.items || []));
  }

  const filtered = packages.filter((pkg) => {
    if (query.dietaryType && query.dietaryType !== 'all' && pkg.dietaryType !== query.dietaryType) {
      return false;
    }
    if (query.category && query.category !== 'all') {
      if (String(pkg.foodCategory).toLowerCase() !== String(query.category).trim().toLowerCase()) {
        return false;
      }
    }
    if (query.search && query.search.trim()) {
      const q = query.search.trim().toLowerCase();
      return (
        pkg.name.toLowerCase().includes(q) ||
        pkg.description.toLowerCase().includes(q) ||
        pkg.foodCategory.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return {
    isDemo,
    business: toPublicBusiness(business),
    packages: filtered,
  };
}

export async function getPublicPackageDetails(id, query = {}) {
  const { isDemo, business } = await resolvePublicBusiness(query);
  if (!isValidUuid(id)) {
    throw new AppError('Invalid Package ID', 400, 'INVALID_ID');
  }

  let pkgData = null;
  if (isDemo) {
    const state = getDemoState();
    const pkg = state.cateringPackages.find(
      (p) =>
        p.id === id &&
        p.businessId === business.id &&
        p.isActive &&
        p.isCustomerVisible !== false
    );
    if (pkg) {
      const menuMap = new Map(state.menuItems.map((m) => [m.id, m]));
      const pkgItems = state.packageItems
        .filter((pi) => pi.packageId === pkg.id)
        .map((pi) => ({ ...pi, menuItem: menuMap.get(pi.menuItemId) || null }));
      pkgData = toPublicPackage(pkg, pkgItems);
    }
  } else {
    const pkg = await prisma.cateringPackage.findFirst({
      where: {
        id,
        businessId: business.id,
        isActive: true,
        isCustomerVisible: true,
      },
      include: {
        items: {
          include: { menuItem: true },
          orderBy: { sortOrder: 'asc' },
        },
      },
    });
    if (pkg) {
      pkgData = toPublicPackage(pkg, pkg.items || []);
    }
  }

  if (!pkgData) {
    throw new AppError('Catering package not found or inactive', 404, 'NOT_FOUND');
  }

  const catalogue = await listPublicFoodCatalogue({
    ...query,
    businessId: business.id,
    packageCategory: pkgData.foodCategory,
  });

  return {
    isDemo,
    business: toPublicBusiness(business),
    package: pkgData,
    eligibleCatalogueItems: catalogue.items,
  };
}

// ================= ADMIN MANAGEMENT FUNCTIONS =================

export async function getAdminFoodCategories(businessId) {
  if (isDemoMode()) {
    const state = getDemoState();
    const configured = Array.isArray(state.business.preferences?.foodCategories)
      ? state.business.preferences.foodCategories
      : DEFAULT_FOOD_CATEGORIES;
    return { isDemo: true, categories: configured };
  }
  const business = await prisma.business.findUnique({ where: { id: businessId } });
  const configured = Array.isArray(business?.preferences?.foodCategories)
    ? business.preferences.foodCategories
    : DEFAULT_FOOD_CATEGORIES;
  return { isDemo: false, categories: configured };
}

export async function updateAdminFoodCategories(businessId, categories, actorId) {
  const uniqueCategories = Array.from(
    new Set(categories.map((c) => String(c).trim()).filter(Boolean))
  );
  if (uniqueCategories.length === 0) {
    throw new AppError('At least one food category is required', 400, 'VALIDATION_ERROR');
  }

  if (isDemoMode()) {
    const state = getDemoState();
    state.business.preferences = {
      ...(state.business.preferences || {}),
      foodCategories: uniqueCategories,
    };
    state.business.updatedAt = new Date().toISOString();
    logDemoActivity({
      businessId,
      actorId,
      action: 'menu.categories_updated',
      entityType: 'Business',
      entityId: businessId,
      summary: `Updated demo food categories (${uniqueCategories.length})`,
    });
    return { isDemo: true, categories: uniqueCategories };
  }

  const business = await prisma.business.findUnique({ where: { id: businessId } });
  if (!business) {
    throw new AppError('Business not found', 404, 'NOT_FOUND');
  }
  const nextPrefs = {
    ...(business.preferences || {}),
    foodCategories: uniqueCategories,
  };
  await prisma.business.update({
    where: { id: businessId },
    data: { preferences: nextPrefs },
  });
  await logActivity({
    businessId,
    actorId,
    action: 'menu.categories_updated',
    entityType: 'Business',
    entityId: businessId,
    summary: `Updated food categories (${uniqueCategories.length})`,
  });
  return { isDemo: false, categories: uniqueCategories };
}

export async function updateMenuItemVisibility(businessId, id, { isCustomerVisible, isAvailable }, actorId) {
  assertValidUuid(id, 'MenuItem ID');
  if (isDemoMode()) {
    const state = getDemoState();
    const item = state.menuItems.find((m) => m.id === id && m.businessId === businessId);
    if (!item) throw new AppError('MenuItem not found', 404, 'NOT_FOUND');
    if (isCustomerVisible !== undefined) item.isCustomerVisible = Boolean(isCustomerVisible);
    if (isAvailable !== undefined) item.isAvailable = Boolean(isAvailable);
    item.updatedAt = new Date().toISOString();
    return item;
  }

  const existing = await prisma.menuItem.findFirst({ where: { id, businessId } });
  if (!existing) throw new AppError('MenuItem not found', 404, 'NOT_FOUND');
  const updated = await prisma.menuItem.update({
    where: { id },
    data: {
      ...(isCustomerVisible !== undefined ? { isCustomerVisible: Boolean(isCustomerVisible) } : {}),
      ...(isAvailable !== undefined ? { isAvailable: Boolean(isAvailable) } : {}),
    },
  });
  await logActivity({
    businessId,
    actorId,
    action: 'menu.visibility_updated',
    entityType: 'MenuItem',
    entityId: id,
    summary: `Updated visibility/availability for ${updated.name}`,
  });
  return updated;
}

function formatAdminPackage(pkg, itemsWithMenu = []) {
  const items = itemsWithMenu
    .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0))
    .map((pi) => ({
      id: pi.id,
      packageId: pi.packageId,
      menuItemId: pi.menuItemId,
      isDefault: Boolean(pi.isDefault),
      isMandatory: Boolean(pi.isMandatory),
      additionalPricePerPlate: Number(pi.additionalPricePerPlate || 0),
      removalCreditPerPlate: Number(pi.removalCreditPerPlate || 0),
      replaceableGroup: pi.replaceableGroup || '',
      categoryLabel: pi.categoryLabel || pi.menuItem?.category || '',
      sortOrder: Number(pi.sortOrder || 0),
      menuItem: pi.menuItem
        ? {
            id: pi.menuItem.id,
            name: pi.menuItem.name,
            category: pi.menuItem.category,
            imageUrl: resolveItemPhotoUrl(pi.menuItem),
            isVegetarian: pi.menuItem.isVegetarian,
            isAvailable: pi.menuItem.isAvailable,
            isCustomerVisible: pi.menuItem.isCustomerVisible,
            isArchived: pi.menuItem.isArchived,
          }
        : null,
    }));

  return {
    ...pkg,
    imageUrl: resolvePackagePhotoUrl(pkg),
    defaultItemsCount: items.length,
    items,
  };
}

export async function listAdminPackages(businessId, query = {}) {
  if (isDemoMode()) {
    const state = getDemoState();
    const menuMap = new Map(state.menuItems.map((m) => [m.id, m]));
    let list = state.cateringPackages
      .filter((p) => p.businessId === businessId)
      .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0))
      .map((pkg) => {
        const items = state.packageItems
          .filter((pi) => pi.packageId === pkg.id)
          .map((pi) => ({ ...pi, menuItem: menuMap.get(pi.menuItemId) || null }));
        return formatAdminPackage(pkg, items);
      });
    if (query.includeInactive === 'false') {
      list = list.filter((p) => p.isActive);
    }
    return list;
  }

  const pkgs = await prisma.cateringPackage.findMany({
    where: {
      businessId,
      ...(query.includeInactive === 'false' ? { isActive: true } : {}),
    },
    include: {
      items: {
        include: { menuItem: true },
        orderBy: { sortOrder: 'asc' },
      },
    },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });

  return pkgs.map((p) => formatAdminPackage(p, p.items || []));
}

export async function getAdminPackage(businessId, id) {
  assertValidUuid(id, 'Package ID');
  if (isDemoMode()) {
    const state = getDemoState();
    const pkg = state.cateringPackages.find((p) => p.id === id && p.businessId === businessId);
    if (!pkg) throw new AppError('Catering package not found', 404, 'NOT_FOUND');
    const menuMap = new Map(state.menuItems.map((m) => [m.id, m]));
    const items = state.packageItems
      .filter((pi) => pi.packageId === pkg.id)
      .map((pi) => ({ ...pi, menuItem: menuMap.get(pi.menuItemId) || null }));
    return formatAdminPackage(pkg, items);
  }

  const pkg = await prisma.cateringPackage.findFirst({
    where: { id, businessId },
    include: {
      items: {
        include: { menuItem: true },
        orderBy: { sortOrder: 'asc' },
      },
    },
  });
  if (!pkg) throw new AppError('Catering package not found', 404, 'NOT_FOUND');
  return formatAdminPackage(pkg, pkg.items || []);
}

export async function createAdminPackage(businessId, payload, actorId) {
  const { items = [], ...pkgFields } = payload;
  const slug = slugify(pkgFields.name);

  if (isDemoMode()) {
    const state = getDemoState();
    if (
      state.cateringPackages.some(
        (p) => p.businessId === businessId && p.name.toLowerCase() === pkgFields.name.trim().toLowerCase()
      )
    ) {
      throw new AppError(`Package "${pkgFields.name}" already exists`, 409, 'DUPLICATE_KEY');
    }

    const pkg = {
      id: crypto.randomUUID(),
      businessId,
      ...pkgFields,
      slug,
      minimumGuestCount: pkgFields.minimumGuestCount ?? null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    state.cateringPackages.push(pkg);

    for (let idx = 0; idx < items.length; idx += 1) {
      const it = items[idx];
      const menuItem = state.menuItems.find((m) => m.id === it.menuItemId && m.businessId === businessId);
      if (!menuItem) throw new AppError(`Menu item "${it.menuItemId}" not found`, 404, 'NOT_FOUND');
      state.packageItems.push({
        id: crypto.randomUUID(),
        businessId,
        packageId: pkg.id,
        menuItemId: menuItem.id,
        isDefault: it.isDefault !== false,
        isMandatory: Boolean(it.isMandatory),
        additionalPricePerPlate: Number(it.additionalPricePerPlate || 0),
        removalCreditPerPlate: Number(it.removalCreditPerPlate || 0),
        replaceableGroup: it.replaceableGroup || '',
        categoryLabel: it.categoryLabel || '',
        sortOrder: it.sortOrder ?? idx,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }

    logDemoActivity({
      businessId,
      actorId,
      action: 'package.created',
      entityType: 'CateringPackage',
      entityId: pkg.id,
      summary: `Created demo catering package ${pkg.name}`,
    });
    return getAdminPackage(businessId, pkg.id);
  }

  for (const it of items) {
    assertValidUuid(it.menuItemId, 'MenuItem ID');
  }

  const created = await prisma.$transaction(async (tx) => {
    const pkg = await tx.cateringPackage.create({
      data: {
        businessId,
        name: pkgFields.name.trim(),
        slug,
        description: pkgFields.description || '',
        foodCategory: pkgFields.foodCategory,
        dietaryType: pkgFields.dietaryType,
        basePricePerPlate: Number(pkgFields.basePricePerPlate || 0),
        minimumGuestCount: pkgFields.minimumGuestCount ?? null,
        minSelectableItems: pkgFields.minSelectableItems ?? null,
        maxSelectableItems: pkgFields.maxSelectableItems ?? null,
        categoryRules: pkgFields.categoryRules || {},
        imageUrl:
          sanitizeStoredImageUrl(pkgFields.imageUrl) ||
          (pkgFields.imageUrl === '' ? '' : suggestPackagePhotoUrl(pkgFields)),
        isActive: pkgFields.isActive !== false,
        isCustomerVisible: pkgFields.isCustomerVisible !== false,
        sortOrder: Number(pkgFields.sortOrder || 0),
      },
    });

    for (let idx = 0; idx < items.length; idx += 1) {
      const it = items[idx];
      const menu = await tx.menuItem.findFirst({
        where: { id: it.menuItemId, businessId },
        select: { id: true },
      });
      if (!menu) throw new AppError(`Menu item "${it.menuItemId}" not found`, 404, 'NOT_FOUND');
      await tx.cateringPackageItem.create({
        data: {
          businessId,
          packageId: pkg.id,
          menuItemId: menu.id,
          isDefault: it.isDefault !== false,
          isMandatory: Boolean(it.isMandatory),
          additionalPricePerPlate: Number(it.additionalPricePerPlate || 0),
          removalCreditPerPlate: Number(it.removalCreditPerPlate || 0),
          replaceableGroup: it.replaceableGroup || '',
          categoryLabel: it.categoryLabel || '',
          sortOrder: it.sortOrder ?? idx,
        },
      });
    }

    await logActivity(
      {
        businessId,
        actorId,
        action: 'package.created',
        entityType: 'CateringPackage',
        entityId: pkg.id,
        summary: `Created catering package ${pkg.name}`,
      },
      tx
    );
    return pkg;
  });

  return getAdminPackage(businessId, created.id);
}

export async function updateAdminPackage(businessId, id, payload, actorId) {
  assertValidUuid(id, 'Package ID');
  const { items, ...pkgFields } = payload;

  if (isDemoMode()) {
    const state = getDemoState();
    const pkg = state.cateringPackages.find((p) => p.id === id && p.businessId === businessId);
    if (!pkg) throw new AppError('Catering package not found', 404, 'NOT_FOUND');
    Object.assign(pkg, {
      ...pkgFields,
      ...(pkgFields.name ? { slug: slugify(pkgFields.name) } : {}),
      updatedAt: new Date().toISOString(),
    });
    if (Array.isArray(items)) {
      await replaceAdminPackageItems(businessId, id, items, actorId);
    }
    return getAdminPackage(businessId, id);
  }

  const existing = await prisma.cateringPackage.findFirst({ where: { id, businessId } });
  if (!existing) throw new AppError('Catering package not found', 404, 'NOT_FOUND');

  await prisma.cateringPackage.update({
    where: { id },
    data: {
      ...(pkgFields.name !== undefined ? { name: pkgFields.name.trim(), slug: slugify(pkgFields.name) } : {}),
      ...(pkgFields.description !== undefined ? { description: pkgFields.description } : {}),
      ...(pkgFields.foodCategory !== undefined ? { foodCategory: pkgFields.foodCategory } : {}),
      ...(pkgFields.dietaryType !== undefined ? { dietaryType: pkgFields.dietaryType } : {}),
      ...(pkgFields.basePricePerPlate !== undefined
        ? { basePricePerPlate: Number(pkgFields.basePricePerPlate) }
        : {}),
      ...(pkgFields.minimumGuestCount !== undefined
        ? { minimumGuestCount: pkgFields.minimumGuestCount }
        : {}),
      ...(pkgFields.minSelectableItems !== undefined
        ? { minSelectableItems: pkgFields.minSelectableItems }
        : {}),
      ...(pkgFields.maxSelectableItems !== undefined
        ? { maxSelectableItems: pkgFields.maxSelectableItems }
        : {}),
      ...(pkgFields.categoryRules !== undefined ? { categoryRules: pkgFields.categoryRules } : {}),
      ...(pkgFields.imageUrl !== undefined ? { imageUrl: pkgFields.imageUrl } : {}),
      ...(pkgFields.isActive !== undefined ? { isActive: Boolean(pkgFields.isActive) } : {}),
      ...(pkgFields.isCustomerVisible !== undefined
        ? { isCustomerVisible: Boolean(pkgFields.isCustomerVisible) }
        : {}),
      ...(pkgFields.sortOrder !== undefined ? { sortOrder: Number(pkgFields.sortOrder) } : {}),
    },
  });

  if (Array.isArray(items)) {
    await replaceAdminPackageItems(businessId, id, items, actorId);
  }

  await logActivity({
    businessId,
    actorId,
    action: 'package.updated',
    entityType: 'CateringPackage',
    entityId: id,
    summary: `Updated catering package ${pkgFields.name || existing.name}`,
  });

  return getAdminPackage(businessId, id);
}

export async function setAdminPackageStatus(businessId, id, { isActive, isCustomerVisible }, actorId) {
  return updateAdminPackage(
    businessId,
    id,
    {
      ...(isActive !== undefined ? { isActive } : {}),
      ...(isCustomerVisible !== undefined ? { isCustomerVisible } : {}),
    },
    actorId
  );
}

export async function replaceAdminPackageItems(businessId, packageId, items, actorId) {
  assertValidUuid(packageId, 'Package ID');

  if (isDemoMode()) {
    const state = getDemoState();
    const pkg = state.cateringPackages.find((p) => p.id === packageId && p.businessId === businessId);
    if (!pkg) throw new AppError('Catering package not found', 404, 'NOT_FOUND');

    for (const it of items) {
      const m = state.menuItems.find((row) => row.id === it.menuItemId && row.businessId === businessId);
      if (!m) throw new AppError(`Menu item "${it.menuItemId}" not found`, 404, 'NOT_FOUND');
    }

    state.packageItems = state.packageItems.filter((pi) => pi.packageId !== packageId);
    for (let idx = 0; idx < items.length; idx += 1) {
      const it = items[idx];
      state.packageItems.push({
        id: crypto.randomUUID(),
        businessId,
        packageId,
        menuItemId: it.menuItemId,
        isDefault: it.isDefault !== false,
        isMandatory: Boolean(it.isMandatory),
        additionalPricePerPlate: Number(it.additionalPricePerPlate || 0),
        removalCreditPerPlate: Number(it.removalCreditPerPlate || 0),
        replaceableGroup: it.replaceableGroup || '',
        categoryLabel: it.categoryLabel || '',
        sortOrder: it.sortOrder ?? idx,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
    logDemoActivity({
      businessId,
      actorId,
      action: 'package.items_updated',
      entityType: 'CateringPackage',
      entityId: packageId,
      summary: `Updated dishes on package ${pkg.name} (${items.length} item(s))`,
    });
    return getAdminPackage(businessId, packageId);
  }

  for (const it of items) {
    assertValidUuid(it.menuItemId, 'MenuItem ID');
  }

  const pkg = await prisma.cateringPackage.findFirst({ where: { id: packageId, businessId } });
  if (!pkg) throw new AppError('Catering package not found', 404, 'NOT_FOUND');

  await prisma.$transaction(async (tx) => {
    await tx.cateringPackageItem.deleteMany({ where: { packageId, businessId } });
    for (let idx = 0; idx < items.length; idx += 1) {
      const it = items[idx];
      const menu = await tx.menuItem.findFirst({
        where: { id: it.menuItemId, businessId },
        select: { id: true },
      });
      if (!menu) throw new AppError(`Menu item "${it.menuItemId}" not found`, 404, 'NOT_FOUND');
      await tx.cateringPackageItem.create({
        data: {
          businessId,
          packageId,
          menuItemId: menu.id,
          isDefault: it.isDefault !== false,
          isMandatory: Boolean(it.isMandatory),
          additionalPricePerPlate: Number(it.additionalPricePerPlate || 0),
          removalCreditPerPlate: Number(it.removalCreditPerPlate || 0),
          replaceableGroup: it.replaceableGroup || '',
          categoryLabel: it.categoryLabel || '',
          sortOrder: it.sortOrder ?? idx,
        },
      });
    }
    await logActivity(
      {
        businessId,
        actorId,
        action: 'package.items_updated',
        entityType: 'CateringPackage',
        entityId: packageId,
        summary: `Updated dishes on package ${pkg.name} (${items.length} item(s))`,
      },
      tx
    );
  });

  return getAdminPackage(businessId, packageId);
}

export async function addAdminPackageItem(businessId, packageId, item, actorId) {
  assertValidUuid(packageId, 'Package ID');
  assertValidUuid(item.menuItemId, 'MenuItem ID');
  const pkg = await getAdminPackage(businessId, packageId);
  const filtered = (pkg.items || []).filter((i) => i.menuItemId !== item.menuItemId);
  filtered.push({
    menuItemId: item.menuItemId,
    isDefault: item.isDefault !== false,
    isMandatory: Boolean(item.isMandatory),
    additionalPricePerPlate: Number(item.additionalPricePerPlate || 0),
    removalCreditPerPlate: Number(item.removalCreditPerPlate || 0),
    replaceableGroup: item.replaceableGroup || '',
    categoryLabel: item.categoryLabel || '',
    sortOrder: item.sortOrder ?? filtered.length,
  });
  return replaceAdminPackageItems(businessId, packageId, filtered, actorId);
}

export async function removeAdminPackageItem(businessId, packageId, menuItemId, actorId) {
  assertValidUuid(packageId, 'Package ID');
  assertValidUuid(menuItemId, 'MenuItem ID');
  const pkg = await getAdminPackage(businessId, packageId);
  const filtered = (pkg.items || []).filter((i) => i.menuItemId !== menuItemId);
  return replaceAdminPackageItems(businessId, packageId, filtered, actorId);
}
