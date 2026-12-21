import { Router } from 'express';
import { runAgentChat } from '../agent/agentService.js';
import { getRegisteredToolNames } from '../agent/agentTools.js';
import { isDemoMode } from '../config/env.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import * as catalogueController from '../controllers/catalogueController.js';
import * as customerOrderController from '../controllers/customerOrderController.js';
import * as discountController from '../controllers/discountController.js';
import agentRoutes from '../routes/agentRoutes.js';
import discountRoutes from '../routes/discountRoutes.js';
import packageRoutes from '../routes/packageRoutes.js';
import publicRoutes from '../routes/publicRoutes.js';
import reportRoutes from '../routes/reportRoutes.js';
import { getGroqStatus } from '../services/groqService.js';
import { asyncHandler, sendSuccess } from '../utils/apiResponse.js';
import { AUTH_COOKIE_NAME, getAuthCookieOptions } from '../utils/cookies.js';
import { extractIdempotencyKey, runIdempotentOperation } from '../utils/requestIdempotency.js';
import {
  agentChatSchema,
  approvalDecisionSchema,
  businessUpdateSchema,
  calculateIngredientsSchema,
  customerSchema,
  eventSchema,
  foodCategoriesSchema,
  generateEventTasksSchema,
  ingredientSchema,
  loginSchema,
  menuArchiveSchema,
  menuItemSchema,
  menuVisibilitySchema,
  orderDiscountOverrideSchema,
  orderEnquiryActionSchema,
  orderPaymentSchema,
  orderSchema,
  orderStatusSchema,
  prepTaskTemplateSchema,
  purchaseApprovalSchema,
  purchaseReceiveSchema,
  purchaseRequestSchema,
  recipeApprovalSchema,
  recipeSchema,
  staffCreateSchema,
  staffInviteSchema,
  staffProfileUpdateSchema,
  staffTaskSchema,
  staffTaskUpdateSchema,
  staffUpdateSchema,
  stockAdjustSchema,
  supplierSchema,
  taskAssignSchema,
  taskStatusSchema,
} from '../validators/schemas.js';
import * as demoRepo from './demoRepository.js';

function issueDemoCookie(res, user) {
  const token = demoRepo.createDemoSessionToken(user);
  res.cookie(AUTH_COOKIE_NAME, token, getAuthCookieOptions());
  return token;
}

const router = Router();

// Gate entire demo router strictly on non-production DEMO_MODE=true
router.use((_req, _res, next) => {
  if (!isDemoMode()) {
    return next('router');
  }
  return next();
});

// Auth routes in Demo Mode
router.post(
  '/auth/login',
  validateBody(loginSchema),
  asyncHandler(async (req, res) => {
    const { user, business } = await demoRepo.loginDemoUser(req.body);
    issueDemoCookie(res, user);
    return sendSuccess(res, { user, business, isDemoMode: true }, { message: '[DEMO] Signed in' });
  })
);

router.post(
  '/auth/demo-login',
  asyncHandler(async (req, res) => {
    const { user, business } = await demoRepo.loginPredefinedDemoOwner(req.body || {});
    issueDemoCookie(res, user);
    return sendSuccess(
      res,
      { user, business, isDemoMode: true },
      { message: '[DEMO] Signed in as Demo Owner' }
    );
  })
);

router.get(
  '/auth/me',
  authenticate,
  asyncHandler(async (req, res) => {
    const business = demoRepo.getDemoBusiness(req.businessId);
    return sendSuccess(res, {
      user: demoRepo.sanitizeDemoUser(req.user),
      business,
      isDemoMode: true,
    });
  })
);

// Business & Staff
router.get(
  '/business',
  authenticate,
  authorize('owner', 'manager'),
  asyncHandler(async (req, res) => {
    return sendSuccess(res, demoRepo.getDemoBusiness(req.businessId));
  })
);

router.put(
  '/business',
  authenticate,
  authorize('owner'),
  validateBody(businessUpdateSchema),
  asyncHandler(async (req, res) => {
    const updated = demoRepo.updateDemoBusiness(req.businessId, req.body, req.user.id);
    return sendSuccess(res, updated, { message: '[DEMO] Business settings updated' });
  })
);

