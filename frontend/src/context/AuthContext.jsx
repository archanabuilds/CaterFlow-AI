import { createContext, useCallback, useEffect, useMemo, useState } from 'react';
import { getSupabaseClientSync, initSupabaseClient } from '../lib/supabase';
import { authApi } from '../services/api';
import { useToast } from '../hooks/useToast';

export const AuthContext = createContext(null);

async function syncBrowserSupabaseSession(session) {
  if (!session?.access_token) return;
  const { client } = await initSupabaseClient();
  if (client && session.refresh_token) {
    await client.auth.setSession({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    });
  }
}

export function AuthProvider({ children }) {
  const { addToast } = useToast();
  const [user, setUser] = useState(null);
  const [business, setBusiness] = useState(null);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  const refreshSession = useCallback(async () => {
    setIsLoading(true);
    try {
      await initSupabaseClient();
      const response = await authApi.me();
      setUser(response.data?.user || null);
      setBusiness(response.data?.business || null);
      setIsDemoMode(Boolean(response.data?.isDemoMode));
    } catch {
      setUser(null);
      setBusiness(null);
      setIsDemoMode(false);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let subscription = null;
    let mounted = true;

    (async () => {
      const { client } = await initSupabaseClient();
      if (mounted && client) {
        const { data } = client.auth.onAuthStateChange((event) => {
          if (!mounted) return;
          if (event === 'SIGNED_OUT') {
            setUser(null);
            setBusiness(null);
            setIsDemoMode(false);
          }
        });
        subscription = data?.subscription || null;
      }
      if (mounted) {
        await refreshSession();
      }
    })();

    return () => {
      mounted = false;
      subscription?.unsubscribe?.();
    };
  }, [refreshSession]);

  useEffect(() => {
    const handleSessionExpired = (event) => {
      setUser(null);
      setBusiness(null);
      setIsDemoMode(false);
      addToast({
        title: 'Session expired',
        message: event.detail?.message || 'Please sign in again to continue.',
        variant: 'warning',
      });
    };

    window.addEventListener('caterflow:session-expired', handleSessionExpired);
    return () => window.removeEventListener('caterflow:session-expired', handleSessionExpired);
  }, [addToast]);

  const login = useCallback(async (credentials) => {
    const { client, config } = await initSupabaseClient();

    // When Supabase mode is active (DEMO_MODE=false) and Supabase client is configured,
    // authenticate directly via Supabase Auth then load the PostgreSQL role & business profile.
    if (!config.demoMode && client) {
      const { data: supaData, error: supaError } = await client.auth.signInWithPassword({
        email: credentials.email,
        password: credentials.password,
      });
      if (supaError || !supaData?.session) {
        throw new Error(supaError?.message || 'Invalid email or password');
      }

      try {
        const meRes = await authApi.me();
        setUser(meRes.data?.user || null);
        setBusiness(meRes.data?.business || null);
        setIsDemoMode(Boolean(meRes.data?.isDemoMode));
        return meRes.data;
      } catch (err) {
        await client.auth.signOut().catch(() => {});
        throw err;
      }
    }

    const response = await authApi.login(credentials);
    if (response.data?.session) {
      await syncBrowserSupabaseSession(response.data.session);
    }
    setUser(response.data?.user || null);
    setBusiness(response.data?.business || null);
    setIsDemoMode(Boolean(response.data?.isDemoMode));
    return response.data;
  }, []);

  const demoLogin = useCallback(async (credentials) => {
    const response = await authApi.demoLogin(credentials);
    setUser(response.data?.user || null);
    setBusiness(response.data?.business || null);
    setIsDemoMode(Boolean(response.data?.isDemoMode));
    return response.data;
  }, []);

  const registerOwner = useCallback(async (payload) => {
    const response = await authApi.register(payload);
    if (response.data?.session) {
      await syncBrowserSupabaseSession(response.data.session);
    }
    setUser(response.data?.user || null);
    setBusiness(response.data?.business || null);
    setIsDemoMode(false);
    return response.data;
  }, []);

  const acceptInvite = useCallback(async (payload) => {
    const response = await authApi.acceptInvite(payload);
    if (response.data?.session) {
      await syncBrowserSupabaseSession(response.data.session);
    }
    setUser(response.data?.user || null);
    setBusiness(response.data?.business || null);
    setIsDemoMode(false);
    return response.data;
  }, []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // Proceed with local Supabase signOut even if backend logout probe failed
    } finally {
      const client = getSupabaseClientSync();
      if (client) {
        await client.auth.signOut().catch(() => {});
      }
      setUser(null);
      setBusiness(null);
      setIsDemoMode(false);
    }
  }, []);

  const value = useMemo(
    () => ({
      user,
      business,
      isDemoMode,
      isAuthenticated: Boolean(user),
      isLoading,
      login,
      demoLogin,
      registerOwner,
      acceptInvite,
      logout,
      refreshSession,
    }),
    [user, business, isDemoMode, isLoading, login, demoLogin, registerOwner, acceptInvite, logout, refreshSession]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
