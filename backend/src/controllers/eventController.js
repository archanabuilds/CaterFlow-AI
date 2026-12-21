import * as eventService from '../services/eventService.js';
import { asyncHandler, sendSuccess } from '../utils/apiResponse.js';
import { deleteScopedRecordById } from '../utils/crudFactory.js';

export const listEvents = asyncHandler(async (req, res) => {
  const data = await eventService.listEventsWithDiagnostics(req.businessId);
  return sendSuccess(res, data);
});

export const getEvent = asyncHandler(async (req, res) => {
  const data = await eventService.getEventDetails(req.businessId, req.params.id);
  return sendSuccess(res, data);
});

export const createEvent = asyncHandler(async (req, res) => {
  const created = await eventService.createEvent(req.businessId, req.body, req.user.id);
  return sendSuccess(res, created, { statusCode: 201, message: 'Event created' });
});

export const updateEvent = asyncHandler(async (req, res) => {
  const updated = await eventService.updateEvent(
    req.businessId,
    req.params.id,
    req.body,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Event updated' });
});

export const removeEvent = asyncHandler(async (req, res) => {
  await deleteScopedRecordById('event', req.businessId, req.params.id, 'Event');
  return sendSuccess(res, { id: req.params.id }, { message: 'Event deleted' });
});

export const generateTasks = asyncHandler(async (req, res) => {
  const tasks = await eventService.generateTasksFromTemplate(
    req.businessId,
    req.params.id,
    req.body,
    req.user.id
  );
  return sendSuccess(res, tasks, {
    statusCode: 201,
    message: `Generated ${tasks.length} preparation task(s)`,
  });
});
