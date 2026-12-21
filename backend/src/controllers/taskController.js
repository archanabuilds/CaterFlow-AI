import * as taskService from '../services/taskService.js';
import { asyncHandler, sendSuccess } from '../utils/apiResponse.js';
import { deleteScopedRecordById } from '../utils/crudFactory.js';

export const listTasks = asyncHandler(async (req, res) => {
  const tasks = await taskService.listTasksForUser(req.businessId, req.user, req.query);
  return sendSuccess(res, tasks);
});

export const listAssigned = asyncHandler(async (req, res) => {
  const tasks = await taskService.listAssignedTasksForUser(req.businessId, req.user);
  return sendSuccess(res, tasks);
});

export const listOverdue = asyncHandler(async (req, res) => {
  const tasks = await taskService.listOverdueTasksForUser(req.businessId, req.user);
  return sendSuccess(res, tasks);
});

export const createTask = asyncHandler(async (req, res) => {
  const created = await taskService.createTask(req.businessId, req.body, req.user.id);
  return sendSuccess(res, created, { statusCode: 201, message: 'Task created' });
});

export const updateTask = asyncHandler(async (req, res) => {
  const updated = await taskService.updateTask(
    req.businessId,
    req.params.id,
    req.body,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Task updated' });
});

export const assignTask = asyncHandler(async (req, res) => {
  const updated = await taskService.assignTask(
    req.businessId,
    req.params.id,
    req.body.assignedTo,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Task assigned' });
});

export const updateTaskStatus = asyncHandler(async (req, res) => {
  const updated = await taskService.updateTaskStatusForUser(
    req.businessId,
    req.params.id,
    req.body,
    req.user
  );
  return sendSuccess(res, updated, { message: `Task marked ${updated.status}` });
});

export const completeTask = asyncHandler(async (req, res) => {
  const updated = await taskService.updateTaskStatusForUser(
    req.businessId,
    req.params.id,
    { status: 'Completed' },
    req.user
  );
  return sendSuccess(res, updated, { message: 'Task completed' });
});

export const removeTask = asyncHandler(async (req, res) => {
  await deleteScopedRecordById('staffTask', req.businessId, req.params.id, 'Staff Task');
  return sendSuccess(res, { id: req.params.id }, { message: 'Task deleted' });
});

// Prep Templates
export const listTemplates = asyncHandler(async (req, res) => {
  const templates = await taskService.listPrepTemplates(req.businessId);
  return sendSuccess(res, templates);
});

export const createTemplate = asyncHandler(async (req, res) => {
  const created = await taskService.createPrepTemplate(req.businessId, req.body, req.user.id);
  return sendSuccess(res, created, { statusCode: 201, message: 'Prep template created' });
});

export const updateTemplate = asyncHandler(async (req, res) => {
  const updated = await taskService.updatePrepTemplate(req.businessId, req.params.id, req.body);
  return sendSuccess(res, updated, { message: 'Prep template updated' });
});

export const deleteTemplate = asyncHandler(async (req, res) => {
  await taskService.deletePrepTemplate(req.businessId, req.params.id);
  return sendSuccess(res, { id: req.params.id }, { message: 'Prep template deleted' });
});
