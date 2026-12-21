import { Router } from 'express';
import * as inventoryController from '../controllers/inventoryController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { ingredientSchema, stockAdjustSchema } from '../validators/schemas.js';

const router = Router();

router.use(authenticate);
router.get('/', authorize('owner', 'manager', 'inventory_staff'), inventoryController.list);
router.get('/low-stock', authorize('owner', 'manager', 'inventory_staff'), inventoryController.listLowStock);
router.get('/transactions', authorize('owner', 'manager', 'inventory_staff'), inventoryController.listTransactions);
router.post('/', authorize('owner', 'manager', 'inventory_staff'), validateBody(ingredientSchema), inventoryController.create);
router.put('/:id', authorize('owner', 'manager', 'inventory_staff'), validateBody(ingredientSchema.partial()), inventoryController.update);
router.post('/:id/adjust', authorize('owner', 'manager', 'inventory_staff'), validateBody(stockAdjustSchema), inventoryController.adjustStock);
router.post('/check-order/:orderId', authorize('owner', 'manager', 'inventory_staff'), inventoryController.checkOrderRequirements);
router.post('/reserve-order/:orderId', authorize('owner', 'manager', 'inventory_staff'), inventoryController.reserveOrderStock);

export default router;
