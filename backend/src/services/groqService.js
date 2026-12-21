import Groq from 'groq-sdk';
import { assertGroqApiKey, getGroqApiKey, getGroqModel } from '../config/env.js';
import { AppError } from '../utils/AppError.js';

let customClientFactory = null;

export function setGroqClientFactory(factory) {
  customClientFactory = typeof factory === 'function' ? factory : null;
}

export function resetGroqClientFactory() {
  customClientFactory = null;
}

export function getGroqStatus() {
  return {
    provider: 'groq',
    configured: Boolean(getGroqApiKey()),
    model: getGroqModel(),
  };
}

function createGroqClient({ timeoutMs = 30000 } = {}) {
  let apiKey;
  try {
    apiKey = assertGroqApiKey();
  } catch {
    throw new AppError(
      'GROQ_API_KEY is not configured. Add GROQ_API_KEY to backend/.env to use CaterFlow AI.',
      503,
      'GROQ_API_KEY_MISSING'
    );
  }

  if (customClientFactory) {
    return customClientFactory({ apiKey, timeoutMs });
  }

  return new Groq({
    apiKey,
    timeout: timeoutMs,
    maxRetries: 1,
  });
}

function sanitizeProviderMessage(message = '') {
  return String(message).replace(/gsk_[a-zA-Z0-9_-]+/g, 'gsk_***');
}

export function normalizeGroqError(error) {
  if (error instanceof AppError) {
    return error;
  }

  const status = Number(error?.status || error?.statusCode || 0);
  const name = String(error?.name || '');
  const code = String(error?.code || '');
  const rawMessage = sanitizeProviderMessage(error?.message || '');

  if (status === 401 || name === 'AuthenticationError' || /invalid api key|unauthorized/i.test(rawMessage)) {
    return new AppError(
      'Groq API authentication failed. Please verify GROQ_API_KEY in backend/.env.',
      502,
      'GROQ_INVALID_API_KEY'
    );
  }

  if (status === 429 || name === 'RateLimitError' || /rate limit/i.test(rawMessage)) {
    return new AppError(
      'Groq AI rate limit reached. Please wait a moment and try again.',
      429,
      'GROQ_RATE_LIMIT'
    );
  }

  if (
    status === 408 ||
    status === 504 ||
    name === 'APIConnectionTimeoutError' ||
    name === 'AbortError' ||
    code === 'ETIMEDOUT' ||
    /timeout|timed out/i.test(rawMessage)
  ) {
    return new AppError(
      'Groq AI request timed out. Please try again.',
      504,
      'GROQ_TIMEOUT'
    );
  }

  if (status === 400 || status === 404 || name === 'BadRequestError' || name === 'NotFoundError') {
    return new AppError(
      `Groq AI rejected the request (${rawMessage || 'invalid model or request parameters'}).`,
      502,
      'GROQ_REQUEST_ERROR'
    );
  }

  if (name === 'APIConnectionError' || code === 'ECONNREFUSED' || code === 'ENOTFOUND') {
    return new AppError(
      'Unable to reach Groq AI service. Check network connectivity and try again.',
      502,
      'GROQ_CONNECTION_ERROR'
    );
  }

  return new AppError(
    `Groq AI service error: ${rawMessage || 'Unexpected provider error'}`,
    502,
    'GROQ_API_ERROR'
  );
}

export async function createGroqChatCompletion({
  messages,
  tools = [],
  toolChoice = 'auto',
  model = getGroqModel(),
  temperature = 0.2,
  maxTokens = 1400,
  timeoutMs = 30000,
  client = null,
}) {
  const groqClient = client || createGroqClient({ timeoutMs });

  const payload = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
  };

  if (Array.isArray(tools) && tools.length > 0) {
    payload.tools = tools;
    payload.tool_choice = toolChoice;
  }

  let response;
  try {
    response = await groqClient.chat.completions.create(payload);
  } catch (error) {
    const isModelMissing =
      !customClientFactory &&
      !client &&
      (Number(error?.status || error?.statusCode) === 404 ||
        /model_not_found|does not exist or you do not have access/i.test(String(error?.message || '')));

    if (isModelMissing && typeof groqClient.models?.list === 'function') {
      try {
        const available = await groqClient.models.list();
        const availableIds = new Set((available?.data || []).map((m) => m.id));
        const preferredFallbacks = [
          'openai/gpt-oss-120b',
          'openai/gpt-oss-20b',
          'qwen/qwen3.8-27b',
          'llama-3.1-8b-instant',
          'llama3-70b-8192',
        ];
        const fallbackModel = preferredFallbacks.find((id) => availableIds.has(id) && id !== model);
        if (fallbackModel) {
          response = await groqClient.chat.completions.create({
            ...payload,
            model: fallbackModel,
          });
        } else {
          throw normalizeGroqError(error);
        }
      } catch (fallbackError) {
        throw normalizeGroqError(fallbackError);
      }
    } else {
      throw normalizeGroqError(error);
    }
  }

  const choice = response?.choices?.[0];
  const message = choice?.message;
  if (!message || (message.content == null && (!Array.isArray(message.tool_calls) || message.tool_calls.length === 0))) {
    throw new AppError(
      'Groq AI returned an invalid or empty response.',
      502,
      'GROQ_INVALID_RESPONSE'
    );
  }

  return {
    model: response.model || model,
    message,
    finishReason: choice?.finish_reason || 'stop',
    usage: response.usage || null,
  };
}
