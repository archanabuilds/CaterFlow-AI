import {
  getDatabaseProviderInfo,
  getDatabaseStatus,
  getLastDatabaseError,
  isDatabaseConnected,
  verifyDatabasePing,
} from '../config/db.js';
import { env, getGroqApiKey, getGroqModel, isDemoMode } from '../config/env.js';

export function getHealth(_req, res) {
  const demoMode = isDemoMode();
  const dbInfo = getDatabaseProviderInfo();
  res.status(200).json({
    success: true,
    status: 'ok',
    service: 'caterflow-backend',
    environment: env.nodeEnv,
    demoMode,
    database: demoMode ? 'demo_mode' : dbInfo.status,
    databaseConnected: dbInfo.connected,
    databaseProvider: demoMode ? 'demo-in-memory' : dbInfo.provider,
    orm: dbInfo.orm,
    aiProvider: 'groq',
    aiConfigured: Boolean(getGroqApiKey()),
    groqModel: getGroqModel(),
    uptimeSeconds: process.uptime(),
    timestamp: new Date().toISOString(),
  });
}

export async function getDatabaseHealth(_req, res) {
  const demoMode = isDemoMode();
  if (isDatabaseConnected()) {
    await verifyDatabasePing();
  }
  const connected = isDatabaseConnected();
  const status = demoMode ? 'demo_mode' : getDatabaseStatus();
  const lastError = getLastDatabaseError();

  res.status(connected ? 200 : 503).json({
    success: connected,
    connected,
    demoMode,
    provider: demoMode ? 'demo-in-memory' : 'supabase-postgresql',
    orm: 'prisma',
    status,
    ...(lastError && !connected && !demoMode ? { error: lastError } : {}),
    timestamp: new Date().toISOString(),
  });
}
