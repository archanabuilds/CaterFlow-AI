import { AppError } from '../utils/AppError.js';
import { sanitizeStoredImageUrl } from '../utils/foodImageCatalog.js';
import { evaluateBulkDiscount, fromPaise, toPaise } from './discountEngine.js';

export function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function normalizeStr(val) {
  return String(val || '').trim().toLowerCase();
}

export function resolveMenuItemPriceForPackage(pkg, menuItem, packageItemEntry = null) {
  if (packageItemEntry && !packageItemEntry.isDefault) {
    return roundMoney(packageItemEntry.additionalPricePerPlate || 0);
  }

  const overrides =
    menuItem?.packagePriceOverrides && typeof menuItem.packagePriceOverrides === 'object'
      ? menuItem.packagePriceOverrides
      : {};

  if (pkg?.id && overrides[pkg.id] !== undefined) {
    return roundMoney(overrides[pkg.id]);
  }

  const pkgCategoryNorm = normalizeStr(pkg?.foodCategory);
  const pkgNameNorm = normalizeStr(pkg?.name);
  for (const [key, val] of Object.entries(overrides)) {
    const keyNorm = normalizeStr(key);
    if (keyNorm === pkgCategoryNorm || keyNorm === pkgNameNorm) {
      return roundMoney(val);
    }
  }

  return roundMoney(menuItem?.priceAdjustmentPerPlate || 0);
}

export function isMenuItemEligibleForPackage(pkg, menuItem, pkgItemMap) {
  if (!menuItem || menuItem.isArchived || !menuItem.isAvailable || menuItem.isCustomerVisible === false) {
    return false;
  }

  if (pkg.dietaryType === 'veg' && !menuItem.isVegetarian) {
    return false;
  }

  if (pkgItemMap.has(menuItem.id)) {
    return true;
  }

  const eligible = Array.isArray(menuItem.eligiblePackageCategories)
    ? menuItem.eligiblePackageCategories
    : [];
  if (eligible.length === 0) {
    return true;
  }

  const pkgCategoryNorm = normalizeStr(pkg.foodCategory);
  const pkgNameNorm = normalizeStr(pkg.name);
  return eligible.some((cat) => {
    const c = normalizeStr(cat);
    return c === pkgCategoryNorm || c === pkgNameNorm;
  });
}

function findDuplicates(arr) {
  const seen = new Set();
  const dups = new Set();
  for (const item of arr) {
    if (seen.has(item)) dups.add(item);
    seen.add(item);
  }
  return Array.from(dups);
}

function validationError(message, details = []) {
  return new AppError(message, 400, 'PRICING_VALIDATION_ERROR', details);
}

/**
 * Deterministic package menu validation & pricing engine.
 * Never consumes client-sent totals, unit prices, or discounts.
 */
