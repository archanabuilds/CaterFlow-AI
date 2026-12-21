import { Router } from 'express';
import { requireDatabaseConnection } from '../config/db.js';
import { getNodeEnv } from '../config/env.js';
import * as authController from '../controllers/authController.js';
import { DEMO_CREDENTIALS } from '../demo/demoData.js';
import demoRouter from '../demo/demoRouter.js';
import { AppError } from '../utils/AppError.js';
import agentRoutes from './agentRoutes.js';
import authRoutes from './authRoutes.js';
import businessRoutes from './businessRoutes.js';
import customerRoutes from './customerRoutes.js';
import discountRoutes from './discountRoutes.js';
import eventRoutes from './eventRoutes.js';
import healthRoutes from './healthRoutes.js';
import inventoryRoutes from './inventoryRoutes.js';
import menuRoutes from './menuRoutes.js';
import orderRoutes from './orderRoutes.js';
import packageRoutes from './packageRoutes.js';
import publicRoutes from './publicRoutes.js';
import purchaseRoutes from './purchaseRoutes.js';
import recipeRoutes from './recipeRoutes.js';
import reportRoutes from './reportRoutes.js';
import supplierRoutes from './supplierRoutes.js';
import taskRoutes from './taskRoutes.js';

const router = Router();

router.use('/health', healthRoutes);

// Public auth-config, demo-config & logout work in both demo and database modes
router.get('/auth/config', authController.getPublicAuthConfig);
router.get('/auth/demo-config', authController.getDemoConfig);
router.post('/auth/logout', authController.logout);

// Explicitly refuse demo authentication in production even on standard login
router.post('/auth/login', (req, _res, next) => {
  if (
    getNodeEnv() === 'production' &&
    String(req.body?.email || '').trim().toLowerCase() === DEMO_CREDENTIALS.email
  ) {
    return next(
      new AppError('Demo authentication is strictly disabled in production.', 403, 'DEMO_MODE_DISABLED')
    );
  }
  return next();
});

// Temporary development-only demo router (immediately skips when !isDemoMode())
router.use(demoRouter);

// If demoRouter did not handle /auth/demo-login, demo mode is disabled
router.post('/auth/demo-login', authController.demoLoginDisabled);

const databaseRequiredPrefixes = [
  '/auth',
  '/business',
  '/customers',
  '/orders',
  '/menu',
  '/recipes',
  '/inventory',
  '/suppliers',
  '/purchases',
  '/tasks',
  '/events',
  '/reports',
  '/agent',
  '/packages',
  '/discounts',
  '/public',
];
router.use(databaseRequiredPrefixes, requireDatabaseConnection);

router.use('/public', publicRoutes);
router.use('/discounts', discountRoutes);
router.use('/auth', authRoutes);
router.use('/business', businessRoutes);
router.use('/customers', customerRoutes);
router.use('/orders', orderRoutes);
router.use('/menu', menuRoutes);
router.use('/packages', packageRoutes);
router.use('/recipes', recipeRoutes);
router.use('/inventory', inventoryRoutes);
router.use('/suppliers', supplierRoutes);
router.use('/purchases', purchaseRoutes);
router.use('/tasks', taskRoutes);
router.use('/events', eventRoutes);
router.use('/reports', reportRoutes);
router.use('/agent', agentRoutes);

export default router;
