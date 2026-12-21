import { Router } from 'express';
import * as discountController from '../controllers/discountController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  bulkDiscountPreviewSchema,
  bulkDiscountRuleSchema,
  bulkDiscountRuleUpdateSchema,
  bulkDiscountStatusSchema,
} from '../validators/schemas.js';

const router = Router();

router.use(authenticate);

router.get('/', authorize('owner', 'manager'), discountController.listRules);
router.post(
  '/',
  authorize('owner', 'manager'),
  validateBody(bulkDiscountRuleSchema),
  discountController.createRule
);
router.put(
  '/:id',
  authorize('owner', 'manager'),
  validateBody(bulkDiscountRuleUpdateSchema),
  discountController.updateRule
);
router.patch(
  '/:id/status',
  authorize('owner', 'manager'),
  validateBody(bulkDiscountStatusSchema),
  discountController.setRuleStatus
);
router.delete('/:id', authorize('owner', 'manager'), discountController.deleteRule);
router.post(
  '/preview',
  authorize('owner', 'manager'),
  validateBody(bulkDiscountPreviewSchema),
  discountController.previewDiscount
);

export default router;
