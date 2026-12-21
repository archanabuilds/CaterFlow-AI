import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const envPath = path.resolve(__dirname, '../../.env');

dotenv.config({ path: envPath });

export const DEFAULT_GROQ_MODEL = 'llama-3.3-70b-versatile';

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
  databaseUrl: process.env.DATABASE_URL || '',
  directUrl: process.env.DIRECT_URL || '',
  supabaseUrl: process.env.SUPABASE_URL || '',
  supabasePublishableKey: process.env.SUPABASE_PUBLISHABLE_KEY || '',
  supabaseSecretKey: process.env.SUPABASE_SECRET_KEY || '',
  demoMode: process.env.DEMO_MODE === 'true',
  allowOwnerSignup: process.env.ALLOW_OWNER_SIGNUP !== 'false',
  ownerRegistrationKey: process.env.OWNER_REGISTRATION_KEY || '',
  groqApiKey: process.env.GROQ_API_KEY || '',
  groqModel: process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL,
};

export function getNodeEnv() {
  return (process.env.NODE_ENV ?? env.nodeEnv ?? 'development').trim().toLowerCase();
}

export function isDemoModeRequested() {
  const raw = process.env.DEMO_MODE ?? (env.demoMode ? 'true' : 'false');
  return String(raw).trim().toLowerCase() === 'true';
}

export function isDemoMode() {
  // Never allow demo mode or demo authentication in production
  if (getNodeEnv() === 'production') {
    return false;
  }
  return isDemoModeRequested();
}

export function getDatabaseUrl() {
  return (process.env.DATABASE_URL ?? env.databaseUrl ?? '').trim();
}

export function getDirectUrl() {
  return (process.env.DIRECT_URL ?? env.directUrl ?? '').trim();
}

export function getSupabaseUrl() {
  return (process.env.SUPABASE_URL ?? env.supabaseUrl ?? '').trim();
}

export function getSupabasePublishableKey() {
  return (process.env.SUPABASE_PUBLISHABLE_KEY ?? env.supabasePublishableKey ?? '').trim();
}

export function getSupabaseSecretKey() {
  return (process.env.SUPABASE_SECRET_KEY ?? env.supabaseSecretKey ?? '').trim();
}

export function assertSupabasePublicConfig() {
  const url = getSupabaseUrl();
  const publishableKey = getSupabasePublishableKey();
  if (!url || !publishableKey) {
    throw new Error(
      'SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY environment variables are required.'
    );
  }
  return { url, publishableKey };
}

export function assertSupabaseAdminConfig() {
  const url = getSupabaseUrl();
  const secretKey = getSupabaseSecretKey();
  if (!url || !secretKey) {
    throw new Error(
      'SUPABASE_URL and SUPABASE_SECRET_KEY environment variables are required.'
    );
  }
  return { url, secretKey };
}

export function getGroqApiKey() {
  return (process.env.GROQ_API_KEY ?? env.groqApiKey ?? '').trim();
}

export function getGroqModel() {
  return (process.env.GROQ_MODEL ?? env.groqModel ?? DEFAULT_GROQ_MODEL).trim() || DEFAULT_GROQ_MODEL;
}

export function assertGroqApiKey() {
  const apiKey = getGroqApiKey();
  if (!apiKey) {
    throw new Error('GROQ_API_KEY environment variable is not configured.');
  }
  return apiKey;
}
