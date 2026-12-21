import { calculateOrderIngredients } from '../services/ingredientCalculationService.js';
import * as orderService from '../services/orderService.js';
import { asyncHandler, sendSuccess } from '../utils/apiResponse.js';
import { extractIdempotencyKey } from '../utils/requestIdempotency.js';

export const list = asyncHandler(async (req, res) => {
  const orders = await orderService.listOrders(req.businessId, req.query);
  return sendSuccess(res, orders);
});

export const getOne = asyncHandler(async (req, res) => {
  const order = await orderService.getOrder(req.businessId, req.params.id);
  return sendSuccess(res, order);
});

export const create = asyncHandler(async (req, res) => {
  const idempotencyKey = extractIdempotencyKey(req, req.body?.idempotencyKey);
  const { result: created, replayed } = await orderService.createOrderIdempotent(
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
    message: replayed ? 'Order already recorded (idempotent replay)' : 'Order created',
  });
});

export const update = asyncHandler(async (req, res) => {
  const updated = await orderService.updateOrder(
    req.businessId,
    req.params.id,
    req.body,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Order updated' });
});

export const updateStatus = asyncHandler(async (req, res) => {
  const updated = await orderService.updateOrderStatus(
    req.businessId,
    req.params.id,
    req.body.orderStatus,
    req.user.id,
    req.body.reason
  );
  return sendSuccess(res, updated, { message: 'Order status updated' });
});

export const cancel = asyncHandler(async (req, res) => {
  const cancelled = await orderService.updateOrderStatus(
    req.businessId,
    req.params.id,
    'Cancelled',
    req.user.id,
    req.body?.reason
  );
  return sendSuccess(res, cancelled, { message: 'Order cancelled' });
});

export const updatePayment = asyncHandler(async (req, res) => {
  const updated = await orderService.updateOrderPayment(
    req.businessId,
    req.params.id,
    req.body,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Payment details updated' });
});

export const calculateIngredients = asyncHandler(async (req, res) => {
  const calculation = await calculateOrderIngredients({
    businessId: req.businessId,
    orderId: req.params.id,
    guestCount: req.body?.guestCount,
    selectedMenu: req.body?.selectedMenu,
  });
  return sendSuccess(res, calculation);
});
