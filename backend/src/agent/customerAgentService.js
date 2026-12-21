import crypto from 'node:crypto';
import { prisma } from '../config/db.js';
import { isDemoMode } from '../config/env.js';
import { getDemoState } from '../demo/demoRepository.js';
import { getPublicStorefrontInfo } from '../services/catalogueService.js';
import { createGroqChatCompletion, getGroqStatus } from '../services/groqService.js';
import { AppError } from '../utils/AppError.js';
import { isValidUuid } from '../utils/crudFactory.js';
import { buildCustomerSystemPrompt } from './customerAgentInstructions.js';
import {
  CUSTOMER_TOOL_DEFINITIONS,
  executeCustomerAgentTool,
} from './customerAgentTools.js';

const MAX_CUSTOMER_TOOL_ROUNDS = 6;
const MAX_CUSTOMER_HISTORY_MESSAGES = 20;

export function getCustomerAgentStatus() {
  const groq = getGroqStatus();
  return {
    provider: groq.provider,
    configured: groq.configured,
    model: groq.model,
    demoMode: isDemoMode(),
    restrictedCustomerMode: true,
    availableTools: CUSTOMER_TOOL_DEFINITIONS.map((t) => t.function.name),
  };
}

function generateSessionToken() {
  return `cs_${crypto.randomBytes(18).toString('base64url')}`;
}

