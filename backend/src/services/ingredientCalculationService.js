import { prisma } from '../config/db.js';
import { AppError } from '../utils/AppError.js';
import { assertValidUuid } from '../utils/crudFactory.js';
import { formatNormalizedUnit, normalizeQuantityUnit } from '../utils/units.js';

export async function calculateOrderIngredients({
  businessId,
  orderId = null,
  guestCount = null,
  selectedMenu = null,
}) {
  let order = null;
  if (orderId) {
    assertValidUuid(orderId, 'Order ID');
    order = await prisma.order.findFirst({ where: { id: orderId, businessId } });
    if (!order) {
      throw new AppError('Order not found', 404, 'NOT_FOUND');
    }
  }

  const effectiveGuestCount = Number(guestCount || order?.guestCount || 0);
  if (!effectiveGuestCount || effectiveGuestCount <= 0) {
    throw new AppError('A positive guestCount is required for calculation', 400, 'INVALID_GUEST_COUNT');
  }

  const menuSelection =
    Array.isArray(selectedMenu) && selectedMenu.length > 0
      ? selectedMenu
      : order?.selectedMenu || [];

  if (!menuSelection.length) {
    throw new AppError(
      'Selected menu is empty. Add at least one dish to calculate ingredients.',
      400,
      'EMPTY_MENU_SELECTION'
    );
  }

  const [allMenuItems, allRecipes, inventoryItems] = await Promise.all([
    prisma.menuItem.findMany({ where: { businessId } }),
    prisma.recipe.findMany({ where: { businessId } }),
    prisma.ingredient.findMany({ where: { businessId, isActive: true } }),
  ]);

  const menuById = new Map(allMenuItems.map((m) => [String(m.id), m]));
  const menuByName = new Map(allMenuItems.map((m) => [m.name.toLowerCase(), m]));

  const recipeById = new Map(allRecipes.map((r) => [String(r.id), r]));
  const recipeByMenuId = new Map();
  const recipeByName = new Map();
  for (const recipe of allRecipes) {
    if (recipe.menuItemId) {
      const existing = recipeByMenuId.get(String(recipe.menuItemId));
      if (!existing || recipe.approvalStatus === 'approved') {
        recipeByMenuId.set(String(recipe.menuItemId), recipe);
      }
    }
    const existingName = recipeByName.get(recipe.name.toLowerCase());
    if (!existingName || recipe.approvalStatus === 'approved') {
      recipeByName.set(recipe.name.toLowerCase(), recipe);
    }
  }

  const missingRecipes = [];
  const unapprovedRecipes = [];
  const dishCalculations = [];
  const aggregatedMap = new Map();

  for (const selected of menuSelection) {
    const menuItem =
      (selected.menuItemId && menuById.get(String(selected.menuItemId))) ||
      menuByName.get(String(selected.name || '').trim().toLowerCase()) ||
      null;

    const dishName = menuItem?.name || selected.name;

    const useSnapshot =
      order &&
      !selectedMenu &&
      ['Confirmed', 'Preparing', 'Ready', 'Completed'].includes(order.orderStatus) &&
      selected.recipeSnapshot?.approvalStatus === 'approved';

    let recipe = useSnapshot ? selected.recipeSnapshot : null;
    if (!recipe && menuItem?.recipeId) {
      recipe = recipeById.get(String(menuItem.recipeId)) || null;
    }
    if (!recipe && menuItem) {
      recipe = recipeByMenuId.get(String(menuItem.id)) || null;
    }
    if (!recipe && selected.menuItemId) {
      recipe = recipeByMenuId.get(String(selected.menuItemId)) || null;
    }
    if (!recipe) {
      recipe = recipeByName.get(String(dishName || '').trim().toLowerCase()) || null;
    }

    if (!recipe) {
      missingRecipes.push({
        menuItemId: menuItem?.id || selected.menuItemId || null,
        dishName,
        reason: 'No recipe found for this menu item.',
      });
      continue;
    }

    if (recipe.approvalStatus !== 'approved') {
      unapprovedRecipes.push({
        menuItemId: menuItem?.id || selected.menuItemId || null,
        dishName,
        recipeId: recipe.id,
        recipeName: recipe.name,
        approvalStatus: recipe.approvalStatus,
        reason: `Recipe "${recipe.name}" has status "${recipe.approvalStatus}". Only approved recipes can be used in automated calculations.`,
      });
      continue;
    }

    const servingRule = Number(selected.servingFactor || menuItem?.servingRuleRatio || 1);
    const requiredServings = effectiveGuestCount * servingRule;
    const scaleFactor = requiredServings / Number(recipe.baseYield);

    dishCalculations.push({
      dishName,
      recipeId: recipe.id,
      recipeName: recipe.name,
      baseYield: recipe.baseYield,
      servingUnit: recipe.servingUnit,
      requiredServings,
      scaleFactor: Math.round(scaleFactor * 10000) / 10000,
    });

    for (const ing of recipe.ingredients || []) {
      const scaledQty = Number(ing.quantity) * scaleFactor;
      const normalized = normalizeQuantityUnit(scaledQty, ing.unit);
      const identityKey = ing.ingredientId
        ? `id:${String(ing.ingredientId)}`
        : `name:${ing.name.trim().toLowerCase()}`;
      const aggKey = `${identityKey}::${normalized.family}`;

      const current = aggregatedMap.get(aggKey) || {
        ingredientId: ing.ingredientId || null,
        name: ing.name,
        family: normalized.family,
        baseUnit: normalized.baseUnit,
        baseQuantity: 0,
        breakdown: [],
      };

      current.baseQuantity += normalized.baseQuantity;
      const formattedLine = formatNormalizedUnit(
        normalized.family,
        normalized.baseUnit,
        normalized.baseQuantity
      );
      current.breakdown.push({
        dishName,
        recipeName: recipe.name,
        quantity: formattedLine.quantity,
        unit: formattedLine.unit,
      });

      aggregatedMap.set(aggKey, current);
    }
  }

  if (missingRecipes.length > 0 || unapprovedRecipes.length > 0) {
    throw new AppError(
      'Cannot calculate ingredients because one or more selected dishes do not have an approved recipe.',
      422,
      'RECIPE_INPUT_REQUIRED',
      {
        missingRecipes,
        unapprovedRecipes,
      }
    );
  }

  const inventoryById = new Map(inventoryItems.map((i) => [String(i.id), i]));
  const inventoryByName = new Map(inventoryItems.map((i) => [i.name.trim().toLowerCase(), i]));

  const requiredIngredients = Array.from(aggregatedMap.values())
    .map((entry) => {
      const display = formatNormalizedUnit(entry.family, entry.baseUnit, entry.baseQuantity);
      const invMatch =
        (entry.ingredientId && inventoryById.get(String(entry.ingredientId))) ||
        inventoryByName.get(entry.name.trim().toLowerCase()) ||
        null;

      let stockStatus = null;
      if (invMatch) {
        const invNormalized = normalizeQuantityUnit(invMatch.currentStock, invMatch.unit);
        if (invNormalized.family === entry.family) {
          const shortfallBase = Math.max(0, entry.baseQuantity - invNormalized.baseQuantity);
          const shortfallDisplay = formatNormalizedUnit(
            entry.family,
            entry.baseUnit,
            shortfallBase
          );
          stockStatus = {
            ingredientId: invMatch.id,
            currentStock: invMatch.currentStock,
            stockUnit: invMatch.unit,
            shortfall: shortfallDisplay.quantity,
            shortfallUnit: shortfallDisplay.unit,
            sufficient: shortfallBase === 0,
          };
        } else {
          stockStatus = {
            ingredientId: invMatch.id,
            currentStock: invMatch.currentStock,
            stockUnit: invMatch.unit,
            shortfall: null,
            shortfallUnit: null,
            sufficient: null,
          };
        }
      }

      return {
        ingredientId: entry.ingredientId || invMatch?.id || null,
        name: entry.name,
        requiredQuantity: display.quantity,
        unit: display.unit,
        breakdown: entry.breakdown,
        inventory: stockStatus,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    orderId: order?.id || null,
    orderNumber: order?.orderNumber || null,
    guestCount: effectiveGuestCount,
    dishes: dishCalculations,
    ingredients: requiredIngredients,
    calculatedAt: new Date().toISOString(),
  };
}
