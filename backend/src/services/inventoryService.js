import crypto from 'node:crypto';
import { prisma, withDatabaseRetry } from '../config/db.js';
import { AppError } from '../utils/AppError.js';
import {
  assertValidUuid,
  sanitizeBusinessPayload,
  updateScopedRecordById,
} from '../utils/crudFactory.js';
import { runIdempotentOperation } from '../utils/requestIdempotency.js';
import { sanitizeStoredImageUrl, suggestRawIngredientPhotoUrl } from '../utils/foodImageCatalog.js';
import { convertQuantity, getUnitFamily } from '../utils/units.js';
import { logActivity } from './activityService.js';

export async function listIngredients(businessId, query = {}) {
  const where = { businessId, isActive: true };
  if (query.category && query.category !== 'all') {
    where.category = query.category;
  }
  if (query.search && query.search.trim()) {
    const q = query.search.trim();
    where.OR = [
      { name: { contains: q, mode: 'insensitive' } },
      { category: { contains: q, mode: 'insensitive' } },
      { supplierName: { contains: q, mode: 'insensitive' } },
    ];
  }

  const [items, activeReservations] = await Promise.all([
    prisma.ingredient.findMany({
      where,
      orderBy: { name: 'asc' },
    }),
    prisma.stockReservation.findMany({
      where: { businessId, status: 'active' },
    }),
  ]);

  const reservedByIngId = new Map();
  for (const resv of activeReservations) {
    const key = String(resv.ingredientId);
    reservedByIngId.set(key, (reservedByIngId.get(key) || 0) + Number(resv.quantityReserved || 0));
  }

  const enriched = items.map((doc) => {
    const reservedStock = Math.round((reservedByIngId.get(String(doc.id)) || 0) * 1000) / 1000;
    const availableStock = Math.max(
      0,
      Math.round((Number(doc.currentStock) - reservedStock) * 1000) / 1000
    );
    const isLowStock = availableStock <= Number(doc.minimumStock);
    return {
      ...doc,
      reservedStock,
      availableStock,
      isLowStock,
    };
  });

  if (query.lowStockOnly === 'true') {
    return enriched.filter((item) => item.isLowStock);
  }
  return enriched;
}

export async function listLowStockAlerts(businessId) {
  return listIngredients(businessId, { lowStockOnly: 'true' });
}

