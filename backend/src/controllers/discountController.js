import * as discountService from '../services/discountService.js';
import { asyncHandler, sendSuccess } from '../utils/apiResponse.js';

export const listRules = asyncHandler(async (req, res) => {
  const rules = await discountService.listBulkDiscountRules(req.businessId, req.query);
  return sendSuccess(res, rules);
});

export const createRule = asyncHandler(async (req, res) => {
  const created = await discountService.createBulkDiscountRule(
    req.businessId,
    req.body,
    req.user.id
  );
  return sendSuccess(res, created, { statusCode: 201, message: 'Bulk discount rule created' });
});

export const updateRule = asyncHandler(async (req, res) => {
  const updated = await discountService.updateBulkDiscountRule(
    req.businessId,
    req.params.id,
    req.body,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Bulk discount rule updated' });
});

export const setRuleStatus = asyncHandler(async (req, res) => {
  const updated = await discountService.setBulkDiscountRuleStatus(
    req.businessId,
    req.params.id,
    req.body.isActive,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Bulk discount rule status updated' });
});

export const deleteRule = asyncHandler(async (req, res) => {
  const result = await discountService.deleteBulkDiscountRule(
    req.businessId,
    req.params.id,
    req.user.id
  );
  return sendSuccess(res, result, { message: 'Bulk discount rule deleted' });
});

export const previewDiscount = asyncHandler(async (req, res) => {
  const result = await discountService.previewBulkDiscountForAdmin(req.businessId, req.body);
  return sendSuccess(res, result);
});

export const listPublicTiers = asyncHandler(async (req, res) => {
  const data = await discountService.listPublicBulkDiscountTiers(req.query);
  return sendSuccess(res, data);
});

export const overrideOrderDiscount = asyncHandler(async (req, res) => {
  const updated = await discountService.overrideOrderDiscount(
    req.businessId,
    req.params.id,
    req.body,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Order discount override recorded' });
});
