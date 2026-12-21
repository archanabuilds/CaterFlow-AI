import crypto from 'node:crypto';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { getSupabaseAdminClient, getSupabasePublicClient } from '../config/supabase.js';
import { resolveCaterFlowUserFromSupabase } from '../middleware/auth.js';
import { AppError } from '../utils/AppError.js';
import { logActivity } from './activityService.js';

export function sanitizeUser(user) {
  return {
    id: user.id,
    businessId: user.businessId,
    supabaseUserId: user.supabaseUserId || null,
    name: user.name,
    email: user.email,
    role: user.role,
    phone: user.phone,
    shift: user.shift,
    workCategories: user.workCategories || [],
    availability: user.availability || { status: 'available', unavailableDates: [], notes: '' },
    isActive: user.isActive,
  };
}

function formatSupabaseSession(session) {
  if (!session?.access_token) {
    return null;
  }
  return {
    access_token: session.access_token,
    refresh_token: session.refresh_token || '',
    expires_in: session.expires_in,
    expires_at: session.expires_at,
    token_type: session.token_type || 'bearer',
  };
}

function isDuplicateSupabaseUserError(error) {
  const msg = String(error?.message || '').toLowerCase();
  return msg.includes('already') || msg.includes('exists') || msg.includes('registered');
}

async function createSupabaseAuthUser({ email, password, name, role, businessId }) {
  const adminClient = getSupabaseAdminClient();
  const { data, error } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { name },
    app_metadata: {
      role,
      ...(businessId ? { businessId } : {}),
    },
  });

  if (error || !data?.user) {
    if (isDuplicateSupabaseUserError(error)) {
      throw new AppError('An account with this email already exists', 409, 'EMAIL_EXISTS');
    }
    throw new AppError(
      error?.message || 'Unable to create Supabase Auth user',
      error?.status && error.status >= 400 && error.status < 500 ? error.status : 502,
      'SUPABASE_AUTH_ERROR'
    );
  }

  return data.user;
}

async function deleteSupabaseAuthUserQuietly(supabaseUserId) {
  if (!supabaseUserId) return;
  try {
    const adminClient = getSupabaseAdminClient();
    await adminClient.auth.admin.deleteUser(supabaseUserId);
  } catch {
    // Best-effort cleanup on rollback
  }
}

async function signInWithSupabasePassword(email, password) {
  const publicClient = getSupabasePublicClient();
  const { data, error } = await publicClient.auth.signInWithPassword({
    email,
    password,
  });

  if (error || !data?.user || !data?.session) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  return data;
}

export async function registerBusinessOwner(payload) {
  const allowSignup =
    process.env.ALLOW_OWNER_SIGNUP !== undefined
      ? process.env.ALLOW_OWNER_SIGNUP !== 'false'
      : env.allowOwnerSignup;
  if (!allowSignup) {
    throw new AppError(
      'Public owner registration is disabled by administrator configuration',
      403,
      'OWNER_SIGNUP_DISABLED'
    );
  }

  const requiredRegKey = process.env.OWNER_REGISTRATION_KEY || env.ownerRegistrationKey;
  if (requiredRegKey && payload.registrationKey !== requiredRegKey) {
    throw new AppError('Invalid owner registration key', 403, 'INVALID_REGISTRATION_KEY');
  }

  const normalizedEmail = payload.email.toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (existing) {
    throw new AppError('An account with this email already exists', 409, 'EMAIL_EXISTS');
  }

  const authUser = await createSupabaseAuthUser({
    email: normalizedEmail,
    password: payload.password,
    name: payload.name,
    role: 'owner',
  });

  let business;
  let user;
  try {
    const result = await prisma.$transaction(async (tx) => {
      const createdBusiness = await tx.business.create({
        data: {
          name: payload.businessName,
          branchCity: payload.branchCity || 'Rajahmundry, Andhra Pradesh',
          email: normalizedEmail,
          phone: payload.phone || '',
        },
      });

      const createdUser = await tx.user.create({
        data: {
          businessId: createdBusiness.id,
          supabaseUserId: authUser.id,
          name: payload.name,
          email: normalizedEmail,
          passwordHash: null,
          role: 'owner',
          phone: payload.phone || '',
        },
      });

      await logActivity(
        {
          businessId: createdBusiness.id,
          actorId: createdUser.id,
          action: 'business.registered',
          entityType: 'Business',
          entityId: createdBusiness.id,
          summary: `Registered ${createdBusiness.name} with owner ${createdUser.name}`,
        },
        tx
      );

      return { business: createdBusiness, user: createdUser };
    });
    business = result.business;
    user = result.user;
  } catch (err) {
    await deleteSupabaseAuthUserQuietly(authUser.id);
    throw err;
  }

  const adminClient = getSupabaseAdminClient();
  await adminClient.auth.admin
    .updateUserById(authUser.id, {
      app_metadata: {
        role: 'owner',
        businessId: business.id,
        appUserId: user.id,
      },
    })
    .catch(() => {});

  const authData = await signInWithSupabasePassword(normalizedEmail, payload.password);

  return {
    session: formatSupabaseSession(authData.session),
    user: sanitizeUser(user),
    business,
  };
}

