import {
  checkOrderInventoryRequirements,
  reserveStockForOrder,
} from '../services/inventoryCheckService.js';
import * as inventoryService from '../services/inventoryService.js';
import { asyncHandler, sendSuccess } from '../utils/apiResponse.js';
import { extractIdempotencyKey } from '../utils/requestIdempotency.js';

export const list = asyncHandler(async (req, res) => {
  const items = await inventoryService.listIngredients(req.businessId, req.query);
  return sendSuccess(res, items);
});

export const listLowStock = asyncHandler(async (req, res) => {
  const items = await inventoryService.listLowStockAlerts(req.businessId);
  return sendSuccess(res, items);
});

export const create = asyncHandler(async (req, res) => {
  const idempotencyKey = extractIdempotencyKey(req, req.body?.idempotencyKey);
  const { result: created, replayed } = await inventoryService.createIngredientIdempotent(
    req.businessId,
    req.body,
    req.user.id,
    { idempotencyKey }
  );
  if (replayed) {
    res.setHeader('X-Idempotent-Replay', 'true');
  }
  return sendSuccess(res, created, {
    statusCode: replayed ? 200 : 201,
    message: replayed ? 'Ingredient already recorded (idempotent replay)' : 'Ingredient created',
  });
});

export const update = asyncHandler(async (req, res) => {
  const updated = await inventoryService.updateIngredient(
    req.businessId,
    req.params.id,
    req.body
  );
  return sendSuccess(res, updated, { message: 'Ingredient updated' });
});

export const adjustStock = asyncHandler(async (req, res) => {
  const result = await inventoryService.adjustIngredientStock(
    req.businessId,
    req.params.id,
    req.body,
    req.user
  );
  return sendSuccess(res, result, { message: 'Stock movement recorded' });
});

export const listTransactions = asyncHandler(async (req, res) => {
  const transactions = await inventoryService.listStockTransactions(req.businessId, req.query);
  return sendSuccess(res, transactions);
});

export const checkOrderRequirements = asyncHandler(async (req, res) => {
  const report = await checkOrderInventoryRequirements(req.businessId, req.params.orderId);
  return sendSuccess(res, report);
});

export const reserveOrderStock = asyncHandler(async (req, res) => {
  const result = await reserveStockForOrder(req.businessId, req.params.orderId, req.user.id);
  return sendSuccess(res, result, { message: 'Stock reservations updated for order' });
});
