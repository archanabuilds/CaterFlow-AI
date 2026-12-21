import { Router } from 'express';
import * as businessController from '../controllers/businessController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  businessUpdateSchema,
  staffCreateSchema,
  staffInviteSchema,
  staffProfileUpdateSchema,
  staffUpdateSchema,
} from '../validators/schemas.js';

const router = Router();

router.use(authenticate);

router.get('/', authorize('owner', 'manager'), businessController.getBusiness);
router.put('/', authorize('owner'), validateBody(businessUpdateSchema), businessController.updateBusiness);

router.get('/staff', authorize('owner', 'manager'), businessController.getStaff);
router.post('/staff', authorize('owner'), validateBody(staffCreateSchema), businessController.addStaff);
router.patch('/staff/:id', authorize('owner'), validateBody(staffUpdateSchema), businessController.updateStaff);
router.put(
  '/staff/:id/profile',
  authorize('owner', 'manager'),
  validateBody(staffProfileUpdateSchema),
  businessController.updateStaffProfile
);

router.get('/invitations', authorize('owner'), businessController.getInvitations);
router.post('/invitations', authorize('owner'), validateBody(staffInviteSchema), businessController.createInvitation);

export default router;
