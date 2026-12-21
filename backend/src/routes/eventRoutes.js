import { Router } from 'express';
import * as eventController from '../controllers/eventController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { eventSchema, generateEventTasksSchema } from '../validators/schemas.js';

const router = Router();

router.use(authenticate);
router.get('/', authorize('owner', 'manager', 'kitchen_staff'), eventController.listEvents);
router.get('/:id', authorize('owner', 'manager', 'kitchen_staff'), eventController.getEvent);
router.post('/', authorize('owner', 'manager'), validateBody(eventSchema), eventController.createEvent);
router.put('/:id', authorize('owner', 'manager'), validateBody(eventSchema.partial()), eventController.updateEvent);
router.post('/:id/generate-tasks', authorize('owner', 'manager'), validateBody(generateEventTasksSchema), eventController.generateTasks);
router.delete('/:id', authorize('owner'), eventController.removeEvent);

export default router;
