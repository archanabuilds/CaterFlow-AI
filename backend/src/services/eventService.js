import { prisma } from '../config/db.js';
import { AppError } from '../utils/AppError.js';
import {
  assertValidUuid,
  createScopedRecord,
  updateScopedRecordById,
} from '../utils/crudFactory.js';
import { logActivity } from './activityService.js';

export async function listEventsWithDiagnostics(businessId) {
  const [events, staffMembers, allTasks] = await Promise.all([
    prisma.event.findMany({
      where: { businessId },
      include: {
        assignedLead: {
          select: { id: true, name: true, role: true, availability: true, workCategories: true, isActive: true },
        },
        order: {
          select: { id: true, orderNumber: true, customerName: true, quotation: true, orderStatus: true, selectedMenu: true },
        },
      },
      orderBy: [{ eventDate: 'asc' }, { startTime: 'asc' }],
    }),
    prisma.user.findMany({ where: { businessId } }),
    prisma.staffTask.findMany({
      where: { businessId, NOT: { eventId: null } },
    }),
  ]);

  const activeEvents = events.filter((e) => e.status !== 'cancelled');

  // 1. Overlapping event dates
  const eventsByDate = new Map();
  for (const evt of activeEvents) {
    const list = eventsByDate.get(evt.eventDate) || [];
    list.push(evt);
    eventsByDate.set(evt.eventDate, list);
  }
  const overlappingDates = Array.from(eventsByDate.entries())
    .filter(([, list]) => list.length > 1)
    .map(([date]) => date);

  // 2. Staff availability & double-booking warnings
  const staffMap = new Map(staffMembers.map((u) => [String(u.id), u]));
  const staffWarnings = [];
  const staffAssignedDates = new Map();

  for (const evt of activeEvents) {
    const assignedUsers = new Set();
    if (evt.assignedLeadId) assignedUsers.add(String(evt.assignedLeadId));
    for (const sid of evt.assignedStaffIds || []) {
      assignedUsers.add(String(sid));
    }

    for (const uid of assignedUsers) {
      const staff = staffMap.get(uid);
      if (!staff) continue;

      if (!staff.isActive) {
        staffWarnings.push({
          eventId: evt.id,
          eventTitle: evt.title,
          eventDate: evt.eventDate,
          staffId: staff.id,
          staffName: staff.name,
          type: 'inactive_staff',
          message: `${staff.name} is inactive but assigned to "${evt.title}".`,
        });
      } else if (staff.availability?.status && staff.availability.status !== 'available') {
        staffWarnings.push({
          eventId: evt.id,
          eventTitle: evt.title,
          eventDate: evt.eventDate,
          staffId: staff.id,
          staffName: staff.name,
          type: 'unavailable_status',
          message: `${staff.name} is marked "${staff.availability.status}" for "${evt.title}" (${evt.eventDate}).`,
        });
      } else if ((staff.availability?.unavailableDates || []).includes(evt.eventDate)) {
        staffWarnings.push({
          eventId: evt.id,
          eventTitle: evt.title,
          eventDate: evt.eventDate,
          staffId: staff.id,
          staffName: staff.name,
          type: 'unavailable_date',
          message: `${staff.name} has marked ${evt.eventDate} as unavailable.`,
        });
      }

      const key = `${uid}::${evt.eventDate}`;
      const list = staffAssignedDates.get(key) || [];
      list.push(evt.title);
      staffAssignedDates.set(key, list);
    }

    const kitchenPool = staffMembers.filter((u) => u.isActive && u.role === 'kitchen_staff');
    if (kitchenPool.length > 0) {
      const availableOnDate = kitchenPool.filter(
        (u) =>
          (u.availability?.status || 'available') === 'available' &&
          !(u.availability?.unavailableDates || []).includes(evt.eventDate)
      );
      if (availableOnDate.length === 0) {
        staffWarnings.push({
          eventId: evt.id,
          eventTitle: evt.title,
          eventDate: evt.eventDate,
          staffId: null,
          staffName: 'Kitchen Team',
          type: 'no_kitchen_staff_available',
          message: `No kitchen staff are available on ${evt.eventDate} for "${evt.title}".`,
        });
      }
    }
  }

  for (const [key, eventTitles] of staffAssignedDates.entries()) {
    if (eventTitles.length > 1) {
      const [uid, date] = key.split('::');
      const staff = staffMap.get(uid);
      staffWarnings.push({
        eventId: null,
        eventTitle: eventTitles.join(', '),
        eventDate: date,
        staffId: staff?.id || uid,
        staffName: staff?.name || 'Staff',
        type: 'double_booked',
        message: `${staff?.name || 'Staff'} is assigned to ${eventTitles.length} events on ${date}: ${eventTitles.join(', ')}.`,
      });
    }
  }

  const taskCountsByEvent = allTasks.reduce((acc, t) => {
    const k = String(t.eventId);
    acc[k] = acc[k] || { total: 0, completed: 0 };
    acc[k].total += 1;
    if (t.status === 'Completed') acc[k].completed += 1;
    return acc;
  }, {});

  return {
    events: events.map((e) => ({
      ...e,
      assignedStaff: (e.assignedStaffIds || [])
        .map((sid) => staffMap.get(String(sid)))
        .filter(Boolean)
        .map((s) => ({
          id: s.id,
          name: s.name,
          role: s.role,
          availability: s.availability,
          workCategories: s.workCategories,
          isActive: s.isActive,
        })),
      taskStats: taskCountsByEvent[String(e.id)] || { total: 0, completed: 0 },
    })),
    overlappingDates,
    staffWarnings,
  };
}

