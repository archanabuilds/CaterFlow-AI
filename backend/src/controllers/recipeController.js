import { calculateOrderIngredients } from '../services/ingredientCalculationService.js';
import * as recipeService from '../services/recipeService.js';
import { asyncHandler, sendSuccess } from '../utils/apiResponse.js';

export const list = asyncHandler(async (req, res) => {
  const recipes = await recipeService.listRecipes(req.businessId, req.query);
  return sendSuccess(res, recipes);
});

export const getOne = asyncHandler(async (req, res) => {
  const recipe = await recipeService.getRecipe(req.businessId, req.params.id);
  return sendSuccess(res, recipe);
});

export const create = asyncHandler(async (req, res) => {
  const created = await recipeService.createRecipe(req.businessId, req.body, req.user.id);
  return sendSuccess(res, created, { statusCode: 201, message: 'Recipe created' });
});

export const update = asyncHandler(async (req, res) => {
  const updated = await recipeService.updateRecipe(
    req.businessId,
    req.params.id,
    req.body,
    req.user.id
  );
  return sendSuccess(res, updated, { message: 'Recipe updated' });
});

export const decideApproval = asyncHandler(async (req, res) => {
  const updated = await recipeService.decideRecipeApproval(
    req.businessId,
    req.params.id,
    req.body,
    req.user.id
  );
  return sendSuccess(res, updated, { message: `Recipe marked ${req.body.approvalStatus}` });
});

export const calculateIngredients = asyncHandler(async (req, res) => {
  const result = await calculateOrderIngredients({
    businessId: req.businessId,
    orderId: req.body.orderId,
    guestCount: req.body.guestCount,
    selectedMenu: req.body.selectedMenu,
  });
  return sendSuccess(res, result);
});
