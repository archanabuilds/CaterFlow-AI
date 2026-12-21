import { Router } from 'express';
import { createScopedCrudControllers } from '../controllers/resourceControllerFactory.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { customerSchema } from '../validators/schemas.js';

const router = Router();
const controller = createScopedCrudControllers('customer', 'Customer');

router.use(authenticate);
router.get('/', authorize('owner', 'manager'), controller.list);
router.get('/:id', authorize('owner', 'manager'), controller.getOne);
router.post('/', authorize('owner', 'manager'), validateBody(customerSchema), controller.create);
router.put('/:id', authorize('owner', 'manager'), validateBody(customerSchema.partial()), controller.update);
router.delete('/:id', authorize('owner'), controller.remove);

export default router;