function toSafeCustomerConversation(record) {
  const visibleMessages = (Array.isArray(record.messages) ? record.messages : [])
    .filter((m) => m.role === 'user' || (m.role === 'assistant' && m.content))
    .map((m) => ({
      id: m.id || crypto.randomUUID(),
      role: m.role,
      content: m.content || '',
      cards: m.cards || null,
      createdAt: m.createdAt || record.createdAt,
    }));

  return {
    id: record.id,
    businessId: record.businessId,
    title: record.title,
    submittedOrderNumber: record.submittedOrderNumber || null,
    draftOrderSummary: record.draftOrder?.summary || null,
    messages: visibleMessages,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

async function resolveConversationStorefront(requestedBusinessId) {
  const info = await getPublicStorefrontInfo({
    ...(requestedBusinessId ? { businessId: requestedBusinessId } : {}),
  });
  return info;
}

async function createCustomerConversation({ businessId, sessionToken, title }) {
  const cleanTitle = String(title || 'Catering Enquiry').trim().slice(0, 64) || 'Catering Enquiry';
  if (isDemoMode()) {
    const state = getDemoState();
    state.customerConversations = state.customerConversations || [];
    const now = new Date().toISOString();
    const record = {
      id: crypto.randomUUID(),
      businessId,
      sessionToken,
      title: cleanTitle,
      messages: [],
      draftOrder: null,
      submittedOrderNumber: null,
      createdAt: now,
      updatedAt: now,
    };
    state.customerConversations.push(record);
    return record;
  }

  return prisma.customerConversation.create({
    data: {
      businessId,
      sessionToken,
      title: cleanTitle,
      messages: [],
    },
  });
}

async function loadScopedCustomerConversation({ businessId, conversationId, sessionToken }) {
  if (!sessionToken) {
    throw new AppError('Session token is required to access this conversation.', 403, 'SESSION_TOKEN_REQUIRED');
  }

  let record = null;
  if (isDemoMode()) {
    const state = getDemoState();
    record = (state.customerConversations || []).find(
      (c) => c.id === conversationId && c.businessId === businessId
    );
  } else {
    if (!isValidUuid(conversationId)) {
      throw new AppError('Invalid conversation ID format.', 400, 'INVALID_ID');
    }
    record = await prisma.customerConversation.findFirst({
      where: { id: conversationId, businessId },
    });
  }

  if (!record) {
    throw new AppError('Customer conversation not found.', 404, 'NOT_FOUND');
  }
  if (record.sessionToken !== sessionToken) {
    throw new AppError(
      'You do not have permission to access another customer conversation.',
      403,
      'CUSTOMER_CONVERSATION_FORBIDDEN'
    );
  }
  return record;
}

async function persistCustomerConversation({ conversationId, messages, draftOrder, submittedOrderNumber }) {
  if (isDemoMode()) {
    const state = getDemoState();
    const target = (state.customerConversations || []).find((c) => c.id === conversationId);
    if (target) {
      target.messages = messages;
      target.draftOrder = draftOrder ?? null;
      target.submittedOrderNumber = submittedOrderNumber ?? target.submittedOrderNumber ?? null;
      target.updatedAt = new Date().toISOString();
    }
    return target;
  }

  return prisma.customerConversation.update({
    where: { id: conversationId },
    data: {
      messages,
      draftOrder: draftOrder ?? null,
      ...(submittedOrderNumber ? { submittedOrderNumber } : {}),
    },
  });
}

function buildGroqCustomerMessages(systemPrompt, storedMessages = []) {
  const recent = storedMessages.slice(-MAX_CUSTOMER_HISTORY_MESSAGES);
  const formatted = [{ role: 'system', content: systemPrompt }];

  for (const msg of recent) {
    if (msg.role === 'user') {
      formatted.push({ role: 'user', content: msg.content || '' });
    } else if (msg.role === 'assistant') {
      const entry = {
        role: 'assistant',
        content: msg.content || null,
      };
      if (Array.isArray(msg.toolCalls) && msg.toolCalls.length > 0 && msg.toolCalls[0]?.function) {
        entry.tool_calls = msg.toolCalls;
      }
      formatted.push(entry);
    } else if (msg.role === 'tool' && msg.toolCallId) {
      formatted.push({
        role: 'tool',
        tool_call_id: msg.toolCallId,
        content: msg.content || '{}',
      });
    }
  }

  return formatted;
}

function sanitizeCardState(cards) {
  const clean = {};
  if (Array.isArray(cards.recommendations) && cards.recommendations.length > 0) {
    clean.recommendations = cards.recommendations;
  }
  if (cards.quotePreview) {
    clean.quotePreview = cards.quotePreview;
  }
  if (cards.confirmationCard) {
    clean.confirmationCard = cards.confirmationCard;
  }
  if (cards.submissionResult) {
    clean.submissionResult = cards.submissionResult;
  }
  return Object.keys(clean).length > 0 ? clean : null;
}

export async function getCustomerConversationHistory({
  businessId = null,
  conversationId,
  sessionToken,
}) {
  const storefront = await resolveConversationStorefront(businessId);
  const conversation = await loadScopedCustomerConversation({
    businessId: storefront.business.id,
    conversationId,
    sessionToken,
  });
  return {
    isDemo: storefront.isDemo,
    business: storefront.business,
    conversation: toSafeCustomerConversation(conversation),
  };
}

export async function runCustomerAgentChat({
  businessId = null,
  conversationId = null,
  sessionToken = null,
  message,
  context = null,
  groqClient = null,
}) {
  const storefront = await resolveConversationStorefront(businessId);
  const resolvedBusiness = storefront.business;
  const effectiveSessionToken = sessionToken || generateSessionToken();

  let conversation;
  if (conversationId) {
    conversation = await loadScopedCustomerConversation({
      businessId: resolvedBusiness.id,
      conversationId,
      sessionToken: sessionToken || '',
    });
  } else {
    conversation = await createCustomerConversation({
      businessId: resolvedBusiness.id,
      sessionToken: effectiveSessionToken,
      title: message.slice(0, 60),
    });
  }

  const systemPrompt = buildCustomerSystemPrompt({
    business: resolvedBusiness,
    currency: resolvedBusiness.currency || 'INR',
    isDemo: storefront.isDemo,
    pageContext: context,
  });

  const history = Array.isArray(conversation.messages) ? [...conversation.messages] : [];
  let activeDraftOrder = conversation.draftOrder || null;
  let submittedOrderNumber = conversation.submittedOrderNumber || null;

  history.push({
    id: crypto.randomUUID(),
    role: 'user',
    content: message.trim(),
    createdAt: new Date().toISOString(),
  });

  let finalReply = '';
  let activeModel = getGroqStatus().model;
  const collectedCards = {
    recommendations: null,
    quotePreview: null,
    confirmationCard: null,
    submissionResult: null,
  };

  for (let round = 0; round < MAX_CUSTOMER_TOOL_ROUNDS; round += 1) {
    const completion = await createGroqChatCompletion({
      messages: buildGroqCustomerMessages(systemPrompt, history),
      tools: CUSTOMER_TOOL_DEFINITIONS,
      toolChoice: 'auto',
      temperature: 0.25,
      maxTokens: 1400,
      client: groqClient,
    });

    activeModel = completion.model || activeModel;
    const assistantMsg = completion.message;
    const toolCalls = Array.isArray(assistantMsg.tool_calls) ? assistantMsg.tool_calls : [];

    if (toolCalls.length === 0) {
      finalReply = String(assistantMsg.content || '').trim();
      history.push({
        id: crypto.randomUUID(),
        role: 'assistant',
        content: finalReply,
        cards: sanitizeCardState(collectedCards),
        createdAt: new Date().toISOString(),
      });
      break;
    }

    history.push({
      id: crypto.randomUUID(),
      role: 'assistant',
      content: assistantMsg.content || '',
      toolCalls,
      createdAt: new Date().toISOString(),
    });

    for (const tc of toolCalls) {
      const toolName = tc?.function?.name || '';
      const rawArgs = tc?.function?.arguments || '{}';
      let toolOutput;

      try {
        const outcome = await executeCustomerAgentTool({
          toolName,
          rawArguments: rawArgs,
          context: {
            businessId: resolvedBusiness.id,
            conversationId: conversation.id,
            draftOrder: activeDraftOrder,
          },
        });
        if (outcome.draftOrder) {
          activeDraftOrder = outcome.draftOrder;
        }
        if (outcome.submittedOrderNumber) {
          submittedOrderNumber = outcome.submittedOrderNumber;
        }
        if (outcome.uiEffects?.recommendations) {
          collectedCards.recommendations = outcome.uiEffects.recommendations;
        }
        if (outcome.uiEffects?.quotePreview) {
          collectedCards.quotePreview = outcome.uiEffects.quotePreview;
        }
        if (outcome.uiEffects?.confirmationCard) {
          collectedCards.confirmationCard = outcome.uiEffects.confirmationCard;
        }
        if (outcome.uiEffects?.submissionResult) {
          collectedCards.submissionResult = outcome.uiEffects.submissionResult;
        }
        toolOutput = { ok: true, data: outcome.result };
      } catch (toolError) {
        toolOutput = {
          ok: false,
          code: toolError?.code || 'TOOL_ERROR',
          error: toolError?.message || 'Unable to complete that request.',
        };
      }

      history.push({
        id: crypto.randomUUID(),
        role: 'tool',
        toolCallId: tc.id || crypto.randomUUID(),
        toolName,
        content: JSON.stringify(toolOutput),
        createdAt: new Date().toISOString(),
      });
    }
  }

  if (!finalReply) {
    finalReply =
      'I checked our live catering catalogue and pricing for your request. Please review the details below or let me know if you would like to adjust any dishes or confirm your enquiry.';
    history.push({
      id: crypto.randomUUID(),
      role: 'assistant',
      content: finalReply,
      cards: sanitizeCardState(collectedCards),
      createdAt: new Date().toISOString(),
    });
  }

  const updated = await persistCustomerConversation({
    conversationId: conversation.id,
    messages: history,
    draftOrder: activeDraftOrder,
    submittedOrderNumber,
  });

  return {
    isDemo: storefront.isDemo,
    provider: 'groq',
    model: activeModel,
    conversationId: conversation.id,
    sessionToken: conversation.sessionToken,
    reply: finalReply,
    cards: sanitizeCardState(collectedCards),
    draftReadyForConfirmation: Boolean(activeDraftOrder && !submittedOrderNumber),
    submittedOrderNumber,
    conversation: toSafeCustomerConversation(updated || conversation),
  };
}

export async function confirmPreparedCustomerOrder({
  businessId = null,
  conversationId,
  sessionToken,
  idempotencyKey = null,
}) {
  const storefront = await resolveConversationStorefront(businessId);
  const resolvedBusiness = storefront.business;

  const conversation = await loadScopedCustomerConversation({
    businessId: resolvedBusiness.id,
    conversationId,
    sessionToken,
  });

  if (!conversation.draftOrder?.payload) {
    throw new AppError(
      'No prepared catering order draft was found in this conversation. Ask the assistant to prepare your order summary first.',
      400,
      'ORDER_NOT_PREPARED'
    );
  }

  const outcome = await executeCustomerAgentTool({
    toolName: 'submit_customer_order',
    rawArguments: {
      confirmed: true,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    },
    context: {
      businessId: resolvedBusiness.id,
      conversationId: conversation.id,
      draftOrder: conversation.draftOrder,
    },
  });

  const receipt = outcome.result;
  const confirmMessageText = receipt.deduplicated
    ? `Your catering enquiry **${receipt.orderNumber}** was already submitted for review.`
    : `Your catering enquiry **${receipt.orderNumber}** has been submitted! Current status: **${receipt.orderStatus}** (awaiting coordinator review).`;

  const history = Array.isArray(conversation.messages) ? [...conversation.messages] : [];
  history.push({
    id: crypto.randomUUID(),
    role: 'assistant',
    content: confirmMessageText,
    cards: {
      submissionResult: outcome.uiEffects.submissionResult,
    },
    createdAt: new Date().toISOString(),
  });

  const updated = await persistCustomerConversation({
    conversationId: conversation.id,
    messages: history,
    draftOrder: conversation.draftOrder,
    submittedOrderNumber: receipt.orderNumber,
  });

  return {
    isDemo: storefront.isDemo,
    conversationId: conversation.id,
    reply: confirmMessageText,
    submissionResult: outcome.uiEffects.submissionResult,
    conversation: toSafeCustomerConversation(updated || conversation),
  };
}
