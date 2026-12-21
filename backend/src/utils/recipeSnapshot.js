/**
 * Resolves and snapshots approved recipes on confirmed catering orders so subsequent
 * master recipe edits never silently rewrite historical event calculations or costs.
 */

export function resolveRecipeForSelectedItem(selected, menuItems = [], recipes = []) {
  const menuById = new Map(menuItems.map((m) => [String(m.id), m]));
  const menuByName = new Map(menuItems.map((m) => [String(m.name || '').trim().toLowerCase(), m]));
  const recipeById = new Map(recipes.map((r) => [String(r.id), r]));
  const recipeByMenuId = new Map();
  const recipeByName = new Map();

  for (const recipe of recipes) {
    if (recipe.menuItemId) {
      const existing = recipeByMenuId.get(String(recipe.menuItemId));
      if (!existing || recipe.approvalStatus === 'approved') {
        recipeByMenuId.set(String(recipe.menuItemId), recipe);
      }
    }
    const nameKey = String(recipe.name || '').trim().toLowerCase();
    const existingName = recipeByName.get(nameKey);
    if (!existingName || recipe.approvalStatus === 'approved') {
      recipeByName.set(nameKey, recipe);
    }
  }

  const menuItem =
    (selected.menuItemId && menuById.get(String(selected.menuItemId))) ||
    menuByName.get(String(selected.name || '').trim().toLowerCase()) ||
    null;

  const dishName = menuItem?.name || selected.name;
  let recipe = null;
  if (menuItem?.recipeId) {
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

  return { menuItem, recipe };
}

export function snapshotApprovedRecipesOnSelectedMenu(selectedMenu = [], menuItems = [], recipes = []) {
  if (!Array.isArray(selectedMenu) || selectedMenu.length === 0) {
    return [];
  }

  return selectedMenu.map((selected) => {
    if (selected?.recipeSnapshot?.approvalStatus === 'approved') {
      return selected;
    }

    const { menuItem, recipe } = resolveRecipeForSelectedItem(selected, menuItems, recipes);
    if (!recipe || recipe.approvalStatus !== 'approved') {
      return selected;
    }

    return {
      ...selected,
      menuItemId: selected.menuItemId || menuItem?.id || null,
      recipeSnapshot: {
        id: recipe.id,
        name: recipe.name,
        baseYield: Number(recipe.baseYield),
        servingUnit: recipe.servingUnit || 'plates',
        approvalStatus: 'approved',
        estimatedBatchCost: Number(recipe.estimatedBatchCost || 0),
        ingredients: Array.isArray(recipe.ingredients)
          ? recipe.ingredients.map((ing) => ({
              ingredientId: ing.ingredientId || null,
              name: ing.name,
              quantity: Number(ing.quantity),
              unit: ing.unit,
              unitCostSnapshot: Number(ing.unitCostSnapshot || 0),
            }))
          : [],
        snapshottedAt: new Date().toISOString(),
      },
    };
  });
}
