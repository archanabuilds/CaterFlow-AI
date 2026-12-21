import { Router } from 'express';
import * as recipeController from '../controllers/recipeController.js';
import { createScopedCrudControllers } from '../controllers/resourceControllerFactory.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  calculateIngredientsSchema,
  recipeApprovalSchema,
  recipeSchema,
} from '../validators/schemas.js';

const router = Router();
const controller = createScopedCrudControllers('recipe', 'Recipe');

router.use(authenticate);
router.get('/', authorize('owner', 'manager', 'kitchen_staff'), recipeController.list);
router.get('/:id', authorize('owner', 'manager', 'kitchen_staff'), recipeController.getOne);
router.post('/', authorize('owner', 'manager'), validateBody(recipeSchema), recipeController.create);
router.put('/:id', authorize('owner', 'manager'), validateBody(recipeSchema.partial()), recipeController.update);
router.patch('/:id/approval', authorize('owner', 'manager'), validateBody(recipeApprovalSchema), recipeController.decideApproval);
router.post('/calculate-ingredients', authorize('owner', 'manager', 'kitchen_staff'), validateBody(calculateIngredientsSchema), recipeController.calculateIngredients);
router.delete('/:id', authorize('owner'), controller.remove);

export default router;
