import { Router } from 'express';
import * as authController from '../controllers/authController.js';
import { authenticate } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  acceptInviteSchema,
  loginSchema,
  registerSchema,
} from '../validators/schemas.js';

const router = Router();

router.get('/config', authController.getPublicAuthConfig);
router.get('/demo-config', authController.getDemoConfig);
router.post('/demo-login', authController.demoLoginDisabled);
router.post('/register', validateBody(registerSchema), authController.register);
router.post('/login', validateBody(loginSchema), authController.login);
router.post('/accept-invite', validateBody(acceptInviteSchema), authController.acceptInvite);
router.post('/logout', authController.logout);
router.get('/me', authenticate, authController.me);

export default router;