router.get(
  '/business/staff',
  authenticate,
  authorize('owner', 'manager'),
  asyncHandler(async (req, res) => {
    return sendSuccess(res, demoRepo.listDemoStaff(req.businessId, req.query));
  })
);

router.post(
  '/business/staff',
  authenticate,
  authorize('owner'),
  validateBody(staffCreateSchema),
  asyncHandler(async (req, res) => {
    const created = await demoRepo.createDemoStaff(req.businessId, req.body, req.user.id);
    return sendSuccess(res, created, { statusCode: 201, message: '[DEMO] Staff member created' });
  })
);

router.patch(
  '/business/staff/:id',
  authenticate,
  authorize('owner'),
  validateBody(staffUpdateSchema),
  asyncHandler(async (req, res) => {
    const updated = demoRepo.updateDemoStaff(req.businessId, req.params.id, req.body, req.user.id, false);
    return sendSuccess(res, updated, { message: '[DEMO] Staff member updated' });
  })
);

router.put(
  '/business/staff/:id/profile',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(staffProfileUpdateSchema),
  asyncHandler(async (req, res) => {
    const updated = demoRepo.updateDemoStaff(req.businessId, req.params.id, req.body, req.user.id, true);
    return sendSuccess(res, updated, { message: '[DEMO] Staff profile updated' });
  })
);

router.get(
  '/business/invitations',
  authenticate,
  authorize('owner'),
  asyncHandler(async (req, res) => {
    return sendSuccess(res, demoRepo.listDemoInvitations(req.businessId));
  })
);

router.post(
  '/business/invitations',
  authenticate,
  authorize('owner'),
  validateBody(staffInviteSchema),
  asyncHandler(async (req, res) => {
    const result = demoRepo.createDemoInvitation(req.businessId, req.body, req.user.id);
    return sendSuccess(res, result, { statusCode: 201, message: '[DEMO] Invitation created' });
  })
);

// Customers
router.get(
  '/customers',
  authenticate,
  authorize('owner', 'manager'),
  asyncHandler(async (req, res) => sendSuccess(res, demoRepo.listDemoCollection('customers', req.businessId)))
);
router.post(
  '/customers',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(customerSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.createDemoRecord('customers', req.businessId, req.body), { statusCode: 201 })
  )
);
router.put(
  '/customers/:id',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(customerSchema.partial()),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.updateDemoRecord('customers', req.businessId, req.params.id, req.body, 'Customer'))
  )
);

// Suppliers
router.get(
  '/suppliers',
  authenticate,
  authorize('owner', 'manager', 'inventory_staff'),
  asyncHandler(async (req, res) => sendSuccess(res, demoRepo.listDemoCollection('suppliers', req.businessId)))
);
router.post(
  '/suppliers',
  authenticate,
  authorize('owner', 'manager', 'inventory_staff'),
  validateBody(supplierSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.createDemoRecord('suppliers', req.businessId, req.body), { statusCode: 201 })
  )
);

