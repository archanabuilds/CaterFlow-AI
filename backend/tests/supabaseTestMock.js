import crypto from 'node:crypto';
import { resetSupabaseClientFactory, setSupabaseClientFactory } from '../src/config/supabase.js';

export function createSupabaseAuthMock() {
  const usersById = new Map();
  const usersByEmail = new Map();
  const tokens = new Map();

  function issueToken(user, { expired = false } = {}) {
    const token = `sb_test_${crypto.randomBytes(24).toString('hex')}`;
    tokens.set(token, {
      userId: user.id,
      expiresAt: expired ? Date.now() - 10_000 : Date.now() + 3600_000,
    });
    return token;
  }

  const adminApi = {
    async createUser({ email, password, user_metadata = {}, app_metadata = {}, email_confirm = true }) {
      const normalized = String(email || '').trim().toLowerCase();
      if (usersByEmail.has(normalized)) {
        return { data: { user: null }, error: { message: 'User already registered', status: 422 } };
      }
      const id = crypto.randomUUID();
      const user = {
        id,
        email: normalized,
        password: String(password || ''),
        email_confirmed_at: email_confirm ? new Date().toISOString() : null,
        user_metadata,
        app_metadata,
        bannedUntil: null,
      };
      usersById.set(id, user);
      usersByEmail.set(normalized, user);
      return { data: { user: { ...user } }, error: null };
    },

    async updateUserById(id, updates = {}) {
      const user = usersById.get(id);
      if (!user) {
        return { data: { user: null }, error: { message: 'User not found', status: 404 } };
      }
      if (updates.app_metadata) {
        user.app_metadata = { ...user.app_metadata, ...updates.app_metadata };
      }
      if (updates.ban_duration === 'none') {
        user.bannedUntil = null;
      } else if (updates.ban_duration) {
        user.bannedUntil = Date.now() + 3600_000;
      }
      return { data: { user: { ...user } }, error: null };
    },

    async deleteUser(id) {
      const user = usersById.get(id);
      if (user) {
        usersById.delete(id);
        usersByEmail.delete(user.email);
      }
      return { data: { user: null }, error: null };
    },

    async signOut(jwt) {
      tokens.delete(jwt);
      return { error: null };
    },

    async getUser(jwt) {
      const record = tokens.get(jwt);
      if (!record) {
        return { data: { user: null }, error: { message: 'Invalid JWT', status: 401 } };
      }
      if (record.expiresAt < Date.now()) {
        return { data: { user: null }, error: { message: 'JWT expired', status: 401 } };
      }
      const user = usersById.get(record.userId);
      if (!user || (user.bannedUntil && user.bannedUntil > Date.now())) {
        return { data: { user: null }, error: { message: 'User banned or deleted', status: 401 } };
      }
      return { data: { user: { ...user } }, error: null };
    },
  };

  const publicApi = {
    async signInWithPassword({ email, password }) {
      const normalized = String(email || '').trim().toLowerCase();
      const user = usersByEmail.get(normalized);
      if (!user || user.password !== String(password || '')) {
        return { data: { user: null, session: null }, error: { message: 'Invalid login credentials', status: 400 } };
      }
      if (user.bannedUntil && user.bannedUntil > Date.now()) {
        return { data: { user: null, session: null }, error: { message: 'User is banned', status: 403 } };
      }
      const access_token = issueToken(user);
      const refresh_token = `sb_refresh_${crypto.randomBytes(16).toString('hex')}`;
      return {
        data: {
          user: { ...user },
          session: {
            access_token,
            refresh_token,
            expires_in: 3600,
            expires_at: Math.floor(Date.now() / 1000) + 3600,
            token_type: 'bearer',
          },
        },
        error: null,
      };
    },
    getUser: adminApi.getUser,
  };

  return {
    install() {
      setSupabaseClientFactory((kind) => ({
        auth:
          kind === 'admin'
            ? {
                admin: adminApi,
                getUser: adminApi.getUser,
              }
            : publicApi,
      }));
      return this;
    },
    uninstall() {
      resetSupabaseClientFactory();
    },
    issueExpiredTokenForEmail(email) {
      const user = usersByEmail.get(String(email || '').trim().toLowerCase());
      if (!user) throw new Error(`No mock Supabase user for ${email}`);
      return issueToken(user, { expired: true });
    },
    seedUser(user) {
      return adminApi.createUser(user);
    },
    reset() {
      usersById.clear();
      usersByEmail.clear();
      tokens.clear();
    },
  };
}

export function extractAuthCredential(res) {
  const payload = res?.data?.data || res?.json?.data || {};
  if (payload?.session?.access_token) {
    return `Bearer ${payload.session.access_token}`;
  }
  const setCookie = res?.setCookie || '';
  const match = setCookie.match(/caterflow_token=[^;]+/);
  return match ? match[0] : '';
}

export function buildAuthHeader(credential) {
  if (!credential) return {};
  return String(credential).startsWith('Bearer ')
    ? { Authorization: credential }
    : { Cookie: credential };
}