export async function loginUser({ email, password }) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const authData = await signInWithSupabasePassword(normalizedEmail, password);

  const user = await resolveCaterFlowUserFromSupabase(authData.user);
  if (!user || !user.isActive) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  const updatedUser = await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date() },
  });

  const business = await prisma.business.findUnique({ where: { id: user.businessId } });
  return {
    session: formatSupabaseSession(authData.session),
    user: sanitizeUser(updatedUser),
    business,
  };
}

export async function acceptStaffInvitation({ token, password, name }) {
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const invitation = await prisma.staffInvitation.findFirst({
    where: { tokenHash, status: 'pending' },
  });
  if (!invitation) {
    throw new AppError('Invitation link is invalid or already used', 400, 'INVALID_INVITE');
  }
  if (invitation.expiresAt < new Date()) {
    throw new AppError(
      'Invitation has expired. Ask the business owner for a new invite.',
      400,
      'EXPIRED_INVITE'
    );
  }

  const existing = await prisma.user.findUnique({ where: { email: invitation.email } });
  if (existing) {
    throw new AppError('An account with this email already exists', 409, 'EMAIL_EXISTS');
  }

  const displayName = name?.trim() || invitation.name;
  const authUser = await createSupabaseAuthUser({
    email: invitation.email,
    password,
    name: displayName,
    role: invitation.role,
    businessId: invitation.businessId,
  });

  let user;
  try {
    user = await prisma.$transaction(async (tx) => {
      const createdUser = await tx.user.create({
        data: {
          businessId: invitation.businessId,
          supabaseUserId: authUser.id,
          name: displayName,
          email: invitation.email,
          passwordHash: null,
          role: invitation.role,
          phone: invitation.phone || '',
          shift: invitation.shift || 'Day',
        },
      });

      await tx.staffInvitation.update({
        where: { id: invitation.id },
        data: { status: 'accepted', acceptedAt: new Date() },
      });

      await logActivity(
        {
          businessId: invitation.businessId,
          actorId: createdUser.id,
          action: 'staff.invitation_accepted',
          entityType: 'User',
          entityId: createdUser.id,
          summary: `${createdUser.name} accepted staff invitation (${createdUser.role})`,
        },
        tx
      );

      return createdUser;
    });
  } catch (err) {
    await deleteSupabaseAuthUserQuietly(authUser.id);
    throw err;
  }

  const business = await prisma.business.findUnique({ where: { id: user.businessId } });
  const authData = await signInWithSupabasePassword(invitation.email, password);
  return {
    session: formatSupabaseSession(authData.session),
    user: sanitizeUser(user),
    business,
  };
}

export async function logoutUser(accessToken) {
  const token = String(accessToken || '').trim();
  if (!token || token.startsWith('demo_')) {
    return;
  }
  try {
    const adminClient = getSupabaseAdminClient();
    await adminClient.auth.admin.signOut(token);
  } catch {
    // Best-effort server-side session revocation; client also clears local Supabase session
  }
}

export async function getCurrentProfile(user) {
  const business = await prisma.business.findUnique({ where: { id: user.businessId } });
  return { user: sanitizeUser(user), business };
}