// Orders
router.get(
  '/orders',
  authenticate,
  authorize('owner', 'manager'),
  asyncHandler(async (req, res) => sendSuccess(res, demoRepo.listDemoOrders(req.businessId, req.query)))
);
router.get(
  '/orders/:id',
  authenticate,
  authorize('owner', 'manager'),
  asyncHandler(async (req, res) => sendSuccess(res, demoRepo.getDemoOrder(req.businessId, req.params.id)))
);
router.post(
  '/orders',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(orderSchema),
  asyncHandler(async (req, res) => {
    const idempotencyKey = extractIdempotencyKey(req, req.body?.idempotencyKey);
    const { idempotencyKey: _ignored, ...cleanBody } = req.body || {};
    const { result, replayed } = await runIdempotentOperation({
      businessId: req.businessId,
      scope: 'demo.order.create',
      idempotencyKey,
      payload: cleanBody,
      execute: () => demoRepo.createDemoOrder(req.businessId, cleanBody, req.user.id),
    });
    if (replayed) {
      res.setHeader('X-Idempotent-Replay', 'true');
    }
    return sendSuccess(res, result, { statusCode: replayed ? 200 : 201 });
  })
);
router.put(
  '/orders/:id',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(orderSchema.partial()),
  asyncHandler(async (req, res) => {
    const before = demoRepo.getDemoRecordById('orders', req.businessId, req.params.id, 'Order');
    const updated = demoRepo.updateDemoRecord('orders', req.businessId, req.params.id, req.body, 'Order');
    if (req.body?.quotation !== undefined && Number(req.body.quotation) !== Number(before.quotation)) {
      demoRepo.logDemoActivity({
        businessId: req.businessId,
        actorId: req.user.id,
        action: 'order.quotation_edited',
        entityType: 'Order',
        entityId: updated.id,
        summary: `Edited demo quotation on ${updated.orderNumber} from ₹${before.quotation} to ₹${updated.quotation}`,
      });
    }
    return sendSuccess(res, updated);
  })
);
router.patch(
  '/orders/:id/status',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(orderStatusSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(
      res,
      demoRepo.updateDemoOrderStatus(req.businessId, req.params.id, req.body.orderStatus, req.user.id, req.body.reason)
    )
  )
);
router.post(
  '/orders/:id/cancel',
  authenticate,
  authorize('owner', 'manager'),
  asyncHandler(async (req, res) =>
    sendSuccess(
      res,
      demoRepo.updateDemoOrderStatus(req.businessId, req.params.id, 'Cancelled', req.user.id, req.body?.reason)
    )
  )
);
router.patch(
  '/orders/:id/payment',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(orderPaymentSchema),
  asyncHandler(async (req, res) => {
    const order = demoRepo.getDemoRecordById('orders', req.businessId, req.params.id, 'Order');
    const adv = req.body.advancePayment !== undefined ? Number(req.body.advancePayment) : Number(order.advancePayment);
    const paymentStatus = req.body.paymentStatus || (adv <= 0 ? 'unpaid' : adv >= order.quotation ? 'paid' : 'partial');
    return sendSuccess(res, demoRepo.updateDemoRecord('orders', req.businessId, req.params.id, { advancePayment: adv, paymentStatus }, 'Order'));
  })
);
router.patch(
  '/orders/:id/discount-override',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(orderDiscountOverrideSchema),
  discountController.overrideOrderDiscount
);
router.patch(
  '/orders/:id/enquiry-action',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(orderEnquiryActionSchema),
  customerOrderController.enquiryAdminAction
);
router.post(
  '/orders/:id/calculate-ingredients',
  authenticate,
  authorize('owner', 'manager', 'kitchen_staff'),
  validateBody(calculateIngredientsSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(
      res,
      demoRepo.calculateDemoOrderIngredients({
        businessId: req.businessId,
        orderId: req.params.id,
        guestCount: req.body?.guestCount,
        selectedMenu: req.body?.selectedMenu,
      })
    )
  )
);

// Menu, Categories, Packages, Public Customer Portal & Recipes
router.get(
  '/menu/categories',
  authenticate,
  authorize('owner', 'manager', 'kitchen_staff'),
  catalogueController.getAdminCategories
);
router.put(
  '/menu/categories',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(foodCategoriesSchema),
  catalogueController.updateAdminCategories
);
router.patch(
  '/menu/:id/visibility',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(menuVisibilitySchema),
  catalogueController.updateMenuVisibility
);
router.use('/packages', packageRoutes);
router.use('/discounts', discountRoutes);
router.use('/public', publicRoutes);

