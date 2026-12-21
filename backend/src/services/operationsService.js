import { prisma } from '../config/db.js';
import { AppError } from '../utils/AppError.js';
import { assertValidUuid, createScopedRecord, listScopedRecords } from '../utils/crudFactory.js';
import { logActivity } from './activityService.js';
import { summarizeOrderFinancials } from '../utils/financialMetrics.js';

export async function createRecipeWithCost(businessId, payload) {
  const estimatedBatchCost = payload.ingredients.reduce(
    (sum, item) => sum + item.quantity * (item.unitCostSnapshot || 0),
    0
  );
  return createScopedRecord('recipe', businessId, {
    ...payload,
    estimatedBatchCost: Math.round(estimatedBatchCost * 100) / 100,
  });
}

export async function listEventsWithOverlaps(businessId) {
  const events = await listScopedRecords('event', businessId, {}, { orderBy: { eventDate: 'asc' } });
  const dateCounts = events.reduce((acc, evt) => {
    if (evt.status !== 'cancelled') {
      acc[evt.eventDate] = (acc[evt.eventDate] || 0) + 1;
    }
    return acc;
  }, {});
  const overlappingDates = Object.entries(dateCounts)
    .filter(([, count]) => count > 1)
    .map(([date]) => date);

  return { events, overlappingDates };
}

export async function listScopedTasksForUser(businessId, user) {
  const where = {};
  if (user.role === 'kitchen_staff') {
    where.assignedTo = user.id;
  }
  return listScopedRecords('staffTask', businessId, where, { orderBy: { dueDate: 'asc' } });
}

export async function updateTaskStatusForUser(businessId, taskId, status, user) {
  assertValidUuid(taskId, 'Staff Task ID');
  const task = await prisma.staffTask.findFirst({ where: { id: taskId, businessId } });
  if (!task) {
    throw new AppError('Staff Task not found', 404, 'NOT_FOUND');
  }

  if (user.role === 'kitchen_staff' && String(task.assignedTo) !== String(user.id)) {
    throw new AppError(
      'Kitchen staff can only update tasks assigned to them',
      403,
      'FORBIDDEN'
    );
  }

  const updated = await prisma.staffTask.update({
    where: { id: task.id },
    data: { status },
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

export async function getOperationsSummaryReport(businessId) {
  const [orders, ingredients, tasks, pendingPurchases] = await Promise.all([
    prisma.order.findMany({ where: { businessId } }),
    prisma.ingredient.findMany({ where: { businessId, isActive: true } }),
    prisma.staffTask.findMany({ where: { businessId } }),
    prisma.purchaseRequest.findMany({
      where: { businessId, approvalStatus: 'Pending Approval' },
    }),
  ]);

  const activeOrders = orders.filter((o) => o.orderStatus !== 'Cancelled');
  const orderFinancials = summarizeOrderFinancials(orders);
  const lowStockIngredients = ingredients.filter((i) => i.currentStock <= i.minimumStock);
  const pendingTasks = tasks.filter((t) => t.status !== 'Completed');

  return {
    totalOrders: orders.length,
    activeOrders: activeOrders.length,
    pendingOrders: orders.filter((o) => ['Enquiry', 'Quotation'].includes(o.orderStatus)).length,
    totalRevenue: orderFinancials.quotedAmount,
    quotedAmount: orderFinancials.quotedAmount,
    recordedRevenue: orderFinancials.recordedRevenue,
    outstandingPayments: orderFinancials.outstandingPayments,
    financials: orderFinancials,
    lowStockCount: lowStockIngredients.length,
    pendingTasksCount: pendingTasks.length,
    pendingApprovalsCount: pendingPurchases.length,
  };
}

export async function listBusinessActivity(businessId) {
  return listScopedRecords('activityLog', businessId, {}, { take: 50 });
}

export async function listConversations(businessId, userId) {
  return prisma.agentConversation.findMany({
    where: { businessId, userId },
    orderBy: { updatedAt: 'desc' },
    take: 20,
  });
}

export async function listApprovalRequests(businessId, status) {
  const where = status ? { status } : {};
  return listScopedRecords('approvalRequest', businessId, where);
}

export async function decideApprovalRequest(businessId, id, { decision, decisionNotes }, actorId) {
  assertValidUuid(id, 'Approval Request ID');
  const approval = await prisma.approvalRequest.findFirst({ where: { id, businessId } });
  if (!approval) {
    throw new AppError('Approval request not found', 404, 'NOT_FOUND');
  }
  if (approval.status !== 'pending') {
    throw new AppError('Approval request already processed', 400, 'INVALID_STATE');
  }

  const updated = await prisma.approvalRequest.update({
    where: { id: approval.id },
    data: {
      status: decision,
      reviewedBy: actorId,
      reviewedAt: new Date(),
      decisionNotes: decisionNotes || '',
    },
  });

  await logActivity({
    businessId,
    actorId,
    action: `approval.${decision}`,
    entityType: 'ApprovalRequest',
    entityId: updated.id,
    summary: `Approval request "${updated.title}" ${decision}`,
  });

  return updated;
}