export async function getEventDetails(businessId, eventId) {
  assertValidUuid(eventId, 'Event ID');
  const event = await prisma.event.findFirst({
    where: { id: eventId, businessId },
    include: {
      assignedLead: {
        select: { id: true, name: true, role: true, availability: true, workCategories: true },
      },
      order: {
        select: { id: true, orderNumber: true, customerName: true, quotation: true, orderStatus: true, selectedMenu: true },
      },
    },
  });
  if (!event) {
    throw new AppError('Event not found', 404, 'NOT_FOUND');
  }

  const [tasks, diagnostics] = await Promise.all([
    prisma.staffTask.findMany({
      where: { businessId, eventId: event.id },
      orderBy: { dueDate: 'asc' },
    }),
    listEventsWithDiagnostics(businessId),
  ]);

  const warnings = diagnostics.staffWarnings.filter(
    (w) => String(w.eventId) === String(event.id) || w.eventDate === event.eventDate
  );

  return { event, tasks, warnings };
}

export async function createEvent(businessId, payload, actorId) {
  if (payload.prepDeadline) {
    payload = { ...payload, prepDeadline: new Date(payload.prepDeadline) };
  }
  const created = await createScopedRecord('event', businessId, payload);
  await logActivity({
    businessId,
    actorId,
    action: 'event.created',
    entityType: 'Event',
    entityId: created.id,
    summary: `Scheduled event "${created.title}" on ${created.eventDate}`,
  });
  return created;
}

export async function updateEvent(businessId, id, payload, actorId) {
  const nextPayload = { ...payload };
  if (nextPayload.prepDeadline) {
    nextPayload.prepDeadline = new Date(nextPayload.prepDeadline);
  }
  const updated = await updateScopedRecordById('event', businessId, id, nextPayload, 'Event');
  await logActivity({
    businessId,
    actorId,
    action: 'event.updated',
    entityType: 'Event',
    entityId: updated.id,
    summary: `Updated event "${updated.title}"`,
  });
  return updated;
}

export async function generateTasksFromTemplate(
  businessId,
  eventId,
  { templateId, autoAssign = true },
  actorId
) {
  assertValidUuid(eventId, 'Event ID');
  assertValidUuid(templateId, 'Prep Task Template ID');

  const [event, template, allStaff] = await Promise.all([
    prisma.event.findFirst({ where: { id: eventId, businessId } }),
    prisma.prepTaskTemplate.findFirst({ where: { id: templateId, businessId } }),
    autoAssign
      ? prisma.user.findMany({ where: { businessId, isActive: true } })
      : Promise.resolve([]),
  ]);

  if (!event) throw new AppError('Event not found', 404, 'NOT_FOUND');
  if (!template) throw new AppError('Preparation task template not found', 404, 'NOT_FOUND');

  const staffPool = allStaff.filter((u) => (u.availability?.status || 'available') === 'available');

  const eventDateTime = new Date(`${event.eventDate}T${event.startTime || '09:00'}:00`);
  const baseMs = Number.isNaN(eventDateTime.getTime()) ? Date.now() : eventDateTime.getTime();
  const steps = Array.isArray(template.steps) ? template.steps : [];

  return prisma.$transaction(async (tx) => {
    const createdTasks = [];
    for (const step of steps) {
      const dueDate = new Date(baseMs - Number(step.offsetHoursBeforeEvent || 0) * 3600 * 1000);

      let matchedStaff = null;
      if (autoAssign && staffPool.length > 0) {
        const availableStaff = staffPool.filter(
          (u) => !(u.availability?.unavailableDates || []).includes(event.eventDate)
        );
        if (step.requiredSkill) {
          const skillLower = step.requiredSkill.trim().toLowerCase();
          matchedStaff =
            availableStaff.find((u) =>
              (u.workCategories || []).some((cat) => cat.toLowerCase().includes(skillLower))
            ) || null;
        }
        if (!matchedStaff && event.assignedLeadId) {
          matchedStaff =
            availableStaff.find((u) => String(u.id) === String(event.assignedLeadId)) || null;
        }
      }

      const task = await tx.staffTask.create({
        data: {
          businessId,
          title: `${step.title} — ${event.title}`,
          description: step.description || '',
          category: step.category || 'Preparation',
          eventId: event.id,
          orderId: event.orderId || null,
          assignedTo: matchedStaff?.id || null,
          assignedToName: matchedStaff?.name || '',
          priority: step.defaultPriority || 'medium',
          dueDate,
          status: 'Pending',
          createdBy: actorId,
        },
      });
      createdTasks.push(task);
    }

    await logActivity(
      {
        businessId,
        actorId,
        action: 'event.tasks_generated',
        entityType: 'Event',
        entityId: event.id,
        summary: `Generated ${createdTasks.length} prep task(s) for "${event.title}" from "${template.name}"`,
      },
      tx
    );

    return createdTasks;
  });
}