export function computePackageCustomizationQuote({
  pkg,
  packageItems = [],
  allMenuItems = [],
  bulkDiscountRules = [],
  selection = {},
}) {
  if (!pkg || !pkg.isActive || pkg.isCustomerVisible === false) {
    throw new AppError('Catering package not found or inactive', 404, 'NOT_FOUND');
  }

  const guestCount = Number(selection.guestCount);
  if (!Number.isInteger(guestCount) || guestCount <= 0) {
    throw validationError('Guest count must be a positive integer.', [
      { field: 'guestCount', message: 'Guest count must be a positive integer.' },
    ]);
  }

  if (pkg.minimumGuestCount && guestCount < Number(pkg.minimumGuestCount)) {
    throw validationError(
      `Minimum guest count for ${pkg.name} is ${pkg.minimumGuestCount} (requested ${guestCount}).`,
      [
        {
          field: 'guestCount',
          message: `Minimum ${pkg.minimumGuestCount} guests required for ${pkg.name}.`,
        },
      ]
    );
  }

  const addedMenuItemIds = Array.isArray(selection.addedMenuItemIds)
    ? selection.addedMenuItemIds.map((id) => String(id).trim())
    : [];
  const removedDefaultItemIds = Array.isArray(selection.removedDefaultItemIds)
    ? selection.removedDefaultItemIds.map((id) => String(id).trim())
    : [];
  const replacements = Array.isArray(selection.replacements)
    ? selection.replacements.map((r) => ({
        removeMenuItemId: String(r.removeMenuItemId || '').trim(),
        addMenuItemId: String(r.addMenuItemId || '').trim(),
      }))
    : [];

  // Duplicate checks
  const dupAdded = findDuplicates(addedMenuItemIds);
  if (dupAdded.length > 0) {
    throw validationError('Duplicate dish selections are not allowed in added items.', [
      { field: 'addedMenuItemIds', message: `Duplicate item(s): ${dupAdded.join(', ')}` },
    ]);
  }
  const dupRemoved = findDuplicates(removedDefaultItemIds);
  if (dupRemoved.length > 0) {
    throw validationError('Duplicate dish IDs are not allowed in removed items.', [
      { field: 'removedDefaultItemIds', message: `Duplicate item(s): ${dupRemoved.join(', ')}` },
    ]);
  }

  const replaceRemoveIds = replacements.map((r) => r.removeMenuItemId);
  const replaceAddIds = replacements.map((r) => r.addMenuItemId);
  if (findDuplicates(replaceRemoveIds).length > 0 || findDuplicates(replaceAddIds).length > 0) {
    throw validationError('Duplicate dish IDs are not allowed in replacements.', [
      { field: 'replacements', message: 'Each replaced dish and replacement dish must be unique.' },
    ]);
  }

  const menuMap = new Map(allMenuItems.map((m) => [m.id, m]));
  const pkgItemMap = new Map(packageItems.map((pi) => [pi.menuItemId, pi]));
  const defaultPkgItems = packageItems
    .filter((pi) => pi.isDefault !== false)
    .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
  const defaultIdSet = new Set(defaultPkgItems.map((pi) => pi.menuItemId));

  // Cross-list conflict checks
  const removedSet = new Set(removedDefaultItemIds);
  const replacedOutSet = new Set(replaceRemoveIds);
  const addedSet = new Set(addedMenuItemIds);
  const replacedInSet = new Set(replaceAddIds);

  for (const id of removedSet) {
    if (replacedOutSet.has(id)) {
      throw validationError('A default dish cannot be both removed and replaced.', [
        { field: 'replacements', message: `Conflicting action for dish ${id}.` },
      ]);
    }
    if (addedSet.has(id)) {
      throw validationError('A default dish cannot be both removed and added simultaneously.', [
        { field: 'addedMenuItemIds', message: `Conflicting action for dish ${id}.` },
      ]);
    }
  }

  for (const id of addedSet) {
    if (replacedInSet.has(id)) {
      throw validationError('Duplicate item selection across additions and replacements.', [
        { field: 'addedMenuItemIds', message: `Dish ${id} appears in both added and replacement items.` },
      ]);
    }
  }

  for (const r of replacements) {
    if (!r.removeMenuItemId || !r.addMenuItemId) {
      throw validationError('Replacement requires both removeMenuItemId and addMenuItemId.');
    }
    if (r.removeMenuItemId === r.addMenuItemId) {
      throw validationError('Cannot replace a dish with itself.', [
        { field: 'replacements', message: 'Replacement dish must differ from removed dish.' },
      ]);
    }
  }

  const validateTargetAddition = (menuItemId, contextLabel = 'add') => {
    const item = menuMap.get(menuItemId);
    if (!item) {
      throw validationError(`Selected menu item (${menuItemId}) does not exist.`, [
        { field: contextLabel, message: `Unknown item ${menuItemId}` },
      ]);
    }
    if (item.isArchived || !item.isAvailable || item.isCustomerVisible === false) {
      throw validationError(`Dish "${item.name}" is currently unavailable for selection.`, [
        { field: contextLabel, message: `Unavailable item: ${item.name}` },
      ]);
    }
    if (pkg.dietaryType === 'veg' && !item.isVegetarian) {
      throw validationError(
        `Pure Veg package "${pkg.name}" cannot include Non-Veg dish "${item.name}".`,
        [{ field: contextLabel, message: `${item.name} is Non-Veg.` }]
      );
    }
    if (!isMenuItemEligibleForPackage(pkg, item, pkgItemMap)) {
      throw validationError(
        `Dish "${item.name}" is not eligible for "${pkg.name}" (${pkg.foodCategory}).`,
        [{ field: contextLabel, message: `${item.name} is not eligible for ${pkg.name}.` }]
      );
    }
    return item;
  };

  const validateRemovableDefault = (menuItemId, contextLabel = 'remove') => {
    if (!defaultIdSet.has(menuItemId)) {
      const maybeItem = menuMap.get(menuItemId);
      throw validationError(
        `Dish "${maybeItem?.name || menuItemId}" is not a default item of "${pkg.name}".`,
        [{ field: contextLabel, message: 'Only default package items can be removed or replaced.' }]
      );
    }
    const pkgItem = pkgItemMap.get(menuItemId);
    const menuItem = menuMap.get(menuItemId);
    if (pkgItem?.isMandatory) {
      throw validationError(
        `Mandatory dish "${menuItem?.name || menuItemId}" cannot be removed or replaced in "${pkg.name}".`,
        [{ field: contextLabel, message: `${menuItem?.name || 'Item'} is required in ${pkg.name}.` }]
      );
    }
    return { pkgItem, menuItem };
  };

  // Validate removals
  const removedItems = [];
  let removedItemsCreditPerPlate = 0;
  for (const id of removedDefaultItemIds) {
    const { pkgItem, menuItem } = validateRemovableDefault(id, 'removedDefaultItemIds');
    const credit = roundMoney(pkgItem.removalCreditPerPlate || 0);
    removedItemsCreditPerPlate = roundMoney(removedItemsCreditPerPlate + credit);
    removedItems.push({
      menuItemId: id,
      name: menuItem?.name || 'Removed Dish',
      category: pkgItem.categoryLabel || menuItem?.category || '',
      removalCreditPerPlate: credit,
    });
  }

  // Validate additions
  const addedItems = [];
  let addedItemsChargePerPlate = 0;
  for (const id of addedMenuItemIds) {
    if (defaultIdSet.has(id) && !removedSet.has(id) && !replacedOutSet.has(id)) {
      const existingItem = menuMap.get(id);
      throw validationError(
        `Dish "${existingItem?.name || id}" is already included in "${pkg.name}".`,
        [{ field: 'addedMenuItemIds', message: 'Duplicate selection of included dish.' }]
      );
    }
    const item = validateTargetAddition(id, 'addedMenuItemIds');
    const pkgItemEntry = pkgItemMap.get(id) || null;
    const addPrice = resolveMenuItemPriceForPackage(pkg, item, pkgItemEntry);
    addedItemsChargePerPlate = roundMoney(addedItemsChargePerPlate + addPrice);
    addedItems.push({
      menuItemId: item.id,
      name: item.name,
      category: item.category,
      isVegetarian: Boolean(item.isVegetarian),
      imageUrl: sanitizeStoredImageUrl(item.imageUrl),
      pricePerPlate: addPrice,
      pricingType: 'added_extra',
    });
  }

  // Validate replacements
  const replacementDetails = [];
  let replacementNetPerPlate = 0;
  for (const rep of replacements) {
    const { pkgItem: oldPkgItem, menuItem: oldMenu } = validateRemovableDefault(
      rep.removeMenuItemId,
      'replacements'
    );
    if (defaultIdSet.has(rep.addMenuItemId) && !removedSet.has(rep.addMenuItemId) && !replacedOutSet.has(rep.addMenuItemId)) {
      const dupTarget = menuMap.get(rep.addMenuItemId);
      throw validationError(
        `Replacement dish "${dupTarget?.name || rep.addMenuItemId}" is already included in "${pkg.name}".`,
        [{ field: 'replacements', message: 'Duplicate selection in replacement.' }]
      );
    }

    const newItem = validateTargetAddition(rep.addMenuItemId, 'replacements');
    const newPkgEntry = pkgItemMap.get(rep.addMenuItemId) || null;

    if (oldPkgItem?.replaceableGroup) {
      const groupNorm = normalizeStr(oldPkgItem.replaceableGroup);
      const newGroupNorm = normalizeStr(newPkgEntry?.replaceableGroup);
      const oldCatNorm = normalizeStr(oldMenu?.category);
      const newCatNorm = normalizeStr(newItem.category);
      const groupMatches =
        (newGroupNorm && newGroupNorm === groupNorm) ||
        newCatNorm === oldCatNorm ||
        newCatNorm.includes(groupNorm.replace(/-/g, ' '));
      if (!groupMatches) {
        throw validationError(
          `Dish "${newItem.name}" cannot replace "${oldMenu?.name}" (compatible category/group: ${oldPkgItem.replaceableGroup}).`,
          [{ field: 'replacements', message: 'Incompatible replacement category/group.' }]
        );
      }
    }

    const oldCredit = roundMoney(oldPkgItem.removalCreditPerPlate || 0);
    const newAddPrice = resolveMenuItemPriceForPackage(pkg, newItem, newPkgEntry);
    const netDelta = roundMoney(newAddPrice - oldCredit);
    replacementNetPerPlate = roundMoney(replacementNetPerPlate + netDelta);

    replacementDetails.push({
      removedMenuItemId: rep.removeMenuItemId,
      removedName: oldMenu?.name || 'Removed Dish',
      removalCreditPerPlate: oldCredit,
      addedMenuItemId: newItem.id,
      addedName: newItem.name,
      addedCategory: newItem.category,
      addedIsVegetarian: Boolean(newItem.isVegetarian),
      addedPricePerPlate: newAddPrice,
      netPriceDifferencePerPlate: netDelta,
    });
  }

  // Build final active dish list
  const selectedItems = [];
  let includedAdjustmentsPerPlate = 0;

  for (const pi of defaultPkgItems) {
    if (removedSet.has(pi.menuItemId) || replacedOutSet.has(pi.menuItemId)) continue;
    const item = menuMap.get(pi.menuItemId);
    if (!item || item.isArchived || !item.isAvailable || item.isCustomerVisible === false) {
      continue;
    }
    if (pkg.dietaryType === 'veg' && !item.isVegetarian) {
      throw validationError(
        `Package configuration error: Pure Veg package "${pkg.name}" contains Non-Veg dish "${item.name}".`
      );
    }
    const adj = roundMoney(pi.additionalPricePerPlate || 0);
    includedAdjustmentsPerPlate = roundMoney(includedAdjustmentsPerPlate + adj);
    selectedItems.push({
      menuItemId: item.id,
      name: item.name,
      category: pi.categoryLabel || item.category,
      isVegetarian: Boolean(item.isVegetarian),
      imageUrl: sanitizeStoredImageUrl(item.imageUrl),
      isDefault: true,
      isMandatory: Boolean(pi.isMandatory),
      priceAdjustmentPerPlate: adj,
      pricingType: adj > 0 ? 'default_upgrade' : 'included',
      servingFactor: 1,
    });
  }

  for (const rep of replacementDetails) {
    const newItem = menuMap.get(rep.addedMenuItemId);
    selectedItems.push({
      menuItemId: rep.addedMenuItemId,
      name: rep.addedName,
      category: rep.addedCategory,
      isVegetarian: rep.addedIsVegetarian,
      imageUrl: sanitizeStoredImageUrl(newItem?.imageUrl),
      isDefault: false,
      isMandatory: false,
      replacedMenuItemId: rep.removedMenuItemId,
      replacedName: rep.removedName,
      priceAdjustmentPerPlate: rep.addedPricePerPlate,
      netDifferencePerPlate: rep.netPriceDifferencePerPlate,
      pricingType: 'replacement',
      servingFactor: 1,
    });
  }

  for (const added of addedItems) {
    selectedItems.push({
      menuItemId: added.menuItemId,
      name: added.name,
      category: added.category,
      isVegetarian: added.isVegetarian,
      imageUrl: added.imageUrl,
      isDefault: false,
      isMandatory: false,
      priceAdjustmentPerPlate: added.pricePerPlate,
      pricingType: 'added_extra',
      servingFactor: 1,
    });
  }

  // Min / Max item count validation
  if (pkg.minSelectableItems != null && selectedItems.length < Number(pkg.minSelectableItems)) {
    throw validationError(
      `Select at least ${pkg.minSelectableItems} dishes for "${pkg.name}" (currently ${selectedItems.length}).`,
      [{ field: 'selectedItems', message: `Minimum ${pkg.minSelectableItems} dishes required.` }]
    );
  }
  if (pkg.maxSelectableItems != null && selectedItems.length > Number(pkg.maxSelectableItems)) {
    throw validationError(
      `Maximum ${pkg.maxSelectableItems} dishes allowed for "${pkg.name}" (currently ${selectedItems.length}).`,
      [{ field: 'selectedItems', message: `Maximum ${pkg.maxSelectableItems} dishes allowed.` }]
    );
  }

  // Category selection rules validation (if configured)
  const categoryRules =
    pkg.categoryRules && typeof pkg.categoryRules === 'object' ? pkg.categoryRules : {};
  const countsByCategory = new Map();
  for (const item of selectedItems) {
    const catKey = normalizeStr(item.category);
    countsByCategory.set(catKey, (countsByCategory.get(catKey) || 0) + 1);
  }
  for (const [catName, rule] of Object.entries(categoryRules)) {
    const count = countsByCategory.get(normalizeStr(catName)) || 0;
    if (rule?.min !== undefined && count < Number(rule.min)) {
      throw validationError(
        `Category "${catName}" requires at least ${rule.min} item(s) (currently ${count}).`,
        [{ field: 'categoryRules', message: `${catName}: minimum ${rule.min} item(s)` }]
      );
    }
    if (rule?.max !== undefined && count > Number(rule.max)) {
      throw validationError(
        `Category "${catName}" allows at most ${rule.max} item(s) (currently ${count}).`,
        [{ field: 'categoryRules', message: `${catName}: maximum ${rule.max} item(s)` }]
      );
    }
  }

  const basePricePerPlate = roundMoney(pkg.basePricePerPlate || 0);
  const netAdjustmentPerPlate = roundMoney(
    includedAdjustmentsPerPlate +
      addedItemsChargePerPlate -
      removedItemsCreditPerPlate +
      replacementNetPerPlate
  );
  const finalPricePerPlate = roundMoney(Math.max(0, basePricePerPlate + netAdjustmentPerPlate));
  const subtotalPaise = Math.max(0, toPaise(finalPricePerPlate) * guestCount);
  const subtotal = fromPaise(subtotalPaise);

  const discountResult = evaluateBulkDiscount({
    rules: bulkDiscountRules,
    guestCount,
    eligibleSubtotal: subtotal,
    pkg,
    eventType: selection.eventType || '',
    evaluationDate: selection.evaluationDate || null,
  });

  const discountAmount = discountResult.discountAmount;
  const finalEstimatedAmount = discountResult.finalEstimatedAmount;

  return {
    valid: true,
    packageId: pkg.id,
    packageName: pkg.name,
    foodCategory: pkg.foodCategory,
    dietaryType: pkg.dietaryType,
    minimumGuestCount: pkg.minimumGuestCount ?? null,
    guestCount,
    breakdown: {
      basePricePerPlate,
      includedAdjustmentsPerPlate,
      addedItemsChargePerPlate,
      removedItemsCreditPerPlate,
      replacementNetPerPlate,
      netAdjustmentPerPlate,
      finalPricePerPlate,
      guestCount,
      originalSubtotal: subtotal,
      subtotal,
      discountAmount,
      discountType: discountResult.discountType,
      discountValue: discountResult.discountValue,
      discountLabel: discountResult.discountLabel,
      appliedDiscountRule: discountResult.rule,
      finalEstimatedAmount,
    },
    selectedItems,
    removedItems,
    replacements: replacementDetails,
    counts: {
      totalSelected: selectedItems.length,
      vegCount: selectedItems.filter((i) => i.isVegetarian).length,
      nonVegCount: selectedItems.filter((i) => !i.isVegetarian).length,
      addedCount: addedItems.length,
      removedCount: removedItems.length,
      replacedCount: replacementDetails.length,
    },
  };
}
