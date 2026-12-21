import crypto from 'node:crypto';
import { AppError } from './AppError.js';

const DEFAULT_TTL_MS = 15 * 60 * 1000;
const completedOperations = new Map();
const inflightOperations = new Map();

function pruneExpiredEntries(now = Date.now()) {
  if (completedOperations.size < 200) {
    return;
  }
  for (const [cacheKey, entry] of completedOperations.entries()) {
    if (entry.expiresAt <= now) {
      completedOperations.delete(cacheKey);
    }
  }
}

export function extractIdempotencyKey(req, fallbackBodyKey = null) {
  const headerKey =
    req?.headers?.['idempotency-key'] ||
    req?.headers?.['x-idempotency-key'] ||
    '';
  const candidate = String(headerKey || fallbackBodyKey || '').trim();
  if (!candidate) {
    return null;
  }
  return candidate.slice(0, 128);
}

function stableNormalize(value) {
  if (value === null || value === undefined) {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map(stableNormalize);
  }
  if (typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      if (key === 'idempotencyKey' || value[key] === undefined) {
        continue;
      }
      sorted[key] = stableNormalize(value[key]);
    }
    return sorted;
  }
  if (typeof value === 'string') {
    return value.trim();
  }
  return value;
}

export function buildPayloadFingerprint(payload) {
  const normalized = JSON.stringify(stableNormalize(payload));
  return crypto.createHash('sha256').update(normalized || '').digest('hex');
}

export function clearIdempotencyStore() {
  completedOperations.clear();
  inflightOperations.clear();
}

export async function runIdempotentOperation({
  businessId,
  scope,
  idempotencyKey,
  payload,
  ttlMs = DEFAULT_TTL_MS,
  execute,
  recoverExisting,
  onDuplicateConflict,
}) {
  const key = idempotencyKey ? String(idempotencyKey).trim() : '';
  if (!key) {
    const result = await execute(null);
    return { result, replayed: false };
  }

  const fingerprint = buildPayloadFingerprint(payload);
  const cacheKey = `${businessId || 'public'}:${scope}:${key}`;
  const now = Date.now();
  pruneExpiredEntries(now);

  const cached = completedOperations.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    if (cached.fingerprint !== fingerprint) {
      throw new AppError(
        'Idempotency-Key was already used with different request data.',
        409,
        'IDEMPOTENCY_KEY_REUSE'
      );
    }
    return { result: cached.result, replayed: true };
  }

  if (inflightOperations.has(cacheKey)) {
    const pending = inflightOperations.get(cacheKey);
    if (pending.fingerprint !== fingerprint) {
      throw new AppError(
        'A concurrent request with the same Idempotency-Key has different request data.',
        409,
        'IDEMPOTENCY_KEY_REUSE'
      );
    }
    const result = await pending.promise;
    return { result, replayed: true };
  }

  const workPromise = (async () => {
    try {
      if (typeof recoverExisting === 'function') {
        const recovered = await recoverExisting(fingerprint);
        if (recovered) {
          completedOperations.set(cacheKey, {
            fingerprint,
            result: recovered,
            expiresAt: Date.now() + ttlMs,
          });
          return { result: recovered, replayed: true };
        }
      }
      const result = await execute(fingerprint);
      completedOperations.set(cacheKey, {
        fingerprint,
        result,
        expiresAt: Date.now() + ttlMs,
      });
      return { result, replayed: false };
    } catch (error) {
      if (typeof onDuplicateConflict === 'function') {
        const recovered = await onDuplicateConflict(error, fingerprint);
        if (recovered) {
          completedOperations.set(cacheKey, {
            fingerprint,
            result: recovered,
            expiresAt: Date.now() + ttlMs,
          });
          return { result: recovered, replayed: true };
        }
      }
      throw error;
    }
  })();

  inflightOperations.set(cacheKey, {
    fingerprint,
    promise: workPromise.then((entry) => entry.result),
  });

  try {
    return await workPromise;
  } finally {
    inflightOperations.delete(cacheKey);
  }
}
