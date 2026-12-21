import { prisma } from '../config/db.js';
import { isDemoMode } from '../config/env.js';
import { verifySupabaseAccessToken } from '../config/supabase.js';
import { resolveDemoSessionUser } from '../demo/demoRepository.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/apiResponse.js';
import { AUTH_COOKIE_NAME, parseCookies } from '../utils/cookies.js';

export function extractAuthToken(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) {
      return bearer;
    }
  }

  const cookies = parseCookies(req.headers.cookie);
  if (cookies[AUTH_COOKIE_NAME]) {
    return cookies[AUTH_COOKIE_NAME];
  }

  return '';
}

export async function resolveCaterFlowUserFromSupabase(authUser) {
  if (!authUser?.id) {
    return null;
  }

  let user = await prisma.user.findUnique({
    where: { supabaseUserId: authUser.id },
  });

  if (!user && authUser.email) {
    const candidate = await prisma.user.findUnique({
      where: { email: String(authUser.email).trim().toLowerCase() },
    });
    // Safely link pre-existing CaterFlow users on first verified Supabase login
    if (candidate && !candidate.supabaseUserId) {
      user = await prisma.user.update({
        where: { id: candidate.id },
        data: { supabaseUserId: authUser.id },
      });
    }
  }

  return user;
}

export const authenticate = asyncHandler(async (req, _res, next) => {
  const token = extractAuthToken(req);
  if (!token) {
    throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
  }

  // Strictly block demo session tokens outside active non-production DEMO_MODE
  if (token.startsWith('demo_')) {
    if (!isDemoMode()) {
      throw new AppError('Demo authentication is disabled.', 401, 'DEMO_MODE_DISABLED');
    }
    const demoUser = resolveDemoSessionUser(token);
    if (!demoUser || !demoUser.isActive) {
      throw new AppError('Demo user account not found or inactive', 401, 'UNAUTHORIZED');
    }
    req.user = demoUser;
    req.businessId = demoUser.businessId;
    req.isDemoUser = true;
    return next();
  }

  let verified;
  try {
    verified = await verifySupabaseAccessToken(token);
  } catch (err) {
    throw new AppError(
      err?.message || 'Authentication service is not configured',
      500,
      'AUTH_CONFIG_ERROR'
    );
  }

  if (verified.error || !verified.user) {
    const msg = String(verified.error?.message || '').toLowerCase();
    if (msg.includes('expired')) {
      throw new AppError('Session has expired. Please sign in again.', 401, 'TOKEN_EXPIRED');
    }
    throw new AppError('Invalid authentication token', 401, 'INVALID_TOKEN');
  }

  const user = await resolveCaterFlowUserFromSupabase(verified.user);
  if (!user || !user.isActive) {
    throw new AppError('User account not found or inactive', 401, 'UNAUTHORIZED');
  }

  // Always derive role and businessId from PostgreSQL, never from client input
  req.user = user;
  req.businessId = user.businessId;
  req.supabaseUser = verified.user;
  next();
});

export function authorize(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new AppError('You do not have permission to perform this action', 403, 'FORBIDDEN')
      );
    }
    return next();
  };
}
