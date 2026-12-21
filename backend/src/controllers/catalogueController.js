import * as catalogueService from '../services/catalogueService.js';
import { asyncHandler, sendSuccess } from '../utils/apiResponse.js';

// Public customer-safe endpoints (no authentication required)
export const getPublicStorefront = asyncHandler(async (req, res) => {
  const data = await catalogueService.getPublicStorefrontInfo(req.query);
  return sendSuccess(res, data);
});

export const listPublicPackages = asyncHandler(async (req, res) => {
  const data = await catalogueService.listPublicPackages(req.query);
  return sendSuccess(res, data);
});

export const getPublicPackage = asyncHandler(async (req, res) => {
  const data = await catalogueService.getPublicPackageDetails(req.params.id, req.query);
  return sendSuccess(res, data);
});

export const listPublicCatalogue = asyncHandler(async (req, res) => {
  const data = await catalogueService.listPublicFoodCatalogue(req.query);
  return sendSuccess(res, data);
});

export const listPublicCategories = asyncHandler(async (req, res) => {
  const data = await catalogueService.listPublicFoodCategories(req.query);
  return sendSuccess(res, data);
});

// Admin food category & visibility endpoints
export const getAdminCategories = asyncHandler(async (req, res) => {
  const data = await catalogueService.getAdminFoodCategories(req.businessId);
  return sendSuccess(res, data);
});

export const updateAdminCategories = asyncHandler(async (req, res) => {
  const data = await catalogueService.updateAdminFoodCategories(
    req.businessId,
    req.body.categories,
    req.user.id
  );
  return sendSuccess(res, data, { message: 'Food categories updated' });
});

export const updateMenuVisibility = asyncHandler(async (req, res) => {
  const updated = await catalogueService.updateMenuItemVisibility(
    req.businessId,
    req.params.id,
    req.body,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Menu visibility updated' });
});

// Admin Catering Package endpoints
export const listPackages = asyncHandler(async (req, res) => {
  const packages = await catalogueService.listAdminPackages(req.businessId, req.query);
  return sendSuccess(res, packages);
});

export const getPackage = asyncHandler(async (req, res) => {
  const pkg = await catalogueService.getAdminPackage(req.businessId, req.params.id);
  return sendSuccess(res, pkg);
});

export const createPackage = asyncHandler(async (req, res) => {
  const created = await catalogueService.createAdminPackage(req.businessId, req.body, req.user.id);
  return sendSuccess(res, created, { statusCode: 201, message: 'Catering package created' });
});

export const updatePackage = asyncHandler(async (req, res) => {
  const updated = await catalogueService.updateAdminPackage(
    req.businessId,
    req.params.id,
    req.body,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Catering package updated' });
});

export const setPackageStatus = asyncHandler(async (req, res) => {
  const updated = await catalogueService.setAdminPackageStatus(
    req.businessId,
    req.params.id,
    req.body,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Package status updated' });
});

export const replacePackageItems = asyncHandler(async (req, res) => {
  const updated = await catalogueService.replaceAdminPackageItems(
    req.businessId,
    req.params.id,
    req.body.items,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Package items updated' });
});

export const addPackageItem = asyncHandler(async (req, res) => {
  const updated = await catalogueService.addAdminPackageItem(
    req.businessId,
    req.params.id,
    req.body,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Item added to package' });
});

export const removePackageItem = asyncHandler(async (req, res) => {
  const updated = await catalogueService.removeAdminPackageItem(
    req.businessId,
    req.params.id,
    req.params.menuItemId,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Item removed from package' });
});
