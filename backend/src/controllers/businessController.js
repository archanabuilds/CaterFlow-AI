import {
  createStaffInvitation,
  createStaffMember,
  getBusinessById,
  listBusinessStaff,
  listStaffInvitations,
  updateBusinessById,
  updateStaffMember,
  updateStaffOperationalProfile,
} from '../services/businessService.js';
import { asyncHandler, sendSuccess } from '../utils/apiResponse.js';

export const getBusiness = asyncHandler(async (req, res) => {
  const business = await getBusinessById(req.businessId);
  return sendSuccess(res, business);
});

export const updateBusiness = asyncHandler(async (req, res) => {
  const updated = await updateBusinessById(req.businessId, req.body, req.user.id);
  return sendSuccess(res, updated, { message: 'Business settings updated' });
});

export const getStaff = asyncHandler(async (req, res) => {
  const staff = await listBusinessStaff(req.businessId, req.query);
  return sendSuccess(res, staff);
});

export const addStaff = asyncHandler(async (req, res) => {
  const created = await createStaffMember(req.businessId, req.body, req.user.id);
  return sendSuccess(res, created, { statusCode: 201, message: 'Staff member created' });
});

export const updateStaff = asyncHandler(async (req, res) => {
  const updated = await updateStaffMember(
    req.businessId,
    req.params.id,
    req.body,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Staff member updated' });
});

export const updateStaffProfile = asyncHandler(async (req, res) => {
  const updated = await updateStaffOperationalProfile(
    req.businessId,
    req.params.id,
    req.body,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Staff profile updated' });
});

export const getInvitations = asyncHandler(async (req, res) => {
  const invitations = await listStaffInvitations(req.businessId);
  return sendSuccess(res, invitations);
});

export const createInvitation = asyncHandler(async (req, res) => {
  const result = await createStaffInvitation(req.businessId, req.body, req.user.id);
  return sendSuccess(res, result, { statusCode: 201, message: 'Staff invitation created' });
});
