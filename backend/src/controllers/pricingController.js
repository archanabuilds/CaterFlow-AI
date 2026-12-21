import * as pricingService from '../services/pricingService.js';
import { asyncHandler, sendSuccess } from '../utils/apiResponse.js';

export const getPackageCustomization = asyncHandler(async (req, res) => {
  const data = await pricingService.getPackageCustomizationOptions(req.params.id, req.query);
  return sendSuccess(res, data);
});

export const calculateCustomPricing = asyncHandler(async (req, res) => {
  const data = await pricingService.calculateCustomerPackageQuote(req.body);
  return sendSuccess(res, data);
});

export const validateCustomSelection = asyncHandler(async (req, res) => {
  const data = await pricingService.validateCustomerPackageSelection(req.body);
  return sendSuccess(res, data);
});

export const createPublicQuotation = asyncHandler(async (req, res) => {
  const created = await pricingService.createPublicQuotation(req.body);
  return sendSuccess(res, created, {
    statusCode: 201,
    message: 'Customized menu validated and quotation saved',
  });
});

export const getPublicQuotation = asyncHandler(async (req, res) => {
  const data = await pricingService.getPublicQuotationReceipt(req.params.id, req.query);
  return sendSuccess(res, data);
});
