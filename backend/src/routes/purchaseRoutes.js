import { Router } from 'express';
import * as procurementController from '../controllers/procurementController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  purchaseApprovalSchema,
  purchaseReceiveSchema,
  purchaseRequestSchema,
} from '../validators/schemas.js';

const router = Router();

router.use(authenticate);
router.get('/', authorize('owner', 'manager', 'inventory_staff'), procurementController.list);
router.get('/history', authorize('owner', 'manager', 'inventory_staff'), procurementController.history);
router.get('/:id', authorize('owner', 'manager', 'inventory_staff'), procurementController.getOne);
router.post('/', authorize('owner', 'manager', 'inventory_staff'), validateBody(purchaseRequestSchema), procurementController.create);
router.patch('/:id/submit', authorize('owner', 'manager', 'inventory_staff'), procurementController.submit);
router.patch('/:id/approval', authorize('owner'), validateBody(purchaseApprovalSchema), procurementController.decideApproval);
router.patch('/:id/order', authorize('owner', 'manager', 'inventory_staff'), procurementController.markOrdered);
router.patch('/:id/cancel', authorize('owner', 'manager', 'inventory_staff'), procurementController.cancel);
router.post('/:id/receive', authorize('owner', 'manager', 'inventory_staff'), validateBody(purchaseReceiveSchema), procurementController.receiveGoods);

export default router;