export async function createIngredientIdempotent(
  businessId,
  payload,
  actorId,
  options = {}
) {
  const rawClean = sanitizeBusinessPayload(payload);
  const effectiveKey = String(options.idempotencyKey || rawClean.idempotencyKey || '').trim() || null;
  const clean = { ...rawClean };
  delete clean.idempotencyKey;
  if (!sanitizeStoredImageUrl(clean.imageUrl) && payload.imageUrl !== '') {
    clean.imageUrl = suggestRawIngredientPhotoUrl({ name: clean.name });
  }

  if (clean.preferredSupplierId) {
    assertValidUuid(clean.preferredSupplierId, 'Preferred Supplier ID');
    const supplier = await prisma.supplier.findFirst({
      where: { id: clean.preferredSupplierId, businessId },
      select: { id: true },
    });
    if (!supplier) {
      throw new AppError('Preferred supplier not found', 404, 'NOT_FOUND');
    }
  }

  const recoverCommittedIngredient = async (error, fingerprint) => {
    if (!effectiveKey || error?.code !== 'P2002') {
      return null;
    }

    const recentLogs = await prisma.activityLog.findMany({
      where: {
        businessId,
        action: 'ingredient.created',
        entityType: 'Ingredient',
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
        'Idempotency-Key was already used with different ingredient data.',
        409,
        'IDEMPOTENCY_KEY_REUSE'
      );
    }

    return prisma.ingredient.findFirst({
      where: { id: match.entityId, businessId },
    });
  };

  return runIdempotentOperation({
    businessId,
    scope: 'ingredient.create',
    idempotencyKey: effectiveKey,
    payload: clean,
    onDuplicateConflict: recoverCommittedIngredient,
    execute: async (fingerprint) => {
      const executeBatchWrite = async () => {
        const ingredientId = crypto.randomUUID();
        const txOps = [
          prisma.ingredient.create({
            data: { ...clean, id: ingredientId, businessId },
          }),
        ];

        if (Number(clean.currentStock) > 0) {
          txOps.push(
            prisma.stockTransaction.create({
              data: {
                businessId,
                ingredientId,
                ingredientName: clean.name,
                type: 'addition',
                quantity: clean.currentStock,
                quantityDelta: clean.currentStock,
                previousStock: 0,
                resultingStock: clean.currentStock,
                newStock: clean.currentStock,
                unit: clean.unit,
                reason: 'Initial opening stock',
                referenceType: 'Manual',
                performedBy: actorId,
                idempotencyKey: effectiveKey ? `ingredient-init:${effectiveKey}` : null,
              },
            })
          );
        }

        txOps.push(
          logActivity({
            businessId,
            actorId,
            action: 'ingredient.created',
            entityType: 'Ingredient',
            entityId: ingredientId,
            summary: `Added ingredient ${clean.name} (${clean.currentStock} ${clean.unit})`,
            metadata: effectiveKey
              ? { idempotencyKey: effectiveKey, payloadHash: fingerprint }
              : {},
          })
        );

        const [created] = await prisma.$transaction(txOps);
        return created;
      };

      // Only retry transient connection resets on write when protected by an idempotencyKey.
      if (effectiveKey) {
        return withDatabaseRetry(executeBatchWrite, {
          maxRetries: 1,
          baseDelayMs: 100,
          operationName: 'createIngredient',
        });
      }
      return executeBatchWrite();
    },
  });
}

export async function createIngredient(businessId, payload, actorId, options = {}) {
  const { result } = await createIngredientIdempotent(businessId, payload, actorId, options);
  return result;
}

export async function updateIngredient(businessId, id, payload) {
  assertValidUuid(id, 'Ingredient ID');
  const existing = await prisma.ingredient.findFirst({ where: { id, businessId } });
  if (!existing) {
    throw new AppError('Ingredient not found', 404, 'NOT_FOUND');
  }

  if (
    payload.currentStock !== undefined &&
    Number(payload.currentStock) !== Number(existing.currentStock)
  ) {
    throw new AppError(
      'Stock cannot be overwritten silently via edit. Use the stock adjustment endpoint.',
      400,
      'SILENT_STOCK_OVERWRITE_BLOCKED'
    );
  }

  if (payload.unit && getUnitFamily(payload.unit) !== getUnitFamily(existing.unit)) {
    throw new AppError(
      `Incompatible unit change from "${existing.unit}" to "${payload.unit}".`,
      400,
      'INCOMPATIBLE_UNITS'
    );
  }

  const { currentStock: _ignored, ...safeUpdates } = payload;
  return updateScopedRecordById('ingredient', businessId, id, safeUpdates, 'Ingredient');
}

export async function adjustIngredientStock(
  businessId,
  id,
  {
    type,
    quantity,
    unit = null,
    reason,
    relatedOrderId = null,
    referenceType = 'Manual',
    referenceId = null,
    idempotencyKey = undefined,
  },
  actor,
  externalTx = null
) {
  const actorId = actor?.id || actor || null;
  const actorName = actor?.name || '';
  assertValidUuid(id, 'Ingredient ID');
  if (relatedOrderId) {
    assertValidUuid(relatedOrderId, 'Order ID');
  }

  const execute = async (tx) => {
    if (idempotencyKey) {
      const duplicate = await tx.stockTransaction.findFirst({
        where: { businessId, idempotencyKey },
      });
      if (duplicate) {
        throw new AppError(
          'Duplicate stock transaction detected and blocked.',
          409,
          'DUPLICATE_TRANSACTION'
        );
      }
    }

    const ingredient = await tx.ingredient.findFirst({
      where: { id, businessId },
    });
    if (!ingredient) {
      throw new AppError('Ingredient not found', 404, 'NOT_FOUND');
    }

    const effectiveUnit = unit || ingredient.unit;
    const convertedQty = convertQuantity(Number(quantity), effectiveUnit, ingredient.unit);

    const previousStock = Number(ingredient.currentStock);
    let newStock = previousStock;

    if (type === 'addition' || type === 'goods_received') {
      newStock = previousStock + convertedQty;
    } else if (type === 'deduction' || type === 'wastage') {
      if (previousStock - convertedQty < 0) {
        throw new AppError(
          `Insufficient stock for ${ingredient.name}: available ${previousStock} ${ingredient.unit}, requested ${convertedQty} ${ingredient.unit}`,
          400,
          'INSUFFICIENT_STOCK'
        );
      }
      newStock = previousStock - convertedQty;
    } else if (type === 'adjustment') {
      newStock = convertedQty;
    }

    const resultingStock = Number(newStock.toFixed(3));
    const quantityDelta = Number((resultingStock - previousStock).toFixed(3));

    const updatedCount = await tx.ingredient.updateMany({
      where: {
        id: ingredient.id,
        businessId,
        currentStock: previousStock,
      },
      data: { currentStock: resultingStock },
    });
    if (updatedCount.count === 0) {
      throw new AppError(
        `Concurrent stock update conflict for ${ingredient.name}. Please retry.`,
        409,
        'CONCURRENT_MODIFICATION'
      );
    }
    const updatedIngredient = await tx.ingredient.findUnique({ where: { id: ingredient.id } });

    const resolvedRefType = relatedOrderId ? 'Order' : referenceType;
    const resolvedRefId = relatedOrderId || referenceId;

    const transaction = await tx.stockTransaction.create({
      data: {
        businessId,
        ingredientId: ingredient.id,
        ingredientName: ingredient.name,
        type,
        quantity: convertedQty,
        quantityDelta,
        previousStock,
        resultingStock,
        newStock: resultingStock,
        unit: ingredient.unit,
        inputQuantity: Number(quantity),
        inputUnit: effectiveUnit,
        reason,
        referenceType: resolvedRefType,
        referenceId: resolvedRefId,
        relatedOrderId: relatedOrderId || (resolvedRefType === 'Order' ? resolvedRefId : null),
        performedBy: actorId,
        performedByName: actorName,
        idempotencyKey: idempotencyKey || null,
      },
    });

    await logActivity(
      {
        businessId,
        actorId,
        action: `inventory.${type}`,
        entityType: 'Ingredient',
        entityId: ingredient.id,
        summary: `${ingredient.name} (${type}): ${previousStock} -> ${resultingStock} ${ingredient.unit} (${reason})`,
      },
      tx
    );

    return { ingredient: updatedIngredient, transaction };
  };

  if (externalTx) {
    return execute(externalTx);
  }
  const MAX_CAS_RETRIES = 3;
  for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt += 1) {
    try {
      return await prisma.$transaction(execute);
    } catch (error) {
      if (error?.code === 'CONCURRENT_MODIFICATION' && attempt < MAX_CAS_RETRIES - 1) {
        continue;
      }
      throw error;
    }
  }
}

export async function listStockTransactions(businessId, query = {}) {
  const where = { businessId };
  if (query.ingredientId) {
    assertValidUuid(query.ingredientId, 'Ingredient ID');
    where.ingredientId = query.ingredientId;
  }
  if (query.type && query.type !== 'all') {
    where.type = query.type;
  }

  return prisma.stockTransaction.findMany({
    where,
    include: {
      relatedOrder: {
        select: { id: true, orderNumber: true, customerName: true, eventDate: true },
      },
      actor: {
        select: { id: true, name: true, role: true },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: 150,
  });
}
