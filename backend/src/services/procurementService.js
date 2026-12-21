import { prisma } from '../config/db.js';
import { AppError } from '../utils/AppError.js';
import { assertValidUuid, listScopedRecords } from '../utils/crudFactory.js';
import { convertQuantity } from '../utils/units.js';
import { logActivity } from './activityService.js';
import { adjustIngredientStock } from './inventoryService.js';

const RECEIVABLE_STATUSES = ['Approved', 'Ordered', 'Partially Received'];
const CANCELLABLE_STATUSES = ['Draft', 'Pending Approval', 'Approved'];

export async function listPurchaseRequests(businessId, query = {}) {
  const where = {};
  if (query.approvalStatus && query.approvalStatus !== 'all') {
    where.approvalStatus = query.approvalStatus;
  }
  return listScopedRecords('purchaseRequest', businessId, where);
}

export async function listPurchaseHistory(businessId) {
  return prisma.purchaseRequest.findMany({
    where: {
      businessId,
      approvalStatus: { in: ['Partially Received', 'Received'] },
    },
    orderBy: [{ receivedAt: 'desc' }, { updatedAt: 'desc' }],
  });
}

export async function createPurchaseRequest(businessId, payload, actorId) {
  assertValidUuid(payload.supplierId, 'Supplier ID');
  if (payload.relatedOrderId) {
    assertValidUuid(payload.relatedOrderId, 'Related Order ID');
  }

  const supplier = await prisma.supplier.findFirst({
    where: { id: payload.supplierId, businessId },
  });
  if (!supplier) {
    throw new AppError('Supplier not found', 404, 'NOT_FOUND');
  }

  const enrichedItems = [];
  let estimatedCost = 0;

  for (const row of payload.items) {
    assertValidUuid(row.ingredientId, 'Ingredient ID');
    const ingredient = await prisma.ingredient.findFirst({
      where: { id: row.ingredientId, businessId },
    });
    if (!ingredient) {
      throw new AppError(`Ingredient ${row.ingredientId} not found`, 404, 'NOT_FOUND');
    }

    const qtyInIngUnit = row.unit
      ? convertQuantity(row.quantity, row.unit, ingredient.unit)
      : row.quantity;
    const lineCost = qtyInIngUnit * ingredient.unitCost;
    estimatedCost += lineCost;

    enrichedItems.push({
      ingredientId: ingredient.id,
      name: ingredient.name,
      quantity: Math.round(qtyInIngUnit * 1000) / 1000,
      receivedQuantity: 0,
      unit: ingredient.unit,
      unitCost: ingredient.unitCost,
    });
  }

  const initialStatus = payload.status === 'Draft' ? 'Draft' : 'Pending Approval';
  const requestNumber = `PR-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;

  const pr = await prisma.purchaseRequest.create({
    data: {
      businessId,
      requestNumber,
      supplierId: supplier.id,
      supplierName: supplier.name,
      relatedOrderId: payload.relatedOrderId || null,
      requestedBy: actorId,
      neededByDate: payload.neededByDate,
      items: enrichedItems,
      estimatedCost: Math.round(estimatedCost * 100) / 100,
      approvalStatus: initialStatus,
      notes: payload.notes || '',
    },
  });

  await logActivity({
    businessId,
    actorId,
    action: 'purchase_request.created',
    entityType: 'PurchaseRequest',
    entityId: pr.id,
    summary: `Created purchase request ${pr.requestNumber} (${initialStatus})`,
  });

  return pr;
}

export async function submitPurchaseRequest(businessId, id, actorId) {
  assertValidUuid(id, 'Purchase Request ID');
  const pr = await prisma.purchaseRequest.findFirst({ where: { id, businessId } });
  if (!pr) {
    throw new AppError('Purchase request not found', 404, 'NOT_FOUND');
  }
  if (pr.approvalStatus !== 'Draft') {
    throw new AppError('Only Draft purchase requests can be submitted', 400, 'INVALID_STATE');
  }

  const updated = await prisma.purchaseRequest.update({
    where: { id: pr.id },
    data: { approvalStatus: 'Pending Approval' },
  });

  await logActivity({
    businessId,
    actorId,
    action: 'purchase_request.submitted',
    entityType: 'PurchaseRequest',
    entityId: updated.id,
    summary: `Submitted ${updated.requestNumber} for owner approval`,
  });

  return updated;
}

export async function decidePurchaseRequest(
  businessId,
  id,
  { approvalStatus, rejectionReason = '' },
  actorId
) {
  assertValidUuid(id, 'Purchase Request ID');
  const pr = await prisma.purchaseRequest.findFirst({ where: { id, businessId } });
  if (!pr) {
    throw new AppError('Purchase request not found', 404, 'NOT_FOUND');
  }
  if (pr.approvalStatus !== 'Pending Approval') {
    throw new AppError(
      'Only purchase requests in Pending Approval status can be approved or rejected',
      400,
      'INVALID_STATE'
    );
  }

  const updated = await prisma.purchaseRequest.update({
    where: { id: pr.id },
    data: {
      approvalStatus,
      approvedBy: actorId,
      approvedAt: new Date(),
      ...(approvalStatus === 'Rejected' && rejectionReason ? { rejectionReason } : {}),
    },
  });

  await logActivity({
    businessId,
    actorId,
    action: `purchase_request.${approvalStatus.toLowerCase()}`,
    entityType: 'PurchaseRequest',
    entityId: updated.id,
    summary: `${updated.requestNumber} marked ${approvalStatus}`,
  });

  return updated;
}

export async function markPurchaseOrdered(businessId, id, actorId) {
  assertValidUuid(id, 'Purchase Request ID');
  const pr = await prisma.purchaseRequest.findFirst({ where: { id, businessId } });
  if (!pr) {
    throw new AppError('Purchase request not found', 404, 'NOT_FOUND');
  }
  if (pr.approvalStatus !== 'Approved') {
    throw new AppError('Only Approved purchase requests can be marked Ordered', 400, 'INVALID_STATE');
  }

  const updated = await prisma.purchaseRequest.update({
    where: { id: pr.id },
    data: {
      approvalStatus: 'Ordered',
      orderedAt: new Date(),
    },
  });

  await logActivity({
    businessId,
    actorId,
    action: 'purchase_request.ordered',
    entityType: 'PurchaseRequest',
    entityId: updated.id,
    summary: `${updated.requestNumber} marked Ordered with supplier`,
  });

  return updated;
}

export async function cancelPurchaseRequest(businessId, id, actorId) {
  assertValidUuid(id, 'Purchase Request ID');
  const pr = await prisma.purchaseRequest.findFirst({ where: { id, businessId } });
  if (!pr) {
    throw new AppError('Purchase request not found', 404, 'NOT_FOUND');
  }
  if (!CANCELLABLE_STATUSES.includes(pr.approvalStatus)) {
    throw new AppError(
      `Cannot cancel purchase request in "${pr.approvalStatus}" status`,
      400,
      'INVALID_STATE'
    );
  }

  const updated = await prisma.purchaseRequest.update({
    where: { id: pr.id },
    data: { approvalStatus: 'Cancelled' },
  });

  await logActivity({
    businessId,
    actorId,
    action: 'purchase_request.cancelled',
    entityType: 'PurchaseRequest',
    entityId: updated.id,
    summary: `Cancelled ${updated.requestNumber}`,
  });

  return updated;
}

export async function receivePurchaseGoods(businessId, id, payload = {}, actor) {
  const actorId = actor?.id || actor;
  const actorName = actor?.name || '';

  assertValidUuid(id, 'Purchase Request ID');

  const {
    items: requestedReceiptItems = null,
    syncInventory = true,
    deliveryRef = '',
    idempotencyKey = '',
    notes = '',
  } = payload;

  return prisma.$transaction(async (tx) => {
    const pr = await tx.purchaseRequest.findFirst({ where: { id, businessId } });
    if (!pr) {
      throw new AppError('Purchase request not found', 404, 'NOT_FOUND');
    }
    if (!RECEIVABLE_STATUSES.includes(pr.approvalStatus)) {
      throw new AppError(
        `Cannot receive goods when purchase status is "${pr.approvalStatus}"`,
        400,
        'INVALID_STATE'
      );
    }

    const prItems = Array.isArray(pr.items) ? pr.items.map((it) => ({ ...it })) : [];
    const existingReceipts = Array.isArray(pr.goodsReceipts) ? [...pr.goodsReceipts] : [];

    if (
      idempotencyKey &&
      existingReceipts.some((r) => r.idempotencyKey && r.idempotencyKey === idempotencyKey)
    ) {
      throw new AppError('Duplicate goods receipt submission detected.', 409, 'DUPLICATE_RECEIPT');
    }

    const linesToProcess = [];

    if (Array.isArray(requestedReceiptItems) && requestedReceiptItems.length > 0) {
      for (const incoming of requestedReceiptItems) {
        const prItem = prItems.find(
          (it) => String(it.ingredientId) === String(incoming.ingredientId)
        );
        if (!prItem) {
          throw new AppError(
            `Ingredient ${incoming.ingredientId} does not belong to ${pr.requestNumber}`,
            400,
            'INVALID_ITEM'
          );
        }

        const qtyInPrUnit = incoming.unit
          ? convertQuantity(Number(incoming.receivedQuantity), incoming.unit, prItem.unit)
          : Number(incoming.receivedQuantity);

        if (qtyInPrUnit <= 0) continue;

        const remaining = Math.round((prItem.quantity - prItem.receivedQuantity) * 1000) / 1000;
        if (qtyInPrUnit > remaining + 0.001) {
          throw new AppError(
            `Cannot receive ${qtyInPrUnit} ${prItem.unit} for ${prItem.name}; only ${remaining} ${prItem.unit} remaining.`,
            400,
            'OVER_RECEIPT'
          );
        }

        linesToProcess.push({ prItem, qty: Math.round(qtyInPrUnit * 1000) / 1000 });
      }
    } else {
      for (const prItem of prItems) {
        const remaining = Math.round((prItem.quantity - prItem.receivedQuantity) * 1000) / 1000;
        if (remaining > 0) {
          linesToProcess.push({ prItem, qty: remaining });
        }
      }
    }

    if (linesToProcess.length === 0) {
      throw new AppError('No positive received quantities provided.', 400, 'EMPTY_RECEIPT');
    }

    const receiptNumber = `GRN-${pr.requestNumber}-${existingReceipts.length + 1}`;
    const receiptLogItems = [];

    for (const { prItem, qty } of linesToProcess) {
      if (syncInventory) {
        await adjustIngredientStock(
          businessId,
          String(prItem.ingredientId),
          {
            type: 'goods_received',
            quantity: qty,
            unit: prItem.unit,
            reason: `Goods Received (${receiptNumber})${deliveryRef ? ` • Ref: ${deliveryRef}` : ''}`,
            referenceType: 'PurchaseRequest',
            referenceId: pr.id,
            idempotencyKey: idempotencyKey
              ? `${idempotencyKey}:${prItem.ingredientId}`
              : `grn:${pr.id}:${receiptNumber}:${prItem.ingredientId}`,
          },
          actor,
          tx
        );
      }

      prItem.receivedQuantity = Math.round((prItem.receivedQuantity + qty) * 1000) / 1000;
      receiptLogItems.push({
        ingredientId: prItem.ingredientId,
        name: prItem.name,
        quantityReceived: qty,
        unit: prItem.unit,
      });
    }

    existingReceipts.push({
      receiptNumber,
      deliveryRef,
      idempotencyKey,
      receivedBy: actorId,
      receivedByName: actorName,
      receivedAt: new Date().toISOString(),
      notes,
      items: receiptLogItems,
    });

    const allReceived = prItems.every((it) => it.receivedQuantity >= it.quantity - 0.001);
    const nextStatus = allReceived ? 'Received' : 'Partially Received';

    const updated = await tx.purchaseRequest.update({
      where: { id: pr.id },
      data: {
        items: prItems,
        goodsReceipts: existingReceipts,
        approvalStatus: nextStatus,
        receivedBy: actorId,
        receivedAt: new Date(),
      },
    });

    await logActivity(
      {
        businessId,
        actorId,
        action: 'purchase_request.goods_received',
        entityType: 'PurchaseRequest',
        entityId: updated.id,
        summary: `Recorded ${receiptNumber} for ${updated.requestNumber} (${updated.approvalStatus})`,
      },
      tx
    );

    return updated;
  });
}
