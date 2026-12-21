import * as menuService from '../services/menuService.js';
import { asyncHandler, sendSuccess } from '../utils/apiResponse.js';

export const list = asyncHandler(async (req, res) => {
  const items = await menuService.listMenuItems(req.businessId, req.query);
  return sendSuccess(res, items);
});

export const getOne = asyncHandler(async (req, res) => {
  const item = await menuService.getMenuItem(req.businessId, req.params.id);
  return sendSuccess(res, item);
});

export const create = asyncHandler(async (req, res) => {
  const created = await menuService.createMenuItem(req.businessId, req.body, req.user.id);
  return sendSuccess(res, created, { statusCode: 201, message: 'Menu item created' });
});

export const update = asyncHandler(async (req, res) => {
  const updated = await menuService.updateMenuItem(
    req.businessId,
    req.params.id,
    req.body,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Menu item updated' });
});

export const setArchiveState = asyncHandler(async (req, res) => {
  const updated = await menuService.setMenuItemArchived(
    req.businessId,
    req.params.id,
    req.body.isArchived,
    req.user.id
  );
  return sendSuccess(res, updated, {
    message: req.body.isArchived ? 'Menu item archived' : 'Menu item restored',
  });
});

export const archive = asyncHandler(async (req, res) => {
  const updated = await menuService.setMenuItemArchived(
    req.businessId,
    req.params.id,
    true,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Menu item archived' });
});
