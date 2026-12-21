import { PrismaClient } from '@prisma/client';
import { getDatabaseUrl, isDemoMode } from './env.js';

let prismaClient = null;
let dbConnected = false;
let lastDatabaseError = null;
let activeDatabaseUrl = '';
let activeRawDatabaseUrl = '';

const READ_ONLY_PRISMA_OPERATIONS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
]);

const TRANSIENT_PRISMA_CODES = new Set(['P1001', 'P1008', 'P1017', 'P2024']);

function sanitizePostgresMessage(message = '') {
  return String(message).replace(
    /(postgres(?:ql)?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi,
    '$1***:***@'
  );
}

export function normalizePostgresUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return '';
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }

  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    return trimmed;
  }

  const host = (parsed.hostname || '').toLowerCase();
  const isSupabaseHost =
    host.endsWith('.supabase.co') ||
    host.endsWith('.supabase.com') ||
    host.includes('pooler.supabase.com');

  if (!isSupabaseHost) {
    return trimmed;
  }

  const params = parsed.searchParams;
  if (!params.has('sslmode')) {
    params.set('sslmode', 'require');
  }
  if (!params.has('connect_timeout')) {
    params.set('connect_timeout', '15');
  }
  if (!params.has('pool_timeout')) {
    params.set('pool_timeout', '20');
  }
  if (host.includes('pooler.supabase.com')) {
    if (parsed.port === '6543' && !params.has('pgbouncer')) {
      params.set('pgbouncer', 'true');
    }
    if (!params.has('connection_limit')) {
      params.set('connection_limit', '5');
    }
  }

  return parsed.toString();
}

export function isTransientDatabaseError(error) {
  if (!error) {
    return false;
  }

  const code = String(error.code || '').toUpperCase();
  if (TRANSIENT_PRISMA_CODES.has(code)) {
    return true;
  }

  const message = `${error.name || ''} ${error.message || ''} ${error.cause?.message || ''}`.toLowerCase();
  return (
    message.includes('connectionreset') ||
    message.includes('10054') ||
    message.includes('10053') ||
    message.includes('kind: closed') ||
    message.includes('econnreset') ||
    message.includes('etimedout') ||
    message.includes('econnrefused') ||
    message.includes('socket hang up') ||
    message.includes('server has closed the connection') ||
    message.includes('server closed the connection unexpectedly') ||
    message.includes('terminating connection due to administrator command') ||
    message.includes("can't reach database server") ||
    message.includes('timed out fetching a new connection from the connection pool')
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withDatabaseRetry(operation, options = {}) {
  const { maxRetries = 2, baseDelayMs = 75, operationName = 'db_operation' } = options;
  let lastError;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const result = await operation();
      dbConnected = true;
      lastDatabaseError = null;
      return result;
    } catch (error) {
      lastError = error;
      if (attempt >= maxRetries || !isTransientDatabaseError(error)) {
        if (isTransientDatabaseError(error)) {
          lastDatabaseError = sanitizePostgresMessage(error?.message || 'Transient PostgreSQL error');
        }
        throw error;
      }

      const delayMs = baseDelayMs * (attempt + 1);
      if (process.env.NODE_ENV !== 'test') {
        console.warn(
          `[DB Retry] Transient connection error during ${operationName} (attempt ${attempt + 1}/${maxRetries + 1}): ${sanitizePostgresMessage(error?.message || error?.code || 'connection reset')}`
        );
      }
      await sleep(delayMs);
    }
  }

  throw lastError;
}

function buildPrismaClient(url) {
  const effectiveUrl = normalizePostgresUrl(url);
  return new PrismaClient({
    datasources: {
      db: { url: effectiveUrl },
    },
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });
}

function wrapModelForReadRetry(modelName, modelDelegate) {
  return new Proxy(modelDelegate, {
    get(target, op) {
      const value = target[op];
      if (typeof value !== 'function') {
        return value;
      }
      if (!READ_ONLY_PRISMA_OPERATIONS.has(op)) {
        return value.bind(target);
      }
      return (...args) =>
        withDatabaseRetry(() => value.apply(target, args), {
          operationName: `${String(modelName)}.${String(op)}`,
        });
    },
  });
}

