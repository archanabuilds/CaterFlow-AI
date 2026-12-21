import {
  getNodeEnv,
  getSupabasePublishableKey,
  getSupabaseUrl,
  isDemoMode,
} from '../config/env.js';
import { DEMO_CREDENTIALS } from '../demo/demoData.js';
import { revokeDemoSessionToken } from '../demo/demoRepository.js';
import { extractAuthToken } from '../middleware/auth.js';
import {
  acceptStaffInvitation,
  getCurrentProfile,
  loginUser,
  logoutUser,
  registerBusinessOwner,
} from '../services/authService.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler, sendSuccess } from '../utils/apiResponse.js';
import { AUTH_COOKIE_NAME, getAuthCookieOptions } from '../utils/cookies.js';

export const getPublicAuthConfig = asyncHandler(async (_req, res) => {
  const demoEnabled = isDemoMode();
  return sendSuccess(res, {
    provider: 'supabase',
    demoMode: demoEnabled,
    supabaseUrl: getSupabaseUrl() || '',
    supabasePublishableKey: getSupabasePublishableKey() || '',
  });
});

export const getDemoConfig = asyncHandler(async (_req, res) => {
  const enabled = isDemoMode();
  if (!enabled) {
    return sendSuccess(res, { enabled: false });
  }
  return sendSuccess(res, {
    enabled: true,
    label: 'TEMPORARY DEMO MODE (Development Only)',
    credentials: {
      email: DEMO_CREDENTIALS.email,
      password: DEMO_CREDENTIALS.password,
      role: DEMO_CREDENTIALS.role,
    },
  });
});

export const demoLoginDisabled = asyncHandler(async (_req, _res) => {
  const reason =
    getNodeEnv() === 'production'
      ? 'Demo authentication is strictly disabled in production.'
      : 'Demo authentication is disabled because DEMO_MODE is not enabled.';
  throw new AppError(reason, 403, 'DEMO_MODE_DISABLED');
});

export const register = asyncHandler(async (req, res) => {
  const { session, user, business } = await registerBusinessOwner(req.body);
  return sendSuccess(
    res,
    { user, business, session, isDemoMode: false },
    {
      statusCode: 201,
      message: 'Business and owner account registered',
    }
  );
});

export const login = asyncHandler(async (req, res) => {
  if (
    getNodeEnv() === 'production' &&
    String(req.body?.email || '').trim().toLowerCase() === DEMO_CREDENTIALS.email
  ) {
    throw new AppError(
      'Demo authentication is strictly disabled in production.',
      403,
      'DEMO_MODE_DISABLED'
    );
  }
  const { session, user, business } = await loginUser(req.body);
  return sendSuccess(
    res,
    { user, business, session, isDemoMode: false },
    { message: 'Login successful' }
  );
});

export const acceptInvite = asyncHandler(async (req, res) => {
  const { session, user, business } = await acceptStaffInvitation(req.body);
  return sendSuccess(
    res,
    { user, business, session, isDemoMode: false },
    {
      statusCode: 201,
      message: 'Invitation accepted and account activated',
    }
  );
});

export const logout = asyncHandler(async (req, res) => {
  const token = extractAuthToken(req);
  if (isDemoMode() && token.startsWith('demo_')) {
    revokeDemoSessionToken(token);
  } else if (token) {
    await logoutUser(token);
  }

  const opts = getAuthCookieOptions();
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: opts.httpOnly,
    secure: opts.secure,
    sameSite: opts.sameSite,
    path: opts.path,
  });
  return sendSuccess(res, { loggedOut: true }, { message: 'Logged out successfully' });
});

export const me = asyncHandler(async (req, res) => {
  const profile = await getCurrentProfile(req.user);
  return sendSuccess(res, { ...profile, isDemoMode: false });
});