router.get(
  '/menu',
  authenticate,
  authorize('owner', 'manager', 'kitchen_staff'),
  asyncHandler(async (req, res) => sendSuccess(res, demoRepo.listDemoMenuItems(req.businessId, req.query)))
);
router.post(
  '/menu',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(menuItemSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.createDemoRecord('menuItems', req.businessId, req.body), { statusCode: 201 })
  )
);
router.put(
  '/menu/:id',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(menuItemSchema.partial()),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.updateDemoRecord('menuItems', req.businessId, req.params.id, req.body, 'MenuItem'))
  )
);
router.patch(
  '/menu/:id/archive',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(menuArchiveSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(
      res,
      demoRepo.updateDemoRecord(
        'menuItems',
        req.businessId,
        req.params.id,
        { isArchived: req.body.isArchived, isAvailable: !req.body.isArchived },
        'MenuItem'
      )
    )
  )
);

router.get(
  '/recipes',
  authenticate,
  authorize('owner', 'manager', 'kitchen_staff'),
  asyncHandler(async (req, res) => sendSuccess(res, demoRepo.listDemoRecipes(req.businessId, req.query)))
);
router.post(
  '/recipes',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(recipeSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.createDemoRecipe(req.businessId, req.body, req.user.id), { statusCode: 201 })
  )
);
router.put(
  '/recipes/:id',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(recipeSchema.partial()),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.updateDemoRecord('recipes', req.businessId, req.params.id, req.body, 'Recipe'))
  )
);
router.patch(
  '/recipes/:id/approval',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(recipeApprovalSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.decideDemoRecipeApproval(req.businessId, req.params.id, req.body, req.user.id))
  )
);
router.post(
  '/recipes/calculate-ingredients',
  authenticate,
  authorize('owner', 'manager', 'kitchen_staff'),
  validateBody(calculateIngredientsSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(
      res,
      demoRepo.calculateDemoOrderIngredients({
        businessId: req.businessId,
        orderId: req.body.orderId,
        guestCount: req.body.guestCount,
        selectedMenu: req.body.selectedMenu,
      })
    )
  )
);

// Inventory
router.get(
  '/inventory',
  authenticate,
  authorize('owner', 'manager', 'inventory_staff'),
  asyncHandler(async (req, res) => sendSuccess(res, demoRepo.listDemoIngredients(req.businessId, req.query)))
);
router.get(
  '/inventory/low-stock',
  authenticate,
  authorize('owner', 'manager', 'inventory_staff'),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.listDemoIngredients(req.businessId, { lowStockOnly: 'true' }))
  )
);
router.get(
  '/inventory/transactions',
  authenticate,
  authorize('owner', 'manager', 'inventory_staff'),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.listDemoCollection('stockTransactions', req.businessId))
  )
);
router.post(
  '/inventory',
  authenticate,
  authorize('owner', 'manager', 'inventory_staff'),
  validateBody(ingredientSchema),
  asyncHandler(async (req, res) => {
    const idempotencyKey = extractIdempotencyKey(req, req.body?.idempotencyKey);
    const { idempotencyKey: _ignored, ...cleanBody } = req.body || {};
    const { result, replayed } = await runIdempotentOperation({
      businessId: req.businessId,
      scope: 'demo.ingredient.create',
      idempotencyKey,
      payload: cleanBody,
      execute: () =>
        demoRepo.createDemoRecord('ingredients', req.businessId, { ...cleanBody, isActive: true }),
    });
    if (replayed) {
      res.setHeader('X-Idempotent-Replay', 'true');
    }
    return sendSuccess(res, result, { statusCode: replayed ? 200 : 201 });
  })
);
router.put(
  '/inventory/:id',
  authenticate,
  authorize('owner', 'manager', 'inventory_staff'),
  validateBody(ingredientSchema.partial()),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.updateDemoIngredient(req.businessId, req.params.id, req.body))
  )
);
router.post(
  '/inventory/:id/adjust',
  authenticate,
  authorize('owner', 'manager', 'inventory_staff'),
  validateBody(stockAdjustSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.adjustDemoStock(req.businessId, req.params.id, req.body, req.user))
  )
);
router.post(
  '/inventory/check-order/:orderId',
  authenticate,
  authorize('owner', 'manager', 'inventory_staff'),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.checkDemoOrderRequirements(req.businessId, req.params.orderId))
  )
);

