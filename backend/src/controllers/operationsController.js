import * as operationsService from '../services/operationsService.js';
import { asyncHandler, sendSuccess } from '../utils/apiResponse.js';

export const createRecipe = asyncHandler(async (req, res) => {
  const created = await operationsService.createRecipeWithCost(req.businessId, req.body);
  return sendSuccess(res, created, { statusCode: 201, message: 'Recipe created' });
});

export const listEvents = asyncHandler(async (req, res) => {
  const data = await operationsService.listEventsWithOverlaps(req.businessId);
  return sendSuccess(res, data);
});

export const listTasks = asyncHandler(async (req, res) => {
  const tasks = await operationsService.listScopedTasksForUser(req.businessId, req.user);
  return sendSuccess(res, tasks);
});

export const updateTaskStatus = asyncHandler(async (req, res) => {
  const updated = await operationsService.updateTaskStatusForUser(
    req.businessId,
    req.params.id,
    req.body.status,
    req.user
  );
  return sendSuccess(res, updated, { message: 'Task status updated' });
});

export const getSummaryReport = asyncHandler(async (req, res) => {
  const report = await operationsService.getOperationsSummaryReport(req.businessId);
  return sendSuccess(res, report);
});

export const getActivityLog = asyncHandler(async (req, res) => {
  const logs = await operationsService.listBusinessActivity(req.businessId);
  return sendSuccess(res, logs);
});

export const listAgentConversations = asyncHandler(async (req, res) => {
  const conversations = await operationsService.listConversations(req.businessId, req.user.id);
  return sendSuccess(res, conversations);
});

export const listApprovals = asyncHandler(async (req, res) => {
  const approvals = await operationsService.listApprovalRequests(req.businessId, req.query.status);
  return sendSuccess(res, approvals);
});

export const decideApproval = asyncHandler(async (req, res) => {
  const approval = await operationsService.decideApprovalRequest(
    req.businessId,
    req.params.id,
    req.body,
    req.user.id
  );
  return sendSuccess(res, approval, { message: 'Approval decision recorded' });
});
