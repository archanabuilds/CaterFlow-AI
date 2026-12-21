import crypto from 'node:crypto';
import { prisma } from '../config/db.js';
import { getSupabaseAdminClient } from '../config/supabase.js';
import { AppError } from '../utils/AppError.js';
import { assertValidUuid } from '../utils/crudFactory.js';
import { logActivity } from './activityService.js';
import { sanitizeUser } from './authService.js';

export async function getBusinessById(businessId) {
  const business = await prisma.business.findUnique({ where: { id: businessId } });
  if (!business) {
    throw new AppError('Business not found', 404, 'NOT_FOUND');
  }
  return business;
}

export async function updateBusinessById(businessId, updates, actorId) {
  const existing = await getBusinessById(businessId);

  const data = {};
  if (updates.name !== undefined) data.name = updates.name;
  if (updates.branchCity !== undefined) data.branchCity = updates.branchCity;
  if (updates.address !== undefined) data.address = updates.address;
  if (updates.gstin !== undefined) data.gstin = updates.gstin;
  if (updates.phone !== undefined) data.phone = updates.phone;
  if (updates.email !== undefined) data.email = updates.email.toLowerCase();
  if (updates.dailyCapacityGuests !== undefined) {
    data.dailyCapacityGuests = updates.dailyCapacityGuests;
  }
  if (updates.preferences !== undefined) {
    data.preferences = { ...(existing.preferences || {}), ...updates.preferences };
  }
  if (updates.notifications !== undefined) {
    data.notifications = { ...(existing.notifications || {}), ...updates.notifications };
  }

  const updated = await prisma.business.update({
    where: { id: businessId },
    data,
  });

  await logActivity({
    businessId,
    actorId,
    action: 'business.updated',
    entityType: 'Business',
    entityId: updated.id,
    summary: `Updated business profile & preferences for ${updated.name}`,
  });
  return updated;
}

export async function listBusinessStaff(businessId, query = {}) {
  const where = { businessId };
  if (query.role && query.role !== 'all') {
    where.role = query.role;
  }
  if (query.activeOnly === 'true') {
    where.isActive = true;
  }

  let users = await prisma.user.findMany({
    where,
    orderBy: { createdAt: 'desc' },
  });

  if (query.availability && query.availability !== 'all') {
    users = users.filter((u) => (u.availability?.status || 'available') === query.availability);
  }

  if (query.search && query.search.trim()) {
    const q = query.search.trim().toLowerCase();
    users = users.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.shift || '').toLowerCase().includes(q) ||
        (u.workCategories || []).some((cat) => cat.toLowerCase().includes(q))
    );
  }

  return users.map(sanitizeUser);
}

export async function createStaffMember(businessId, payload, actorId) {
  const normalizedEmail = payload.email.toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (existing) {
    throw new AppError('Email is already registered', 409, 'EMAIL_EXISTS');
  }

  const adminClient = getSupabaseAdminClient();
  const { data: authData, error: authError } = await adminClient.auth.admin.createUser({
    email: normalizedEmail,
    password: payload.password,
    email_confirm: true,
    user_metadata: { name: payload.name },
    app_metadata: { role: payload.role, businessId },
  });

  if (authError || !authData?.user) {
    const msg = String(authError?.message || '').toLowerCase();
    if (msg.includes('already') || msg.includes('exists') || msg.includes('registered')) {
      throw new AppError('Email is already registered', 409, 'EMAIL_EXISTS');
    }
    throw new AppError(
      authError?.message || 'Unable to create Supabase Auth user',
      502,
      'SUPABASE_AUTH_ERROR'
    );
  }

  let staff;
  try {
    staff = await prisma.user.create({
      data: {
        businessId,
        supabaseUserId: authData.user.id,
        name: payload.name,
        email: normalizedEmail,
        passwordHash: null,
        role: payload.role,
        phone: payload.phone || '',
        shift: payload.shift || 'Day',
        workCategories: payload.workCategories || [],
        availability: payload.availability || { status: 'available', unavailableDates: [], notes: '' },
      },
    });
  } catch (err) {
    await adminClient.auth.admin.deleteUser(authData.user.id).catch(() => {});
    throw err;
  }

  await logActivity({
    businessId,
    actorId,
    action: 'staff.created',
    entityType: 'User',
    entityId: staff.id,
    summary: `Added staff member ${staff.name} (${staff.role})`,
  });

  return sanitizeUser(staff);
}

