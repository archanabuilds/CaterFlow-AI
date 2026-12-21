import { Router } from 'express';
import * as reportController from '../controllers/reportController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validateQuery } from '../middleware/validate.js';
import { reportFilterQuerySchema } from '../validators/schemas.js';

const router = Router();
const filterQuery = validateQuery(reportFilterQuerySchema);

router.use(authenticate);

// Role-scoped live dashboard
router.get(
  '/dashboard',
  authorize('owner', 'manager', 'kitchen_staff', 'inventory_staff'),
  filterQuery,
  reportController.getDashboard
);

// Legacy operations summary & activity log
router.get('/summary', authorize('owner', 'manager'), reportController.getSummaryReport);
router.get('/activity', authorize('owner', 'manager'), reportController.getActivityLog);

// Phase 9 Business & Operations Reports
router.get('/daily', authorize('owner', 'manager'), filterQuery, reportController.getDailyReport);
router.get('/weekly', authorize('owner', 'manager'), filterQuery, reportController.getWeeklyReport);
router.get('/monthly', authorize('owner', 'manager'), filterQuery, reportController.getMonthlyReport);
router.get('/event-costs', authorize('owner', 'manager'), filterQuery, reportController.getEventCostReport);
router.get('/ingredient-usage', authorize('owner', 'manager'), filterQuery, reportController.getIngredientUsageReport);
router.get('/wastage', authorize('owner', 'manager'), filterQuery, reportController.getWastageReport);
router.get('/procurement-spending', authorize('owner', 'manager'), filterQuery, reportController.getProcurementSpendingReport);
router.get(
  '/task-completion',
  authorize('owner', 'manager', 'kitchen_staff'),
  filterQuery,
  reportController.getTaskCompletionReport
);
router.get('/payments', authorize('owner', 'manager'), filterQuery, reportController.getPaymentStatusReport);

// Exports & Printable views
router.get('/export/orders.csv', authorize('owner', 'manager'), filterQuery, reportController.exportOrdersCsv);
router.get(
  '/export/inventory.csv',
  authorize('owner', 'manager', 'inventory_staff'),
  reportController.exportInventoryCsv
);
router.get('/printable/events', authorize('owner', 'manager'), filterQuery, reportController.getPrintableEventReport);
router.get('/printable/events/:id', authorize('owner', 'manager'), filterQuery, reportController.getPrintableEventReport);
router.get(
  '/printable/purchases/:id',
  authorize('owner', 'manager', 'inventory_staff'),
  reportController.getPrintablePurchaseRequest
);

export default router;