// Purchases
router.get(
  '/purchases',
  authenticate,
  authorize('owner', 'manager', 'inventory_staff'),
  asyncHandler(async (req, res) => sendSuccess(res, demoRepo.listDemoCollection('purchaseRequests', req.businessId)))
);
router.get(
  '/purchases/history',
  authenticate,
  authorize('owner', 'manager', 'inventory_staff'),
  asyncHandler(async (req, res) =>
    sendSuccess(
      res,
      demoRepo.listDemoCollection('purchaseRequests', req.businessId).filter((pr) =>
        ['Partially Received', 'Received'].includes(pr.approvalStatus)
      )
    )
  )
);
router.post(
  '/purchases',
  authenticate,
  authorize('owner', 'manager', 'inventory_staff'),
  validateBody(purchaseRequestSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.createDemoPurchaseRequest(req.businessId, req.body, req.user.id), { statusCode: 201 })
  )
);
router.patch(
  '/purchases/:id/submit',
  authenticate,
  authorize('owner', 'manager', 'inventory_staff'),
  asyncHandler(async (req, res) =>
    sendSuccess(
      res,
      demoRepo.updateDemoRecord('purchaseRequests', req.businessId, req.params.id, { approvalStatus: 'Pending Approval' }, 'Purchase Request')
    )
  )
);
router.patch(
  '/purchases/:id/approval',
  authenticate,
  authorize('owner'),
  validateBody(purchaseApprovalSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.decideDemoPurchaseRequest(req.businessId, req.params.id, req.body, req.user.id))
  )
);
router.patch(
  '/purchases/:id/order',
  authenticate,
  authorize('owner', 'manager', 'inventory_staff'),
  asyncHandler(async (req, res) =>
    sendSuccess(
      res,
      demoRepo.updateDemoRecord(
        'purchaseRequests',
        req.businessId,
        req.params.id,
        { approvalStatus: 'Ordered', orderedAt: new Date().toISOString() },
        'Purchase Request'
      )
    )
  )
);
router.patch(
  '/purchases/:id/cancel',
  authenticate,
  authorize('owner', 'manager'),
  asyncHandler(async (req, res) =>
    sendSuccess(
      res,
      demoRepo.updateDemoRecord(
        'purchaseRequests',
        req.businessId,
        req.params.id,
        { approvalStatus: 'Cancelled' },
        'Purchase Request'
      )
    )
  )
);
router.post(
  '/purchases/:id/receive',
  authenticate,
  authorize('owner', 'manager', 'inventory_staff'),
  validateBody(purchaseReceiveSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.receiveDemoPurchaseGoods(req.businessId, req.params.id, req.body, req.user))
  )
);

