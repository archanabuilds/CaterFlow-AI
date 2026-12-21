import { prisma } from '../config/db.js';
import { AppError } from '../utils/AppError.js';
import {
  assertValidUuid,
  createScopedRecord,
  getScopedRecordById,
  updateScopedRecordById,
} from '../utils/crudFactory.js';
import { sanitizeStoredImageUrl, suggestFoodPhotoUrl } from '../utils/foodImageCatalog.js';
import { logActivity } from './activityService.js';

export async function listMenuItems(businessId, query = {}) {
  const where = { businessId };
  if (query.includeArchived !== 'true') {
    where.isArchived = false;
  }
  if (query.category && query.category !== 'all') {
    where.category = query.category;
  }
  if (query.search && query.search.trim()) {
    const q = query.search.trim();
    where.OR = [
      { name: { contains: q, mode: 'insensitive' } },
      { category: { contains: q, mode: 'insensitive' } },
      { description: { contains: q, mode: 'insensitive' } },
    ];
  }

  return prisma.menuItem.findMany({
    where,
    include: {
      recipe: {
        select: {
          id: true,
          name: true,
          baseYield: true,
          servingUnit: true,
          prepTimeMinutes: true,
          approvalStatus: true,
          estimatedBatchCost: true,
        },
      },
    },
    orderBy: { name: 'asc' },
  });
}

export async function getMenuItem(businessId, id) {
  return getScopedRecordById('menuItem', businessId, id, 'MenuItem', { recipe: true });
}

export async function createMenuItem(businessId, payload, actorId) {
  if (payload.recipeId) {
    assertValidUuid(payload.recipeId, 'Recipe ID');
    const recipe = await prisma.recipe.findFirst({
      where: { id: payload.recipeId, businessId },
      select: { id: true },
    });
    if (!recipe) {
      throw new AppError('Referenced recipe not found', 404, 'NOT_FOUND');
    }
  }

  const normalizedImageUrl =
    payload.imageUrl === ''
      ? ''
      : sanitizeStoredImageUrl(payload.imageUrl) || suggestFoodPhotoUrl(payload);
  const created = await createScopedRecord('menuItem', businessId, {
    ...payload,
    imageUrl: normalizedImageUrl,
  });
  await logActivity({
    businessId,
    actorId,
    action: 'menu.created',
    entityType: 'MenuItem',
    entityId: created.id,
    summary: `Added menu item ${created.name}`,
  });
  return created;
}

export async function updateMenuItem(businessId, id, payload, actorId) {
  if (payload.recipeId) {
    assertValidUuid(payload.recipeId, 'Recipe ID');
    const recipe = await prisma.recipe.findFirst({
      where: { id: payload.recipeId, businessId },
      select: { id: true },
    });
    if (!recipe) {
      throw new AppError('Referenced recipe not found', 404, 'NOT_FOUND');
    }
  }

  const updated = await updateScopedRecordById('menuItem', businessId, id, payload, 'MenuItem');
  await logActivity({
    businessId,
    actorId,
    action: 'menu.updated',
    entityType: 'MenuItem',
    entityId: updated.id,
    summary: `Updated menu item ${updated.name}`,
  });
  return updated;
}

export async function setMenuItemArchived(businessId, id, isArchived, actorId) {
  assertValidUuid(id, 'MenuItem ID');
  const existing = await prisma.menuItem.findFirst({
    where: { id, businessId },
    select: { id: true },
  });
  if (!existing) {
    throw new AppError('MenuItem not found', 404, 'NOT_FOUND');
  }

  const updated = await prisma.menuItem.update({
    where: { id: existing.id },
    data: {
      isArchived,
      isAvailable: !isArchived,
      archivedAt: isArchived ? new Date() : null,
    },
  });

  await logActivity({
    businessId,
    actorId,
    action: isArchived ? 'menu.archived' : 'menu.restored',
    entityType: 'MenuItem',
    entityId: updated.id,
    summary: `${isArchived ? 'Archived' : 'Restored'} menu item ${updated.name}`,
  });

  return updated;
}
