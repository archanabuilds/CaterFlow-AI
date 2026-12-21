import crypto from 'node:crypto';

const IDEMPOTENCY_TTL_MS = 15 * 60 * 1000;
const executionCache = new Map();

const BLOCKED_PRIVILEGED_OR_RAW_TOOLS = new Set([
  'approve_purchase_request',
  'reject_purchase_request',
  'approve_request',
  'decide_approval',
  'decide_approval_request',
  'execute_sql',
  'raw_sql',
  'run_query',
  'prisma_query',
]);

export function resetToolExecutionCache() {
  executionCache.clear();
}

function stableNormalize(value) {
  if (Array.isArray(value)) {
    return value.map(stableNormalize);
  }
  if (value && typeof value === 'object') {
    return Object.keys(value)
      .sort()
      .reduce((acc, key) => {
        if (key !== 'idempotencyKey') {
          acc[key] = stableNormalize(value[key]);
        }
        return acc;
      }, {});
  }
  return value;
}

function buildDedupeKey({ businessId, conversationId, toolName, args }) {
  if (args?.idempotencyKey) {
    return `${businessId}:${toolName}:key:${String(args.idempotencyKey).trim()}`;
  }
  if (!conversationId) {
    return null;
  }
  const digest = crypto
    .createHash('sha256')
    .update(JSON.stringify(stableNormalize(args)))
    .digest('hex')
    .slice(0, 20);
  return `${businessId}:${toolName}:conv:${conversationId}:hash:${digest}`;
}

function pruneExpiredCache(now) {
  for (const [k, entry] of executionCache.entries()) {
    if (now - entry.createdAt > IDEMPOTENCY_TTL_MS) {
      executionCache.delete(k);
    }
  }
}

export function formatZodIssues(error) {
  return error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }));
}

function sanitizeErrorMessage(error, fallback) {
  const raw = String(error?.message || '').trim();
  if (!raw) return fallback;
  if (/prisma|postgres|sql|select\s|insert\s|update\s|delete\s|stack|econnrefused/i.test(raw) && !error?.code) {
    return fallback;
  }
  return raw.replace(/gsk_[a-zA-Z0-9_-]+/g, 'gsk_***');
}

export async function runSecureToolExecution({
  toolName,
  rawArguments,
  context,
  resolveTool,
}) {
  const startedAt = Date.now();
  const executionId = crypto.randomUUID();
  const { businessId, user, conversationId = null } = context || {};

  if (!businessId || !user) {
    return {
      ok: false,
      status: 'failed',
      executionId,
      toolName,
      code: 'UNAUTHORIZED',
      message: 'Authenticated business and user context is required.',
    };
  }

  if (!['owner', 'manager'].includes(user.role)) {
    return {
      ok: false,
      status: 'failed',
      executionId,
      toolName,
      code: 'FORBIDDEN',
      message: 'User role is not authorized to invoke operations agent tools.',
    };
  }

  if (BLOCKED_PRIVILEGED_OR_RAW_TOOLS.has(toolName)) {
    return {
      ok: false,
      status: 'failed',
      executionId,
      toolName,
      code: 'FORBIDDEN',
      message: `Tool "${toolName}" is blocked: the AI agent cannot approve its own requests or execute raw database queries.`,
    };
  }

  const tool = resolveTool(toolName);
  if (!tool) {
    return {
      ok: false,
      status: 'failed',
      executionId,
      toolName,
      code: 'UNKNOWN_TOOL',
      message: `Tool "${toolName}" is not supported.`,
    };
  }

  if (!tool.roles.includes(user.role)) {
    return {
      ok: false,
      status: 'failed',
      executionId,
      toolName: tool.name,
      code: 'FORBIDDEN',
      message: `Role "${user.role}" cannot execute tool "${tool.name}".`,
    };
  }

  let parsedArgs = rawArguments;
  if (typeof rawArguments === 'string') {
    const trimmed = rawArguments.trim();
    if (!trimmed) {
      parsedArgs = {};
    } else {
      try {
        parsedArgs = JSON.parse(trimmed);
      } catch {
        return {
          ok: false,
          status: 'failed',
          executionId,
          toolName: tool.name,
          code: 'INVALID_TOOL_ARGUMENTS',
          message: `Tool "${tool.name}" received malformed JSON arguments.`,
        };
      }
    }
  }

  const candidateArgs =
    parsedArgs && typeof parsedArgs === 'object' && !Array.isArray(parsedArgs) ? { ...parsedArgs } : {};

  // Reject any attempt by the model/prompt to override tenant businessId
  if (
    candidateArgs.businessId !== undefined &&
    candidateArgs.businessId !== null &&
    String(candidateArgs.businessId).trim() !== '' &&
    String(candidateArgs.businessId).trim() !== String(businessId)
  ) {
    return {
      ok: false,
      status: 'failed',
      executionId,
      toolName: tool.name,
      code: 'TENANT_ISOLATION_VIOLATION',
      message: 'Cross-business businessId override is strictly prohibited.',
    };
  }
  delete candidateArgs.businessId;

  const validated = tool.schema.safeParse(candidateArgs);
  if (!validated.success) {
    return {
      ok: false,
      status: 'failed',
      executionId,
      toolName: tool.name,
      code: 'INVALID_TOOL_ARGUMENTS',
      message: `Invalid arguments for tool "${tool.name}".`,
      details: formatZodIssues(validated.error),
    };
  }

  const now = Date.now();
  pruneExpiredCache(now);

  const isActualMutation = Boolean(
    tool.mutating && (validated.data.confirmed === undefined || validated.data.confirmed === true)
  );
  const dedupeKey = isActualMutation
    ? buildDedupeKey({
        businessId,
        conversationId,
        toolName: tool.name,
        args: validated.data,
      })
    : null;

  if (dedupeKey && executionCache.has(dedupeKey)) {
    const cached = executionCache.get(dedupeKey);
    return {
      ok: true,
      status: cached.status || 'completed',
      executionId,
      toolName: tool.name,
      idempotentReplay: true,
      durationMs: Date.now() - startedAt,
      data: cached.data,
    };
  }

  try {
    const result = await tool.execute({ businessId, user, conversationId }, validated.data);
    const status = result?.requiresConfirmation ? 'confirmation_required' : 'completed';

    if (dedupeKey && status === 'completed' && result && !result.missingRequiredFields) {
      executionCache.set(dedupeKey, {
        status,
        data: result,
        createdAt: Date.now(),
      });
    }

    return {
      ok: true,
      status,
      executionId,
      toolName: tool.name,
      idempotentReplay: false,
      durationMs: Date.now() - startedAt,
      data: result,
    };
  } catch (error) {
    return {
      ok: false,
      status: 'failed',
      executionId,
      toolName: tool.name,
      durationMs: Date.now() - startedAt,
      code: error?.code || 'TOOL_EXECUTION_ERROR',
      message: sanitizeErrorMessage(error, `Failed while executing ${tool.name}`),
      ...(error?.details ? { details: error.details } : {}),
    };
  }
}
