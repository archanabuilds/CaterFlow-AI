import { prisma } from '../config/db.js';
import { AppError } from '../utils/AppError.js';
import { assertValidUuid } from '../utils/crudFactory.js';
import { convertQuantity } from '../utils/units.js';
import { calculateOrderIngredients } from './ingredientCalculationService.js';
import { adjustIngredientStock } from './inventoryService.js';

export const RESERVATION_POLICY = {
  reservedOnOrderStatus: 'Confirmed',
  deductedOnOrderStatus: 'Preparing',
  releasedOnOrderStatus: 'Cancelled',
  description:
    'Stock is reserved when an order is Confirmed, released if Cancelled before preparation, and physically deducted when Preparing begins.',
};

async function getReservedMaps(businessId, excludeOrderId = null) {
  const activeReservations = await prisma.stockReservation.findMany({
    where: { businessId, status: 'active' },
  });
  const otherOrdersMap = new Map();
  const thisOrderMap = new Map();

  for (const resv of activeReservations) {
    const ingKey = String(resv.ingredientId);
    if (excludeOrderId && String(resv.orderId) === String(excludeOrderId)) {
      thisOrderMap.set(ingKey, (thisOrderMap.get(ingKey) || 0) + Number(resv.quantityReserved));
    } else {
      otherOrdersMap.set(ingKey, (otherOrdersMap.get(ingKey) || 0) + Number(resv.quantityReserved));
    }
  }
  return { otherOrdersMap, thisOrderMap };
}

export async function checkOrderInventoryRequirements(businessId, orderId) {
  assertValidUuid(orderId, 'Order ID');
  const order = await prisma.order.findFirst({ where: { id: orderId, businessId } });
  if (!order) {
    throw new AppError('Order not found', 404, 'NOT_FOUND');
  }

  const calc = await calculateOrderIngredients({ businessId, orderId });
  const [inventoryItems, { otherOrdersMap, thisOrderMap }] = await Promise.all([
    prisma.ingredient.findMany({ where: { businessId, isActive: true } }),
    getReservedMaps(businessId, orderId),
  ]);

  const invById = new Map(inventoryItems.map((i) => [String(i.id), i]));
  const invByName = new Map(inventoryItems.map((i) => [i.name.trim().toLowerCase(), i]));

  const sufficientItems = [];
  const insufficientItems = [];

  for (const reqItem of calc.ingredients) {
    const inv =
      (reqItem.ingredientId && invById.get(String(reqItem.ingredientId))) ||
      invByName.get(reqItem.name.trim().toLowerCase()) ||
      null;

    if (!inv) {
      insufficientItems.push({
        ingredientId: null,
        name: reqItem.name,
        requiredQuantity: reqItem.requiredQuantity,
        unit: reqItem.unit,
        currentStock: 0,
        reservedByOtherOrders: 0,
        reservedForThisOrder: 0,
        availableStock: 0,
        shortfall: reqItem.requiredQuantity,
        status: 'missing_from_inventory',
        preferredSupplierId: null,
        supplierName: '',
      });
      continue;
    }

    let requiredInInvUnit;
    try {
      requiredInInvUnit = convertQuantity(reqItem.requiredQuantity, reqItem.unit, inv.unit);
    } catch (err) {
      insufficientItems.push({
        ingredientId: inv.id,
        name: reqItem.name,
        requiredQuantity: reqItem.requiredQuantity,
        unit: reqItem.unit,
        currentStock: inv.currentStock,
        reservedByOtherOrders: 0,
        reservedForThisOrder: 0,
        availableStock: 0,
        shortfall: reqItem.requiredQuantity,
        status: 'incompatible_unit',
        error: err.message,
        preferredSupplierId: inv.preferredSupplierId,
        supplierName: inv.supplierName,
      });
      continue;
    }

    const reservedOthers = Math.round((otherOrdersMap.get(String(inv.id)) || 0) * 1000) / 1000;
    const reservedSelf = Math.round((thisOrderMap.get(String(inv.id)) || 0) * 1000) / 1000;
    const availableForOrder = Math.max(
      0,
      Math.round((Number(inv.currentStock) - reservedOthers) * 1000) / 1000
    );
    const shortfall = Math.max(
      0,
      Math.round((requiredInInvUnit - availableForOrder) * 1000) / 1000
    );

    const record = {
      ingredientId: inv.id,
      name: inv.name,
      requiredQuantity: requiredInInvUnit,
      unit: inv.unit,
      currentStock: inv.currentStock,
      reservedByOtherOrders: reservedOthers,
      reservedForThisOrder: reservedSelf,
      availableStock: availableForOrder,
      shortfall,
      preferredSupplierId: inv.preferredSupplierId,
      supplierName: inv.supplierName,
      unitCost: inv.unitCost,
    };

    if (shortfall > 0) {
      insufficientItems.push({ ...record, status: 'shortage' });
    } else {
      sufficientItems.push({ ...record, status: 'sufficient' });
    }
  }

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    orderStatus: order.orderStatus,
    guestCount: order.guestCount,
    reservationPolicy: RESERVATION_POLICY,
    hasShortages: insufficientItems.length > 0,
    sufficientItems,
    insufficientItems,
  };
}

