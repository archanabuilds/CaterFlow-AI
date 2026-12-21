import { Router } from 'express';
import * as catalogueController from '../controllers/catalogueController.js';
import * as customerAgentController from '../controllers/customerAgentController.js';
import * as customerOrderController from '../controllers/customerOrderController.js';
import * as discountController from '../controllers/discountController.js';
import * as pricingController from '../controllers/pricingController.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { validateBody } from '../middleware/validate.js';
import {
  customerAgentChatSchema,
  customerAgentConfirmOrderSchema,
  customerOrderSubmissionSchema,
  pricingCalculationSchema,
  publicQuotationSchema,
} from '../validators/schemas.js';

const router = Router();

export const publicOrderSubmitLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 30,
  keyPrefix: 'public_order_submit',
  message: 'Too many order submissions from this IP. Please wait a minute and try again.',
});

export const publicOrderTrackLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 60,
  keyPrefix: 'public_order_track',
  message: 'Too many tracking requests. Please slow down and try again shortly.',
});

export const publicAgentChatLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 35,
  keyPrefix: 'public_customer_ai',
  message: 'Too many AI assistant requests. Please wait a moment and try again.',
});

router.get('/business', catalogueController.getPublicStorefront);
router.get('/packages', catalogueController.listPublicPackages);
router.get('/packages/:id/customization', pricingController.getPackageCustomization);
router.get('/packages/:id', catalogueController.getPublicPackage);
router.get('/catalogue', catalogueController.listPublicCatalogue);
router.get('/categories', catalogueController.listPublicCategories);
router.get('/discounts', discountController.listPublicTiers);

// Phase 13 deterministic pricing, validation & quotation snapshot endpoints
router.post(
  '/pricing/calculate',
  validateBody(pricingCalculationSchema),
  pricingController.calculateCustomPricing
);
router.post(
  '/pricing/validate',
  validateBody(pricingCalculationSchema),
  pricingController.validateCustomSelection
);
router.post(
  '/quotations',
  validateBody(publicQuotationSchema),
  pricingController.createPublicQuotation
);
router.get('/quotations/:id', pricingController.getPublicQuotation);

// Phase 15 customer portal order submission (idempotent + rate limited) & secure tracking
router.post(
  '/orders',
  publicOrderSubmitLimiter,
  validateBody(customerOrderSubmissionSchema),
  customerOrderController.submitPublicOrder
);
router.get('/orders/track', publicOrderTrackLimiter, customerOrderController.trackPublicOrder);

// Phase 16 customer AI catering concierge (strictly isolated customer tools + Groq only)
router.get('/agent/status', customerAgentController.getPublicAgentStatus);
router.post(
  '/agent/chat',
  publicAgentChatLimiter,
  validateBody(customerAgentChatSchema),
  customerAgentController.chatWithCustomerAgent
);
router.post(
  '/agent/confirm-order',
  publicAgentChatLimiter,
  validateBody(customerAgentConfirmOrderSchema),
  customerAgentController.confirmPreparedCustomerOrder
);
router.get('/agent/conversations/:id', publicOrderTrackLimiter, customerAgentController.getCustomerConversationHistory);

export default router;
