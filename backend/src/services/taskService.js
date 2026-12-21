import { prisma } from '../config/db.js';
import { AppError } from '../utils/AppError.js';
import {
  assertValidUuid,
  createScopedRecord,
  deleteScopedRecordById,
  listScopedRecords,
  updateScopedRecordById,
} from '../utils/crudFactory.js';
import { logActivity } from './activityService.js';

async function resolveAssignee(businessId, assignedTo, fallbackName = '') {
  if (!assignedTo) {
    return { assignedTo: null, assignedToName: fallbackName };
  }
  assertValidUuid(assignedTo, 'Staff ID');
  const staff = await prisma.user.findFirst({ where: { id: assignedTo, businessId } });
  if (!staff) {
    throw new AppError('Assigned staff member not found in this business', 404, 'NOT_FOUND');
  }
  return { assignedTo: staff.id, assignedToName: staff.name };
}

export async function listTasksForUser(businessId, user, query = {}) {
  const where = { businessId };
  if (user.role === 'kitchen_staff') {
    where.assignedTo = user.id;
  } else if (query.assignedTo && query.assignedTo !== 'all') {
    assertValidUuid(query.assignedTo, 'Staff ID');
    where.assignedTo = query.assignedTo;
  }

  if (query.status && query.status !== 'all') {
    where.status = query.status;
  }
  if (query.priority && query.priority !== 'all') {
    where.priority = query.priority;
  }
  if (query.eventId) {
    assertValidUuid(query.eventId, 'Event ID');
    where.eventId = query.eventId;
  }
  if (query.overdue === 'true') {
    where.status = { not: 'Completed' };
    where.dueDate = { lt: new Date() };
  }

  return prisma.staffTask.findMany({
    where,
    include: {
      event: { select: { id: true, title: true, eventDate: true, startTime: true, venue: true } },
      creator: { select: { id: true, name: true, role: true } },
    },
    orderBy: { dueDate: 'asc' },
  });
}

export async function listAssignedTasksForUser(businessId, user) {
  return prisma.staffTask.findMany({
    where: { businessId, assignedTo: user.id },
    include: {
      event: { select: { id: true, title: true, eventDate: true, startTime: true, venue: true } },
    },
    orderBy: { dueDate: 'asc' },
  });
}

export async function listOverdueTasksForUser(businessId, user) {
  return listTasksForUser(businessId, user, { overdue: 'true' });
}

export async function createTask(businessId, payload, actorId) {
  if (payload.eventId) {
    assertValidUuid(payload.eventId, 'Event ID');
    const evt = await prisma.event.findFirst({ where: { id: payload.eventId, businessId } });
    if (!evt) throw new AppError('Referenced event not found', 404, 'NOT_FOUND');
  }

  const assignee = await resolveAssignee(businessId, payload.assignedTo, payload.assignedToName);
  const dueDate = new Date(payload.dueDate || payload.deadline);

  const created = await prisma.staffTask.create({
    data: {
      businessId,
      title: payload.title,
      description: payload.description || '',
      category: payload.category || 'General Prep',
      eventId: payload.eventId || null,
      orderId: payload.orderId || null,
      assignedTo: assignee.assignedTo,
      assignedToName: assignee.assignedToName,
      priority: payload.priority || 'medium',
      dueDate,
      status: payload.status || 'Pending',
      blockedReason: payload.blockedReason || '',
      completedAt: payload.status === 'Completed' ? new Date() : null,
      createdBy: actorId,
    },
  });

  await logActivity({
    businessId,
    actorId,
    action: 'task.created',
    entityType: 'StaffTask',
    entityId: created.id,
    summary: `Created task "${created.title}"${
      created.assignedToName ? ` assigned to ${created.assignedToName}` : ''
    }`,
  });

  return created;
}