export async function reserveStockForOrder(businessId, orderId, actorId = null) {
  const check = await checkOrderInventoryRequirements(businessId, orderId);
  const allItems = [...check.sufficientItems, ...check.insufficientItems];

  const reserved = await prisma.$transaction(async (tx) => {
    const docs = [];
    for (const item of allItems) {
      if (!item.ingredientId || item.availableStock <= 0) continue;
      const qtyToReserve = Math.min(item.requiredQuantity, item.availableStock);
      if (qtyToReserve <= 0) continue;

      const doc = await tx.stockReservation.upsert({
        where: {
          businessId_orderId_ingredientId: {
            businessId,
            orderId: check.orderId,
            ingredientId: item.ingredientId,
          },
        },
        update: {
          ingredientName: item.name,
          quantityReserved: Math.round(qtyToReserve * 1000) / 1000,
          unit: item.unit,
          status: 'active',
          reservedBy: actorId,
          releasedAt: null,
          consumedAt: null,
        },
        create: {
          businessId,
          orderId: check.orderId,
          ingredientId: item.ingredientId,
          ingredientName: item.name,
          quantityReserved: Math.round(qtyToReserve * 1000) / 1000,
          unit: item.unit,
          status: 'active',
          reservedBy: actorId,
        },
      });
      docs.push(doc);
    }
    return docs;
  });

  return {
    orderId: check.orderId,
    orderNumber: check.orderNumber,
    reservations: reserved,
    shortages: check.insufficientItems,
  };
}

export async function releaseReservationsForOrder(businessId, orderId) {
  await prisma.stockReservation.updateMany({
    where: { businessId, orderId, status: 'active' },
    data: { status: 'released', releasedAt: new Date() },
  });
}

export async function deductStockForOrderPreparation(businessId, orderId, actor) {
  const order = await prisma.order.findFirst({ where: { id: orderId, businessId } });
  if (!order) return { deducted: [] };

  const deducted = await prisma.$transaction(async (tx) => {
    const activeReservations = await tx.stockReservation.findMany({
      where: {
        businessId,
        orderId,
        status: 'active',
      },
    });

    const txRecords = [];
    for (const resv of activeReservations) {
      const ing = await tx.ingredient.findFirst({
        where: { id: resv.ingredientId, businessId },
      });
      if (!ing) continue;

      const deductQty = Math.min(Number(ing.currentStock), Number(resv.quantityReserved));
      if (deductQty > 0) {
        const result = await adjustIngredientStock(
          businessId,
          String(ing.id),
          {
            type: 'deduction',
            quantity: deductQty,
            unit: resv.unit,
            reason: `Kitchen preparation started — ${order.orderNumber}`,
            relatedOrderId: order.id,
            referenceType: 'Order',
            referenceId: order.id,
            idempotencyKey: `order-prep-deduct:${order.id}:${ing.id}`,
          },
          actor,
          tx
        );
        txRecords.push(result.transaction);
      }

      await tx.stockReservation.update({
        where: { id: resv.id },
        data: { status: 'consumed', consumedAt: new Date() },
      });
    }
    return txRecords;
  });

  return { deducted };
}
