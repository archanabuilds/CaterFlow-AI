import { Router } from 'express';
import { createScopedCrudControllers } from '../controllers/resourceControllerFactory.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { supplierSchema } from '../validators/schemas.js';

const router = Router();
const controller = createScopedCrudControllers('supplier', 'Supplier');

router.use(authenticate);
router.get('/', authorize('owner', 'manager', 'inventory_staff'), controller.list);
router.post('/', authorize('owner', 'manager', 'inventory_staff'), validateBody(supplierSchema), controller.create);
router.put('/:id', authorize('owner', 'manager', 'inventory_staff'), validateBody(supplierSchema.partial()), controller.update);
router.delete('/:id', authorize('owner'), controller.remove);

export default router;
