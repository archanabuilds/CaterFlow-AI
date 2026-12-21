import { createClient } from '@supabase/supabase-js';

let cachedClient = null;
let cachedConfig = null;
let initPromise = null;

function createBrowserClient(url, publishableKey) {
  return createClient(url, publishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
}

export function getSupabaseClientSync() {
  return cachedClient;
}

export async function initSupabaseClient() {
  if (cachedClient && cachedConfig) {
    return { client: cachedClient, config: cachedConfig };
  }
  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    const envUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
    const envKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || '').trim();
    const apiBase = import.meta.env.VITE_API_BASE_URL || '/api';

    let demoMode = false;
    let supabaseUrl = envUrl;
    let supabasePublishableKey = envKey;

    try {
      const res = await fetch(`${apiBase}/auth/config`, { credentials: 'include' });
      if (res.ok) {
        const json = await res.json();
        const cfg = json?.data || {};
        demoMode = Boolean(cfg.demoMode);
        if (!supabaseUrl && cfg.supabaseUrl) {
          supabaseUrl = String(cfg.supabaseUrl).trim();
        }
        if (!supabasePublishableKey && cfg.supabasePublishableKey) {
          supabasePublishableKey = String(cfg.supabasePublishableKey).trim();
        }
      }
    } catch {
      // Fall back to Vite env vars if backend config probe is unreachable
    }

    cachedConfig = {
      demoMode,
      supabaseUrl,
      supabasePublishableKey,
      configured: Boolean(supabaseUrl && supabasePublishableKey),
    };

    if (cachedConfig.configured && !cachedClient) {
      cachedClient = createBrowserClient(supabaseUrl, supabasePublishableKey);
    }

    return { client: cachedClient, config: cachedConfig };
  })();

  try {
    return await initPromise;
  } finally {
    initPromise = null;
  }
}

export async function getCurrentSupabaseAccessToken() {
  if (!cachedClient) {
    return '';
  }
  try {
    const { data } = await cachedClient.auth.getSession();
    return data?.session?.access_token || '';
  } catch {
    return '';
  }
}
