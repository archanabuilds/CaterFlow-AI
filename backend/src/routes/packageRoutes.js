import { Router } from 'express';
import * as catalogueController from '../controllers/catalogueController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  cateringPackageItemsReplaceSchema,
  cateringPackageSchema,
  cateringPackageStatusSchema,
  packageItemInputSchema,
} from '../validators/schemas.js';

const router = Router();

router.use(authenticate);
router.get('/', authorize('owner', 'manager', 'kitchen_staff'), catalogueController.listPackages);
router.get('/:id', authorize('owner', 'manager', 'kitchen_staff'), catalogueController.getPackage);
router.post(
  '/',
  authorize('owner', 'manager'),
  validateBody(cateringPackageSchema),
  catalogueController.createPackage
);
router.put(
  '/:id',
  authorize('owner', 'manager'),
  validateBody(cateringPackageSchema.partial()),
  catalogueController.updatePackage
);
router.patch(
  '/:id/status',
  authorize('owner', 'manager'),
  validateBody(cateringPackageStatusSchema),
  catalogueController.setPackageStatus
);
router.put(
  '/:id/items',
  authorize('owner', 'manager'),
  validateBody(cateringPackageItemsReplaceSchema),
  catalogueController.replacePackageItems
);
router.post(
  '/:id/items',
  authorize('owner', 'manager'),
  validateBody(packageItemInputSchema),
  catalogueController.addPackageItem
);
router.delete(
  '/:id/items/:menuItemId',
  authorize('owner', 'manager'),
  catalogueController.removePackageItem
);

export default router;
