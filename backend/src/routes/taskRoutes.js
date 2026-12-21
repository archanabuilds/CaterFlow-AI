import { Router } from 'express';
import * as taskController from '../controllers/taskController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  prepTaskTemplateSchema,
  staffTaskSchema,
  staffTaskUpdateSchema,
  taskAssignSchema,
  taskStatusSchema,
} from '../validators/schemas.js';

const router = Router();

router.use(authenticate);

// Configurable Prep Task Templates (must come before /:id routes)
router.get('/templates', authorize('owner', 'manager'), taskController.listTemplates);
router.post('/templates', authorize('owner', 'manager'), validateBody(prepTaskTemplateSchema), taskController.createTemplate);
router.put('/templates/:id', authorize('owner', 'manager'), validateBody(prepTaskTemplateSchema.partial()), taskController.updateTemplate);
router.delete('/templates/:id', authorize('owner', 'manager'), taskController.deleteTemplate);

// Task queries
router.get('/', authorize('owner', 'manager', 'kitchen_staff'), taskController.listTasks);
router.get('/assigned', authorize('owner', 'manager', 'kitchen_staff'), taskController.listAssigned);
router.get('/overdue', authorize('owner', 'manager', 'kitchen_staff'), taskController.listOverdue);

// Task mutations
router.post('/', authorize('owner', 'manager'), validateBody(staffTaskSchema), taskController.createTask);
router.put('/:id', authorize('owner', 'manager'), validateBody(staffTaskUpdateSchema), taskController.updateTask);
router.patch('/:id/assign', authorize('owner', 'manager'), validateBody(taskAssignSchema), taskController.assignTask);
router.patch('/:id/status', authorize('owner', 'manager', 'kitchen_staff'), validateBody(taskStatusSchema), taskController.updateTaskStatus);
router.post('/:id/complete', authorize('owner', 'manager', 'kitchen_staff'), taskController.completeTask);
router.delete('/:id', authorize('owner'), taskController.removeTask);

export default router;