// Tasks & Prep Templates
router.get(
  '/tasks',
  authenticate,
  authorize('owner', 'manager', 'kitchen_staff'),
  asyncHandler(async (req, res) => sendSuccess(res, demoRepo.listDemoTasks(req.businessId, req.user, req.query)))
);
router.get(
  '/tasks/assigned',
  authenticate,
  authorize('owner', 'manager', 'kitchen_staff'),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.listDemoTasks(req.businessId, req.user, { assignedTo: req.user.id }))
  )
);
router.get(
  '/tasks/overdue',
  authenticate,
  authorize('owner', 'manager', 'kitchen_staff'),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.listDemoTasks(req.businessId, req.user, { overdue: 'true' }))
  )
);
router.get(
  '/tasks/templates',
  authenticate,
  authorize('owner', 'manager', 'kitchen_staff'),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.listDemoCollection('prepTaskTemplates', req.businessId))
  )
);
router.post(
  '/tasks/templates',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(prepTaskTemplateSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(
      res,
      demoRepo.createDemoRecord('prepTaskTemplates', req.businessId, { ...req.body, createdBy: req.user.id }),
      { statusCode: 201 }
    )
  )
);
router.put(
  '/tasks/templates/:id',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(prepTaskTemplateSchema.partial()),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.updateDemoRecord('prepTaskTemplates', req.businessId, req.params.id, req.body, 'PrepTaskTemplate'))
  )
);
router.delete(
  '/tasks/templates/:id',
  authenticate,
  authorize('owner', 'manager'),
  asyncHandler(async (req, res) => {
    demoRepo.deleteDemoRecord('prepTaskTemplates', req.businessId, req.params.id, 'PrepTaskTemplate');
    return sendSuccess(res, { id: req.params.id });
  })
);
router.post(
  '/tasks',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(staffTaskSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.createDemoTask(req.businessId, req.body, req.user.id), { statusCode: 201 })
  )
);
router.put(
  '/tasks/:id',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(staffTaskUpdateSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.updateDemoRecord('staffTasks', req.businessId, req.params.id, req.body, 'Staff Task'))
  )
);
router.patch(
  '/tasks/:id/assign',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(taskAssignSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.updateDemoRecord('staffTasks', req.businessId, req.params.id, { assignedTo: req.body.assignedTo }, 'Staff Task'))
  )
);
router.patch(
  '/tasks/:id/status',
  authenticate,
  authorize('owner', 'manager', 'kitchen_staff'),
  validateBody(taskStatusSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(
      res,
      demoRepo.updateDemoRecord(
        'staffTasks',
        req.businessId,
        req.params.id,
        {
          status: req.body.status,
          blockedReason: req.body.blockedReason || '',
          completedAt: req.body.status === 'Completed' ? new Date().toISOString() : null,
        },
        'Staff Task'
      )
    )
  )
);
router.post(
  '/tasks/:id/complete',
  authenticate,
  authorize('owner', 'manager', 'kitchen_staff'),
  asyncHandler(async (req, res) =>
    sendSuccess(
      res,
      demoRepo.updateDemoRecord(
        'staffTasks',
        req.businessId,
        req.params.id,
        { status: 'Completed', completedAt: new Date().toISOString() },
        'Staff Task'
      )
    )
  )
);

// Events
router.get(
  '/events',
  authenticate,
  authorize('owner', 'manager', 'kitchen_staff'),
  asyncHandler(async (req, res) => sendSuccess(res, demoRepo.listDemoEventsWithDiagnostics(req.businessId)))
);
router.get(
  '/events/:id',
  authenticate,
  authorize('owner', 'manager', 'kitchen_staff'),
  asyncHandler(async (req, res) => {
    const event = demoRepo.getDemoRecordById('events', req.businessId, req.params.id, 'Event');
    const diag = demoRepo.listDemoEventsWithDiagnostics(req.businessId);
    const enriched = diag.events.find((e) => e.id === event.id) || event;
    const tasks = demoRepo.listDemoTasks(req.businessId, req.user).filter((t) => t.eventId === event.id);
    const warnings = diag.staffWarnings.filter((w) => w.eventId === event.id || w.eventDate === event.eventDate);
    return sendSuccess(res, { event: enriched, tasks, warnings });
  })
);
router.post(
  '/events',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(eventSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(res, demoRepo.createDemoRecord('events', req.businessId, req.body), { statusCode: 201 })
  )
);
router.post(
  '/events/:id/generate-tasks',
  authenticate,
  authorize('owner', 'manager'),
  validateBody(generateEventTasksSchema),
  asyncHandler(async (req, res) => {
    const evt = demoRepo.getDemoRecordById('events', req.businessId, req.params.id, 'Event');
    const tpl = demoRepo.getDemoRecordById('prepTaskTemplates', req.businessId, req.body.templateId, 'PrepTaskTemplate');
    const created = (tpl.steps || []).map((step) =>
      demoRepo.createDemoTask(
        req.businessId,
        {
          title: `${step.title} — ${evt.title}`,
          category: step.category,
          eventId: evt.id,
          orderId: evt.orderId,
          priority: step.defaultPriority || 'medium',
          dueDate: new Date().toISOString(),
        },
        req.user.id
      )
    );
    return sendSuccess(res, created, { statusCode: 201 });
  })
);

// Reports & Analytics (shared analyticsService reads demoRepository in DEMO_MODE)
router.use('/reports', reportRoutes);

// Agent (Groq + Demo Repository via shared agentRoutes/conversationService)
router.use('/agent', agentRoutes);

export default router;
