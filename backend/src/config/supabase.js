import { createClient } from '@supabase/supabase-js';
import {
  assertSupabaseAdminConfig,
  assertSupabasePublicConfig,
  getNodeEnv,
  getSupabasePublishableKey,
  getSupabaseSecretKey,
  getSupabaseUrl,
} from './env.js';

let cachedAdminKey = '';
let cachedAdminClient = null;
let cachedPublicKey = '';
let cachedPublicClient = null;
let customClientFactory = null;

function createServerSupabaseClient(url, key) {
  return createClient(url, key, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}

export function setSupabaseClientFactory(factory) {
  if (getNodeEnv() === 'production') {
    throw new Error('Test Supabase client overrides are disabled in production.');
  }
  customClientFactory = typeof factory === 'function' ? factory : null;
}

export function resetSupabaseClientFactory() {
  customClientFactory = null;
}

export function isSupabaseAuthConfigured() {
  return Boolean(getSupabaseUrl() && getSupabasePublishableKey() && getSupabaseSecretKey());
}

export function getSupabaseAdminClient() {
  if (customClientFactory && getNodeEnv() !== 'production') {
    return customClientFactory('admin');
  }
  const { url, secretKey } = assertSupabaseAdminConfig();
  const cacheKey = `${url}::${secretKey}`;
  if (!cachedAdminClient || cachedAdminKey !== cacheKey) {
    cachedAdminClient = createServerSupabaseClient(url, secretKey);
    cachedAdminKey = cacheKey;
  }
  return cachedAdminClient;
}

export function getSupabasePublicClient() {
  if (customClientFactory && getNodeEnv() !== 'production') {
    return customClientFactory('public');
  }
  const { url, publishableKey } = assertSupabasePublicConfig();
  const cacheKey = `${url}::${publishableKey}`;
  if (!cachedPublicClient || cachedPublicKey !== cacheKey) {
    cachedPublicClient = createServerSupabaseClient(url, publishableKey);
    cachedPublicKey = cacheKey;
  }
  return cachedPublicClient;
}

export async function verifySupabaseAccessToken(accessToken) {
  const token = String(accessToken || '').trim();
  if (!token) {
    return { user: null, error: new Error('Missing access token') };
  }

  // Prefer the admin client with SUPABASE_SECRET_KEY so token verification is always server-side
  const client =
    getSupabaseSecretKey() || (customClientFactory && getNodeEnv() !== 'production')
      ? getSupabaseAdminClient()
      : getSupabasePublicClient();

  const { data, error } = await client.auth.getUser(token);
  return {
    user: data?.user || null,
    error: error || null,
  };
}
