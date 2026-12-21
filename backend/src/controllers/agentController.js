import { runAgentChat } from '../agent/agentService.js';
import { getRegisteredToolNames } from '../agent/agentTools.js';
import {
  decideApprovalRequestForBusiness,
  getConversationForUser,
  listApprovalRequestsForBusiness,
  listConversationsForUser,
} from '../agent/conversationService.js';
import { isDemoMode } from '../config/env.js';
import { getGroqStatus } from '../services/groqService.js';
import { asyncHandler, sendSuccess } from '../utils/apiResponse.js';

export const getAgentStatus = asyncHandler(async (_req, res) => {
  return sendSuccess(res, {
    ...getGroqStatus(),
    demoMode: isDemoMode(),
    tools: getRegisteredToolNames(),
  });
});

export const listConversations = asyncHandler(async (req, res) => {
  const conversations = await listConversationsForUser(req.businessId, req.user.id);
  return sendSuccess(res, conversations);
});

export const getConversation = asyncHandler(async (req, res) => {
  const conversation = await getConversationForUser(req.businessId, req.user.id, req.params.id);
  return sendSuccess(res, conversation);
});

export const chatWithAgent = asyncHandler(async (req, res) => {
  const result = await runAgentChat({
    businessId: req.businessId,
    user: req.user,
    message: req.body.message,
    conversationId: req.body.conversationId || null,
  });
  return sendSuccess(res, result, { statusCode: 200 });
});

export const listApprovals = asyncHandler(async (req, res) => {
  const approvals = await listApprovalRequestsForBusiness(req.businessId, req.query.status);
  return sendSuccess(res, approvals);
});

export const decideApproval = asyncHandler(async (req, res) => {
  const approval = await decideApprovalRequestForBusiness(
    req.businessId,
    req.params.id,
    req.body,
    req.user
  );
  return sendSuccess(res, approval, {
    message: isDemoMode()
      ? `[DEMO] Approval decision recorded (${req.body.decision})`
      : `Approval decision recorded (${req.body.decision})`,
  });
});
