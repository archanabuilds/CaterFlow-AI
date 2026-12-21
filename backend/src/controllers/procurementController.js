import * as procurementService from '../services/procurementService.js';
import { asyncHandler, sendSuccess } from '../utils/apiResponse.js';
import { getScopedRecordById } from '../utils/crudFactory.js';

export const list = asyncHandler(async (req, res) => {
  const requests = await procurementService.listPurchaseRequests(req.businessId, req.query);
  return sendSuccess(res, requests);
});

export const history = asyncHandler(async (req, res) => {
  const records = await procurementService.listPurchaseHistory(req.businessId);
  return sendSuccess(res, records);
});

export const getOne = asyncHandler(async (req, res) => {
  const pr = await getScopedRecordById(
    'purchaseRequest',
    req.businessId,
    req.params.id,
    'Purchase Request'
  );
  return sendSuccess(res, pr);
});

export const create = asyncHandler(async (req, res) => {
  const created = await procurementService.createPurchaseRequest(
    req.businessId,
    req.body,
    req.user.id
  );
  return sendSuccess(res, created, { statusCode: 201, message: 'Purchase request created' });
});

export const submit = asyncHandler(async (req, res) => {
  const updated = await procurementService.submitPurchaseRequest(
    req.businessId,
    req.params.id,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Purchase request submitted for approval' });
});

export const decideApproval = asyncHandler(async (req, res) => {
  const updated = await procurementService.decidePurchaseRequest(
    req.businessId,
    req.params.id,
    req.body,
    req.user.id
  );
  return sendSuccess(res, updated, { message: `Purchase request ${req.body.approvalStatus}` });
});

export const markOrdered = asyncHandler(async (req, res) => {
  const updated = await procurementService.markPurchaseOrdered(
    req.businessId,
    req.params.id,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Purchase request marked Ordered' });
});

export const cancel = asyncHandler(async (req, res) => {
  const updated = await procurementService.cancelPurchaseRequest(
    req.businessId,
    req.params.id,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Purchase request cancelled' });
});

export const receiveGoods = asyncHandler(async (req, res) => {
  const updated = await procurementService.receivePurchaseGoods(
    req.businessId,
    req.params.id,
    req.body,
    req.user
  );
  return sendSuccess(res, updated, { message: `Goods receipt recorded (${updated.approvalStatus})` });
});
