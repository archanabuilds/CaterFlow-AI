import { Router } from 'express';
import * as catalogueController from '../controllers/catalogueController.js';
import * as menuController from '../controllers/menuController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  foodCategoriesSchema,
  menuArchiveSchema,
  menuItemSchema,
  menuVisibilitySchema,
} from '../validators/schemas.js';

const router = Router();

router.use(authenticate);
router.get('/categories', authorize('owner', 'manager', 'kitchen_staff'), catalogueController.getAdminCategories);
router.put(
  '/categories',
  authorize('owner', 'manager'),
  validateBody(foodCategoriesSchema),
  catalogueController.updateAdminCategories
);
router.get('/', authorize('owner', 'manager', 'kitchen_staff'), menuController.list);
router.get('/:id', authorize('owner', 'manager', 'kitchen_staff'), menuController.getOne);
router.post('/', authorize('owner', 'manager'), validateBody(menuItemSchema), menuController.create);
router.put('/:id', authorize('owner', 'manager'), validateBody(menuItemSchema.partial()), menuController.update);
router.patch('/:id/archive', authorize('owner', 'manager'), validateBody(menuArchiveSchema), menuController.setArchiveState);
router.patch(
  '/:id/visibility',
  authorize('owner', 'manager'),
  validateBody(menuVisibilitySchema),
  catalogueController.updateMenuVisibility
);
router.delete('/:id', authorize('owner'), menuController.archive);

export default router;