export async function updateTask(businessId, taskId, payload, actorId) {
  assertValidUuid(taskId, 'Staff Task ID');
  const task = await prisma.staffTask.findFirst({ where: { id: taskId, businessId } });
  if (!task) throw new AppError('Staff Task not found', 404, 'NOT_FOUND');

  const data = {};
  if (payload.title !== undefined) data.title = payload.title;
  if (payload.description !== undefined) data.description = payload.description;
  if (payload.category !== undefined) data.category = payload.category;
  if (payload.priority !== undefined) data.priority = payload.priority;
  if (payload.blockedReason !== undefined) data.blockedReason = payload.blockedReason;
  if (payload.dueDate !== undefined || payload.deadline !== undefined) {
    data.dueDate = new Date(payload.dueDate || payload.deadline);
  }
  if (payload.eventId !== undefined) {
    if (payload.eventId) {
      assertValidUuid(payload.eventId, 'Event ID');
      const evt = await prisma.event.findFirst({ where: { id: payload.eventId, businessId } });
      if (!evt) throw new AppError('Referenced event not found', 404, 'NOT_FOUND');
      data.eventId = evt.id;
    } else {
      data.eventId = null;
    }
  }
  if (payload.assignedTo !== undefined) {
    const assignee = await resolveAssignee(
      businessId,
      payload.assignedTo,
      payload.assignedToName || ''
    );
    data.assignedTo = assignee.assignedTo;
    data.assignedToName = assignee.assignedToName;
  }
  if (payload.status !== undefined) {
    data.status = payload.status;
    data.completedAt = payload.status === 'Completed' ? new Date() : null;
  }

  const updated = await prisma.staffTask.update({
    where: { id: task.id },
    data,
  });

  await logActivity({
    businessId,
    actorId,
    action: 'task.updated',
    entityType: 'StaffTask',
    entityId: updated.id,
    summary: `Updated task "${updated.title}"`,
  });

  return updated;
}

export async function assignTask(businessId, taskId, assignedTo, actorId) {
  assertValidUuid(taskId, 'Staff Task ID');
  const task = await prisma.staffTask.findFirst({ where: { id: taskId, businessId } });
  if (!task) throw new AppError('Staff Task not found', 404, 'NOT_FOUND');

  const assignee = await resolveAssignee(businessId, assignedTo);
  const updated = await prisma.staffTask.update({
    where: { id: task.id },
    data: {
      assignedTo: assignee.assignedTo,
      assignedToName: assignee.assignedToName,
    },
  });

  await logActivity({
    businessId,
    actorId,
    action: 'task.assigned',
    entityType: 'StaffTask',
    entityId: updated.id,
    summary: `Assigned "${updated.title}" to ${updated.assignedToName || 'Unassigned'}`,
  });

  return updated;
}

export async function updateTaskStatusForUser(
  businessId,
  taskId,
  { status, blockedReason = '' },
  user
) {
  assertValidUuid(taskId, 'Staff Task ID');
  const task = await prisma.staffTask.findFirst({ where: { id: taskId, businessId } });
  if (!task) {
    throw new AppError('Staff Task not found', 404, 'NOT_FOUND');
  }

  if (user.role === 'kitchen_staff' && String(task.assignedTo) !== String(user.id)) {
    throw new AppError('Kitchen staff can only update tasks assigned to them', 403, 'FORBIDDEN');
  }

  const data = {
    status,
    completedAt: status === 'Completed' ? new Date() : null,
    blockedReason: status === 'Blocked' ? blockedReason || task.blockedReason : '',
  };

  const updated = await prisma.staffTask.update({
    where: { id: task.id },
    data,
  });

  await logActivity({
    businessId,
    actorId: user.id,
    action: 'task.status_updated',
    entityType: 'StaffTask',
    entityId: updated.id,
    summary: `Task "${updated.title}" updated to ${status}`,
  });

  return updated;
}

// Configurable Prep Task Templates
export async function listPrepTemplates(businessId) {
  return listScopedRecords('prepTaskTemplate', businessId, {}, { orderBy: { name: 'asc' } });
}

export async function createPrepTemplate(businessId, payload, actorId) {
  const created = await createScopedRecord('prepTaskTemplate', businessId, {
    ...payload,
    createdBy: actorId,
  });
  await logActivity({
    businessId,
    actorId,
    action: 'prep_template.created',
    entityType: 'PrepTaskTemplate',
    entityId: created.id,
    summary: `Created prep task template "${created.name}" (${(created.steps || []).length} steps)`,
  });
  return created;
}

export async function updatePrepTemplate(businessId, id, payload) {
  return updateScopedRecordById('prepTaskTemplate', businessId, id, payload, 'PrepTaskTemplate');
}

export async function deletePrepTemplate(businessId, id) {
  return deleteScopedRecordById('prepTaskTemplate', businessId, id, 'PrepTaskTemplate');
}
