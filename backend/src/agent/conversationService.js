import { prisma } from '../config/db.js';
import { isDemoMode } from '../config/env.js';
import {
  createDemoApprovalRequest,
  createDemoConversation,
  decideDemoApprovalRequest,
  getDemoConversation,
  listDemoCollection,
  listDemoConversations,
  saveDemoConversationMessages,
} from '../demo/demoRepository.js';
import { logActivity } from '../services/activityService.js';
import { adjustIngredientStock } from '../services/inventoryService.js';
import { updateOrderStatus } from '../services/orderService.js';
import { decidePurchaseRequest, submitPurchaseRequest } from '../services/procurementService.js';
import { AppError } from '../utils/AppError.js';
import { assertValidUuid } from '../utils/crudFactory.js';

export async function listConversationsForUser(businessId, userId) {
  if (isDemoMode()) {
    return listDemoConversations(businessId, userId);
  }
  return prisma.agentConversation.findMany({
    where: { businessId, userId },
    orderBy: { updatedAt: 'desc' },
    take: 25,
  });
}

export async function getConversationForUser(businessId, userId, conversationId) {
  if (isDemoMode()) {
    return getDemoConversation(businessId, userId, conversationId);
  }
  assertValidUuid(conversationId, 'Conversation ID');
  const conversation = await prisma.agentConversation.findFirst({
    where: { id: conversationId, businessId, userId },
  });
  if (!conversation) {
    throw new AppError('Agent conversation not found', 404, 'NOT_FOUND');
  }
  return conversation;
}

export async function createConversationForUser(businessId, userId, title = 'Operations Session') {
  const cleanTitle = String(title || 'Operations Session').trim().slice(0, 80) || 'Operations Session';
  if (isDemoMode()) {
    return createDemoConversation(businessId, userId, `${cleanTitle} (DEMO)`);
  }
  return prisma.agentConversation.create({
    data: {
      businessId,
      userId,
      title: cleanTitle,
      messages: [],
    },
  });
}

export async function saveConversationMessages(conversationId, messages) {
  if (isDemoMode()) {
    return saveDemoConversationMessages(conversationId, messages);
  }
  return prisma.agentConversation.update({
    where: { id: conversationId },
    data: { messages },
  });
}

export async function listApprovalRequestsForBusiness(businessId, status) {
  if (isDemoMode()) {
    let items = listDemoCollection('approvalRequests', businessId);
    if (status && status !== 'all') {
      items = items.filter((a) => a.status === status);
    }
    const users = listDemoCollection('users', businessId);
    const userMap = new Map(users.map((u) => [u.id, { id: u.id, name: u.name, role: u.role }]));
    return items.map((item) => ({
      ...item,
      requester: userMap.get(item.requestedBy) || null,
      reviewer: item.reviewedBy ? userMap.get(item.reviewedBy) || null : null,
      isDemo: true,
    }));
  }

  return prisma.approvalRequest.findMany({
    where: {
      businessId,
      ...(status && status !== 'all' ? { status } : {}),
    },
    include: {
      requester: { select: { id: true, name: true, role: true } },
      reviewer: { select: { id: true, name: true, role: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
}

export async function createApprovalRequestRecord({
  businessId,
  conversationId = null,
  requestedBy,
  actionType,
  title,
  description = '',
  payload = {},
}) {
  if (isDemoMode()) {
    return createDemoApprovalRequest({
      businessId,
      conversationId,
      requestedBy,
      actionType,
      title,
      description,
      payload,
    });
  }

  return prisma.approvalRequest.create({
    data: {
      businessId,
      conversationId,
      requestedBy,
      actionType,
      title,
      description,
      payload,
      status: 'pending',
    },
    include: {
      requester: { select: { id: true, name: true, role: true } },
    },
  });
}

export async function decideApprovalRequestForBusiness(
  businessId,
  id,
  { decision, decisionNotes = '' },
  actorUser
) {
  if (!actorUser || actorUser.role !== 'owner') {
    throw new AppError(
      'Only an authorized human Business Owner may approve or reject requests.',
      403,
      'FORBIDDEN'
    );
  }

  if (isDemoMode()) {
    return decideDemoApprovalRequest(businessId, id, { decision, decisionNotes }, actorUser.id);
  }

  assertValidUuid(id, 'Approval Request ID');
  const approval = await prisma.approvalRequest.findFirst({ where: { id, businessId } });
  if (!approval) {
    throw new AppError('Approval request not found', 404, 'NOT_FOUND');
  }
  if (approval.status !== 'pending') {
    throw new AppError('Approval request already processed', 400, 'INVALID_STATE');
  }

  // Apply linked domain action when Owner approves (or reject linked PR when rejected)
  const payload = approval.payload || {};
  let linkedEffect = null;

  if (payload.purchaseRequestId) {
    const pr = await prisma.purchaseRequest.findFirst({
      where: { id: payload.purchaseRequestId, businessId },
    });
    if (pr && ['Draft', 'Pending Approval'].includes(pr.approvalStatus)) {
      if (pr.approvalStatus === 'Draft') {
        await submitPurchaseRequest(businessId, pr.id, actorUser.id);
      }
      linkedEffect = await decidePurchaseRequest(
        businessId,
        pr.id,
        {
          approvalStatus: decision === 'approved' ? 'Approved' : 'Rejected',
          rejectionReason: decision === 'rejected' ? decisionNotes || 'Rejected via AI Approval Card' : '',
        },
        actorUser.id
      );
    }
  } else if (decision === 'approved' && payload.orderId && payload.targetOrderStatus) {
    linkedEffect = await updateOrderStatus(
      businessId,
      payload.orderId,
      payload.targetOrderStatus,
      actorUser.id,
      decisionNotes || `Confirmed by owner via Approval Request ${approval.id}`
    );
  } else if (decision === 'approved' && payload.ingredientId && payload.stockAdjustment) {
    linkedEffect = await adjustIngredientStock(
      businessId,
      payload.ingredientId,
      {
        ...payload.stockAdjustment,
        reason: `${payload.stockAdjustment.reason} (Approved by ${actorUser.name})`,
      },
      actorUser.id
    );
  }

  const updated = await prisma.approvalRequest.update({
    where: { id: approval.id },
    data: {
      status: decision,
      reviewedBy: actorUser.id,
      reviewedAt: new Date(),
      decisionNotes: decisionNotes || '',
    },
    include: {
      requester: { select: { id: true, name: true, role: true } },
      reviewer: { select: { id: true, name: true, role: true } },
    },
  });

  await logActivity({
    businessId,
    actorId: actorUser.id,
    action: `approval.${decision}`,
    entityType: 'ApprovalRequest',
    entityId: updated.id,
    summary: `Approval request "${updated.title}" ${decision} by ${actorUser.name}`,
    metadata: {
      actionType: updated.actionType,
      linkedEntityApplied: Boolean(linkedEffect),
    },
  });

  return {
    ...updated,
    linkedEffect,
  };
}
