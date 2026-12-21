import { prisma } from '../config/db.js';
import { isDemoMode } from '../config/env.js';
import { getDemoBusiness } from '../demo/demoRepository.js';
import { createGroqChatCompletion } from '../services/groqService.js';
import { AppError } from '../utils/AppError.js';
import { buildAgentSystemPrompt, summarizeToolExecution } from './agentInstructions.js';
import { executeAgentTool, getGroqToolDefinitionsForRole } from './agentTools.js';
import {
  createConversationForUser,
  getConversationForUser,
  saveConversationMessages,
} from './conversationService.js';

const MAX_TOOL_ROUNDS = 6;
const MAX_HISTORY_MESSAGES = 24;

export { getConversationForUser };

function safeParseArgsPreview(rawArguments) {
  if (rawArguments && typeof rawArguments === 'object') {
    return rawArguments;
  }
  try {
    return JSON.parse(String(rawArguments || '{}'));
  } catch {
    return { raw: String(rawArguments || '') };
  }
}

function buildExecutionSummary(timeline = []) {
  return {
    total: timeline.length,
    succeeded: timeline.filter((t) => t.status === 'completed').length,
    confirmationRequired: timeline.filter((t) => t.status === 'confirmation_required').length,
    failed: timeline.filter((t) => t.status === 'failed').length,
  };
}

function buildGroqMessagesFromHistory(systemPrompt, conversationMessages = []) {
  const recent = conversationMessages.slice(-MAX_HISTORY_MESSAGES);
  const formatted = [{ role: 'system', content: systemPrompt }];

  for (const msg of recent) {
    if (msg.role === 'user') {
      formatted.push({ role: 'user', content: msg.content || '' });
    } else if (msg.role === 'assistant') {
      const assistantEntry = {
        role: 'assistant',
        content: msg.content || null,
      };
      if (Array.isArray(msg.toolCalls) && msg.toolCalls.length > 0 && msg.toolCalls[0]?.function) {
        assistantEntry.tool_calls = msg.toolCalls;
      }
      formatted.push(assistantEntry);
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

export async function runAgentChat({
  businessId,
  user,
  message,
  conversationId = null,
  groqClient = null,
}) {
  if (!['owner', 'manager'].includes(user?.role)) {
    throw new AppError('You do not have permission to use the AI Agent', 403, 'FORBIDDEN');
  }

  const demoMode = isDemoMode();
  const conversation = conversationId
    ? await getConversationForUser(businessId, user.id, conversationId)
    : await createConversationForUser(businessId, user.id, message.trim().slice(0, 60));

  const business = demoMode
    ? getDemoBusiness(businessId)
    : await prisma.business.findUnique({
        where: { id: businessId },
        select: { name: true },
      });

  const systemPrompt = buildAgentSystemPrompt({
    businessName: business?.name,
    user,
    demoMode,
  });
  const tools = getGroqToolDefinitionsForRole(user.role);

  const historyMessages = Array.isArray(conversation.messages) ? [...conversation.messages] : [];
  historyMessages.push({
    role: 'user',
    content: message.trim(),
    timestamp: new Date().toISOString(),
  });

  const groqMessages = buildGroqMessagesFromHistory(systemPrompt, historyMessages);
  const executedToolTimeline = [];
  const pendingConfirmations = [];
  let finalReplyText = '';
  let usedModel = null;
  let lastUsage = null;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const completion = await createGroqChatCompletion({
      messages: groqMessages,
      tools,
      toolChoice: 'auto',
      client: groqClient,
    });

    usedModel = completion.model;
    lastUsage = completion.usage;

    const assistantMsg = completion.message;
    const requestedCalls = Array.isArray(assistantMsg.tool_calls) ? assistantMsg.tool_calls : [];

    if (requestedCalls.length === 0) {
      finalReplyText = (assistantMsg.content || '').trim();
      if (!finalReplyText) {
        throw new AppError('Groq AI returned an empty assistant reply.', 502, 'GROQ_INVALID_RESPONSE');
      }

      const executionSummary = buildExecutionSummary(executedToolTimeline);
      historyMessages.push({
        role: 'assistant',
        content: finalReplyText,
        toolCalls: [],
        metadata: {
          model: usedModel,
          toolTimeline: executedToolTimeline,
          executionSummary,
          pendingConfirmations,
        },
        timestamp: new Date().toISOString(),
      });
      break;
    }

    const assistantToolMessage = {
      role: 'assistant',
      content: assistantMsg.content || null,
      tool_calls: requestedCalls,
    };
    groqMessages.push(assistantToolMessage);

    historyMessages.push({
      role: 'assistant',
      content: assistantMsg.content || '',
      toolCalls: requestedCalls,
      timestamp: new Date().toISOString(),
    });

    for (let idx = 0; idx < requestedCalls.length; idx += 1) {
      const call = requestedCalls[idx];
      const toolCallId = call.id || `call_${round}_${idx}`;
      const toolName = call.function?.name || '';
      const rawArguments = call.function?.arguments ?? '{}';

      const execution = await executeAgentTool({
        toolName,
        rawArguments,
        context: { businessId, user, conversationId: conversation.id },
      });

      const detail = summarizeToolExecution(toolName, execution);
      executedToolTimeline.push({
        toolCallId,
        name: toolName,
        status: execution.status,
        idempotentReplay: Boolean(execution.idempotentReplay),
        durationMs: execution.durationMs || 0,
        detail,
        args: safeParseArgsPreview(rawArguments),
        result: execution.ok ? execution.data : null,
        error: execution.ok
          ? null
          : {
              code: execution.code,
              message: execution.message,
              ...(execution.details ? { details: execution.details } : {}),
            },
      });

      if (execution.status === 'confirmation_required' && execution.data?.preview) {
        pendingConfirmations.push({
          actionType: execution.data.actionType,
          message: execution.data.message,
          preview: execution.data.preview,
        });
      }

      const serializedToolResult = JSON.stringify(
        execution.ok
          ? {
              ok: true,
              status: execution.status,
              idempotentReplay: Boolean(execution.idempotentReplay),
              result: execution.data,
            }
          : {
              ok: false,
              status: 'failed',
              code: execution.code,
              message: execution.message,
              ...(execution.details ? { details: execution.details } : {}),
            }
      );

      groqMessages.push({
        role: 'tool',
        tool_call_id: toolCallId,
        content: serializedToolResult,
      });

      historyMessages.push({
        role: 'tool',
        content: serializedToolResult,
        toolCallId,
        toolName,
        timestamp: new Date().toISOString(),
      });
    }
  }

  const executionSummary = buildExecutionSummary(executedToolTimeline);

  if (!finalReplyText) {
    finalReplyText =
      'Completed backend tool checks. Please review the tool execution results or narrow your request so I can summarize cleanly.';
    historyMessages.push({
      role: 'assistant',
      content: finalReplyText,
      toolCalls: [],
      metadata: {
        model: usedModel,
        toolTimeline: executedToolTimeline,
        executionSummary,
        pendingConfirmations,
      },
      timestamp: new Date().toISOString(),
    });
  }

  const updatedConversation = await saveConversationMessages(conversation.id, historyMessages);

  return {
    conversationId: String(updatedConversation.id),
    title: updatedConversation.title,
    provider: 'groq',
    model: usedModel,
    isDemo: demoMode,
    reply: finalReplyText,
    tools: executedToolTimeline,
    executionSummary,
    pendingConfirmations,
    usage: lastUsage,
    messages: updatedConversation.messages,
  };
}