export function getPrisma() {
  if (!prismaClient) {
    const rawUrl = activeRawDatabaseUrl || getDatabaseUrl();
    const effectiveUrl = activeDatabaseUrl || normalizePostgresUrl(rawUrl);
    prismaClient = effectiveUrl ? buildPrismaClient(effectiveUrl) : new PrismaClient();
  }
  return prismaClient;
}

export const prisma = new Proxy(
  {},
  {
    get(_target, prop) {
      const client = getPrisma();
      const value = client[prop];
      if (value && typeof value === 'object' && typeof value.findMany === 'function') {
        return wrapModelForReadRetry(prop, value);
      }
      return typeof value === 'function' ? value.bind(client) : value;
    },
  }
);

export function isDatabaseConnected() {
  return dbConnected;
}

export function getLastDatabaseError() {
  return lastDatabaseError;
}

export function getDatabaseStatus() {
  const configuredUrl = getDatabaseUrl();
  if (!configuredUrl && !activeDatabaseUrl && !dbConnected) {
    return 'not_configured';
  }
  return dbConnected ? 'connected' : 'disconnected';
}

export function getDatabaseProviderInfo() {
  return {
    provider: 'supabase-postgresql',
    orm: 'prisma',
    status: getDatabaseStatus(),
    connected: dbConnected,
  };
}

export async function verifyDatabasePing() {
  try {
    await withDatabaseRetry(() => getPrisma().$queryRawUnsafe('SELECT 1'), {
      maxRetries: 1,
      baseDelayMs: 50,
      operationName: 'verifyDatabasePing',
    });
    dbConnected = true;
    lastDatabaseError = null;
    return true;
  } catch (error) {
    dbConnected = false;
    lastDatabaseError = sanitizePostgresMessage(error?.message || 'PostgreSQL ping failed');
    return false;
  }
}

export async function connectDatabase(uri) {
  const hasExplicitArg = arguments.length > 0;
  const rawUrl = hasExplicitArg ? String(uri || '').trim() : getDatabaseUrl();
  const effectiveUrl = normalizePostgresUrl(rawUrl);

  if (!effectiveUrl) {
    dbConnected = false;
    activeRawDatabaseUrl = '';
    activeDatabaseUrl = '';
    lastDatabaseError = 'DATABASE_URL is not configured';
    console.warn('DATABASE_URL is not set. Running without PostgreSQL connection.');
    return false;
  }

  if (prismaClient && activeDatabaseUrl !== effectiveUrl) {
    await prismaClient.$disconnect().catch(() => {});
    prismaClient = null;
  }

  activeRawDatabaseUrl = rawUrl;
  activeDatabaseUrl = effectiveUrl;
  if (!prismaClient) {
    prismaClient = buildPrismaClient(effectiveUrl);
  }

  try {
    await withDatabaseRetry(
      async () => {
        await prismaClient.$connect();
        await prismaClient.$queryRawUnsafe('SELECT 1');
      },
      { maxRetries: 1, baseDelayMs: 100, operationName: 'connectDatabase' }
    );
    dbConnected = true;
    lastDatabaseError = null;
    console.log('Connected and verified Supabase PostgreSQL connection via Prisma');
    return true;
  } catch (error) {
    dbConnected = false;
    lastDatabaseError = sanitizePostgresMessage(error?.message || 'PostgreSQL connection failed');
    console.warn(`PostgreSQL connection failed: ${lastDatabaseError}`);
    return false;
  }
}

export async function disconnectDatabase() {
  dbConnected = false;
  activeRawDatabaseUrl = '';
  activeDatabaseUrl = '';
  if (prismaClient) {
    await prismaClient.$disconnect().catch(() => {});
    prismaClient = null;
  }
}

export async function requireDatabaseConnection(_req, res, next) {
  if (isDemoMode() || dbConnected) {
    return next();
  }
  return res.status(503).json({
    success: false,
    status: 'error',
    code: 'DATABASE_UNAVAILABLE',
    message:
      'PostgreSQL database is not connected. Verify DATABASE_URL and DIRECT_URL in backend/.env and ensure Supabase connectivity.',
  });
}
