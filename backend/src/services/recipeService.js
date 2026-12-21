import { prisma } from '../config/db.js';
import { AppError } from '../utils/AppError.js';
import {
  assertValidUuid,
  getScopedRecordById,
  listScopedRecords,
  sanitizeBusinessPayload,
} from '../utils/crudFactory.js';
import { sanitizeStoredImageUrl, suggestFoodPhotoUrl } from '../utils/foodImageCatalog.js';
import { logActivity } from './activityService.js';

function computeBatchCost(ingredients = []) {
  const total = ingredients.reduce(
    (sum, item) => sum + Number(item.quantity || 0) * Number(item.unitCostSnapshot || 0),
    0
  );
  return Math.round(total * 100) / 100;
}

export async function listRecipes(businessId, query = {}) {
  const where = {};
  if (query.approvalStatus && query.approvalStatus !== 'all') {
    where.approvalStatus = query.approvalStatus;
  }
  return listScopedRecords('recipe', businessId, where, { orderBy: { name: 'asc' } });
}

export async function getRecipe(businessId, id) {
  return getScopedRecordById('recipe', businessId, id, 'Recipe');
}

export async function createRecipe(businessId, payload, actorId) {
  if (payload.menuItemId) {
    assertValidUuid(payload.menuItemId, 'MenuItem ID');
    const menu = await prisma.menuItem.findFirst({
      where: { id: payload.menuItemId, businessId },
      select: { id: true },
    });
    if (!menu) {
      throw new AppError('Referenced menu item not found', 404, 'NOT_FOUND');
    }
  }

  const estimatedBatchCost = computeBatchCost(payload.ingredients);
  const clean = sanitizeBusinessPayload(payload);
  if (!sanitizeStoredImageUrl(clean.imageUrl) && payload.imageUrl !== '') {
    clean.imageUrl = suggestFoodPhotoUrl({ name: clean.name, category: clean.category });
  }

  const created = await prisma.$transaction(async (tx) => {
    const recipe = await tx.recipe.create({
      data: {
        ...clean,
        businessId,
        estimatedBatchCost,
      },
    });

    if (recipe.menuItemId) {
      await tx.menuItem.updateMany({
        where: { id: recipe.menuItemId, businessId },
        data: { recipeId: recipe.id, allergens: recipe.allergens },
      });
    }

    await logActivity(
      {
        businessId,
        actorId,
        action: 'recipe.created',
        entityType: 'Recipe',
        entityId: recipe.id,
        summary: `Created recipe ${recipe.name} (${recipe.approvalStatus})`,
      },
      tx
    );

    return recipe;
  });

  return created;
}

export async function updateRecipe(businessId, id, payload, actorId) {
  assertValidUuid(id, 'Recipe ID');
  const existing = await prisma.recipe.findFirst({
    where: { id, businessId },
    select: { id: true },
  });
  if (!existing) {
    throw new AppError('Recipe not found', 404, 'NOT_FOUND');
  }

  const updateData = sanitizeBusinessPayload(payload);
  if (Array.isArray(updateData.ingredients)) {
    updateData.estimatedBatchCost = computeBatchCost(updateData.ingredients);
  }

  if (updateData.menuItemId) {
    assertValidUuid(updateData.menuItemId, 'MenuItem ID');
    const menu = await prisma.menuItem.findFirst({
      where: { id: updateData.menuItemId, businessId },
      select: { id: true },
    });
    if (!menu) {
      throw new AppError('Referenced menu item not found', 404, 'NOT_FOUND');
    }
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.recipe.update({
      where: { id: existing.id },
      data: updateData,
    });

    if (updated.menuItemId) {
      await tx.menuItem.updateMany({
        where: { id: updated.menuItemId, businessId },
        data: { recipeId: updated.id, allergens: updated.allergens },
      });
    }

    await logActivity(
      {
        businessId,
        actorId,
        action: 'recipe.updated',
        entityType: 'Recipe',
        entityId: updated.id,
        summary: `Updated recipe ${updated.name}`,
      },
      tx
    );

    return updated;
  });
}

export async function decideRecipeApproval(
  businessId,
  id,
  { approvalStatus, approvalNotes = '' },
  actorId
) {
  assertValidUuid(id, 'Recipe ID');
  const recipe = await prisma.recipe.findFirst({ where: { id, businessId } });
  if (!recipe) {
    throw new AppError('Recipe not found', 404, 'NOT_FOUND');
  }

  const updated = await prisma.recipe.update({
    where: { id: recipe.id },
    data: {
      approvalStatus,
      approvalNotes,
      approvedBy: approvalStatus === 'approved' ? actorId : null,
      approvedAt: approvalStatus === 'approved' ? new Date() : null,
    },
  });

  await logActivity({
    businessId,
    actorId,
    action: `recipe.${approvalStatus}`,
    entityType: 'Recipe',
    entityId: updated.id,
    summary: `Recipe "${updated.name}" marked ${approvalStatus}`,
  });

  return updated;
}
