import { Router } from 'express';
import * as customerOrderController from '../controllers/customerOrderController.js';
import * as discountController from '../controllers/discountController.js';
import * as orderController from '../controllers/orderController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  calculateIngredientsSchema,
  orderDiscountOverrideSchema,
  orderEnquiryActionSchema,
  orderPaymentSchema,
  orderSchema,
  orderStatusSchema,
} from '../validators/schemas.js';

const router = Router();

router.use(authenticate);
router.get('/', authorize('owner', 'manager'), orderController.list);
router.get('/:id', authorize('owner', 'manager'), orderController.getOne);
router.post('/', authorize('owner', 'manager'), validateBody(orderSchema), orderController.create);
router.put('/:id', authorize('owner', 'manager'), validateBody(orderSchema.partial()), orderController.update);
router.patch('/:id/status', authorize('owner', 'manager'), validateBody(orderStatusSchema), orderController.updateStatus);
router.post('/:id/cancel', authorize('owner', 'manager'), orderController.cancel);
router.patch('/:id/payment', authorize('owner', 'manager'), validateBody(orderPaymentSchema), orderController.updatePayment);
router.patch('/:id/discount-override', authorize('owner', 'manager'), validateBody(orderDiscountOverrideSchema), discountController.overrideOrderDiscount);
router.patch('/:id/enquiry-action', authorize('owner', 'manager'), validateBody(orderEnquiryActionSchema), customerOrderController.enquiryAdminAction);
router.post('/:id/calculate-ingredients', authorize('owner', 'manager'), validateBody(calculateIngredientsSchema), orderController.calculateIngredients);

export default router;
