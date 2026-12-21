import * as customerOrderService from '../services/customerOrderService.js';
import { asyncHandler, sendSuccess } from '../utils/apiResponse.js';

export const submitPublicOrder = asyncHandler(async (req, res) => {
  const result = await customerOrderService.submitCustomerPortalOrder(req.body);
  return sendSuccess(res, result, {
    statusCode: result.deduplicated ? 200 : 201,
    message: result.deduplicated
      ? 'Existing order enquiry retrieved safely (duplicate prevented)'
      : 'Order enquiry submitted successfully',
  });
});

export const trackPublicOrder = asyncHandler(async (req, res) => {
  const data = await customerOrderService.trackCustomerOrder(req.query);
  return sendSuccess(res, data);
});

export const enquiryAdminAction = asyncHandler(async (req, res) => {
  const updated = await customerOrderService.processAdminEnquiryAction(
    req.businessId,
    req.params.id,
    req.body,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Enquiry action recorded' });
});
