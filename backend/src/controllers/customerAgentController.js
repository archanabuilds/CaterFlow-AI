import * as customerAgentService from '../agent/customerAgentService.js';
import { asyncHandler, sendSuccess } from '../utils/apiResponse.js';

export const getPublicAgentStatus = asyncHandler(async (_req, res) => {
  const status = customerAgentService.getCustomerAgentStatus();
  return sendSuccess(res, status);
});

export const chatWithCustomerAgent = asyncHandler(async (req, res) => {
  const payload = req.validatedBody || req.body;
  const result = await customerAgentService.runCustomerAgentChat({
    businessId: payload.businessId || null,
    conversationId: payload.conversationId || null,
    sessionToken: payload.sessionToken || null,
    message: payload.message,
    context: payload.context || null,
  });
  return sendSuccess(res, result);
});

export const confirmPreparedCustomerOrder = asyncHandler(async (req, res) => {
  const payload = req.validatedBody || req.body;
  const result = await customerAgentService.confirmPreparedCustomerOrder({
    businessId: payload.businessId || null,
    conversationId: payload.conversationId,
    sessionToken: payload.sessionToken,
    idempotencyKey: payload.idempotencyKey || null,
  });
  return sendSuccess(res, result);
});

export const getCustomerConversationHistory = asyncHandler(async (req, res) => {
  const result = await customerAgentService.getCustomerConversationHistory({
    businessId: req.query.businessId ? String(req.query.businessId) : null,
    conversationId: req.params.id,
    sessionToken: req.query.sessionToken ? String(req.query.sessionToken) : '',
  });
  return sendSuccess(res, result);
});