export async function updateStaffMember(businessId, staffId, updates, actorId) {
  assertValidUuid(staffId, 'Staff ID');
  const staff = await prisma.user.findFirst({ where: { id: staffId, businessId } });
  if (!staff) {
    throw new AppError('Staff member not found', 404, 'NOT_FOUND');
  }

  const isRoleOrActiveChange = updates.role !== undefined || updates.isActive !== undefined;
  if (isRoleOrActiveChange && String(staffId) === String(actorId)) {
    throw new AppError(
      'Owners cannot change their own role or deactivate themselves',
      400,
      'SELF_MODIFICATION_BLOCKED'
    );
  }
  if (isRoleOrActiveChange && staff.role === 'owner') {
    throw new AppError('Owner account role/status cannot be modified here', 403, 'FORBIDDEN');
  }

  const data = {};
  if (updates.role !== undefined) data.role = updates.role;
  if (updates.isActive !== undefined) data.isActive = updates.isActive;
  if (updates.shift !== undefined) data.shift = updates.shift;
  if (updates.phone !== undefined) data.phone = updates.phone;
  if (updates.workCategories !== undefined) data.workCategories = updates.workCategories;
  if (updates.availability !== undefined) {
    data.availability = {
      status: updates.availability.status ?? staff.availability?.status ?? 'available',
      unavailableDates:
        updates.availability.unavailableDates ?? staff.availability?.unavailableDates ?? [],
      notes: updates.availability.notes ?? staff.availability?.notes ?? '',
    };
  }

  const updated = await prisma.user.update({
    where: { id: staff.id },
    data,
  });

  if (isRoleOrActiveChange && updated.supabaseUserId) {
    try {
      const adminClient = getSupabaseAdminClient();
      await adminClient.auth.admin.updateUserById(updated.supabaseUserId, {
        app_metadata: {
          role: updated.role,
          businessId,
          appUserId: updated.id,
        },
        ban_duration: updated.isActive ? 'none' : '876000h',
      });
    } catch {
      // PostgreSQL remains authoritative in authenticate middleware
    }
  }

  await logActivity({
    businessId,
    actorId,
    action: 'staff.updated',
    entityType: 'User',
    entityId: updated.id,
    summary: `Updated staff profile ${updated.name}`,
  });

  return sanitizeUser(updated);
}

export async function updateStaffOperationalProfile(businessId, staffId, updates, actorId) {
  assertValidUuid(staffId, 'Staff ID');
  const staff = await prisma.user.findFirst({ where: { id: staffId, businessId } });
  if (!staff) {
    throw new AppError('Staff member not found', 404, 'NOT_FOUND');
  }

  const data = {};
  if (updates.shift !== undefined) data.shift = updates.shift;
  if (updates.phone !== undefined) data.phone = updates.phone;
  if (updates.workCategories !== undefined) data.workCategories = updates.workCategories;
  if (updates.availability !== undefined) {
    data.availability = {
      status: updates.availability.status ?? staff.availability?.status ?? 'available',
      unavailableDates:
        updates.availability.unavailableDates ?? staff.availability?.unavailableDates ?? [],
      notes: updates.availability.notes ?? staff.availability?.notes ?? '',
    };
  }

  const updated = await prisma.user.update({
    where: { id: staff.id },
    data,
  });

  await logActivity({
    businessId,
    actorId,
    action: 'staff.profile_updated',
    entityType: 'User',
    entityId: updated.id,
    summary: `Updated skills/availability for ${updated.name}`,
  });

  return sanitizeUser(updated);
}

export async function listStaffInvitations(businessId) {
  return prisma.staffInvitation.findMany({
    where: { businessId },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      businessId: true,
      email: true,
      name: true,
      role: true,
      phone: true,
      shift: true,
      invitedBy: true,
      expiresAt: true,
      acceptedAt: true,
      status: true,
      createdAt: true,
      updatedAt: true,
    },
  });
}

export async function createStaffInvitation(businessId, payload, actorId) {
  const email = payload.email.toLowerCase();
  const existingUser = await prisma.user.findUnique({ where: { email } });
  if (existingUser) {
    throw new AppError('A user with this email already exists', 409, 'EMAIL_EXISTS');
  }

  const rawToken = crypto.randomBytes(24).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);

  const invitation = await prisma.$transaction(async (tx) => {
    await tx.staffInvitation.updateMany({
      where: { businessId, email, status: 'pending' },
      data: { status: 'revoked' },
    });

    const created = await tx.staffInvitation.create({
      data: {
        businessId,
        email,
        name: payload.name,
        role: payload.role,
        phone: payload.phone || '',
        shift: payload.shift || 'Day',
        tokenHash,
        invitedBy: actorId,
        expiresAt,
      },
    });

    await logActivity(
      {
        businessId,
        actorId,
        action: 'staff.invited',
        entityType: 'StaffInvitation',
        entityId: created.id,
        summary: `Invited ${created.email} as ${created.role}`,
      },
      tx
    );

    return created;
  });

  return {
    invitation: {
      id: invitation.id,
      email: invitation.email,
      name: invitation.name,
      role: invitation.role,
      status: invitation.status,
      expiresAt: invitation.expiresAt,
    },
    inviteToken: rawToken,
  };
}
