import { z } from 'zod';

const STAFF_ROLES = ['manager', 'kitchen_staff', 'inventory_staff'];

const safeImageUrlSchema = z
  .string()
  .trim()
  .max(1000, 'Image URL is too long (maximum 1000 characters)')
  .refine(
    (val) =>
      val === '' ||
      /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(val) ||
      (val.startsWith('/') && !val.startsWith('//')),
    { message: 'Image URL must be a valid http(s) URL or relative path starting with /' }
  )
  .default('');

export const registerSchema = z.object({
  businessName: z.string().trim().min(2, 'Business name is required'),
  branchCity: z.string().trim().optional(),
  name: z.string().trim().min(2, 'User name is required'),
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  phone: z.string().trim().optional(),
  registrationKey: z.string().trim().optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(1, 'Password is required'),
});

export const acceptInviteSchema = z.object({
  token: z.string().trim().min(10, 'Valid invitation token is required'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  name: z.string().trim().min(2).optional(),
});

export const businessUpdateSchema = z.object({
  name: z.string().trim().min(2).optional(),
  branchCity: z.string().trim().optional(),
  address: z.string().trim().optional(),
  gstin: z.string().trim().optional(),
  phone: z.string().trim().optional(),
  email: z.string().trim().email().optional(),
  dailyCapacityGuests: z.number().int().positive().optional(),
  preferences: z
    .object({
      currency: z.string().optional(),
      weightUnit: z.string().optional(),
      volumeUnit: z.string().optional(),
      defaultPrepLeadHours: z.number().int().positive().optional(),
      gstRatePercent: z.number().min(0).optional(),
      requireApprovalAboveInr: z.number().min(0).optional(),
    })
    .optional(),
  notifications: z
    .object({
      lowStockAlerts: z.boolean().optional(),
      calendarOverlapWarnings: z.boolean().optional(),
      purchaseApprovalRequests: z.boolean().optional(),
      overdueTaskReminders: z.boolean().optional(),
      dailyMorningDigest: z.boolean().optional(),
    })
    .optional(),
});

const availabilitySchema = z.object({
  status: z.enum(['available', 'busy', 'on_leave']).optional(),
  unavailableDates: z.array(z.string().trim()).optional(),
  notes: z.string().trim().optional(),
});

export const staffCreateSchema = z.object({
  name: z.string().trim().min(2),
  email: z.string().trim().email(),
  password: z.string().min(6),
  role: z.enum(STAFF_ROLES),
  phone: z.string().trim().optional(),
  shift: z.string().trim().optional(),
  workCategories: z.array(z.string().trim()).optional(),
  availability: availabilitySchema.optional(),
});

export const staffInviteSchema = z.object({
  name: z.string().trim().min(2),
  email: z.string().trim().email(),
  role: z.enum(STAFF_ROLES),
  phone: z.string().trim().optional(),
  shift: z.string().trim().optional(),
});

export const staffUpdateSchema = z.object({
  role: z.enum(STAFF_ROLES).optional(),
  isActive: z.boolean().optional(),
  phone: z.string().trim().optional(),
  shift: z.string().trim().optional(),
  workCategories: z.array(z.string().trim()).optional(),
  availability: availabilitySchema.optional(),
});

export const staffProfileUpdateSchema = z.object({
  phone: z.string().trim().optional(),
  shift: z.string().trim().optional(),
  workCategories: z.array(z.string().trim()).optional(),
  availability: availabilitySchema.optional(),
});

export const customerSchema = z.object({
  name: z.string().trim().min(2),
  phone: z.string().trim().min(6),
  email: z.string().trim().email().optional().or(z.literal('')),
  address: z.string().trim().optional(),
  companyName: z.string().trim().optional(),
  dietaryNotes: z.string().trim().optional(),
  notes: z.string().trim().optional(),
});

export const orderSchema = z.object({
  customerId: z.string().trim().optional().nullable(),
  customerName: z.string().trim().min(2),
  phone: z.string().trim().min(6),
  eventType: z.string().trim().min(2),
  eventDate: z.string().trim().min(4),
  eventTime: z.string().trim().min(2),
  venue: z.string().trim().min(2),
  guestCount: z.number().int().positive(),
  mealType: z.enum(['Breakfast', 'Lunch', 'Dinner', 'Snacks / High Tea']),
  selectedMenu: z
    .array(
      z.object({
        menuItemId: z.string().trim().optional().nullable(),
        name: z.string().trim().min(1),
        servingFactor: z.number().positive().default(1),
      })
    )
    .default([]),
  dietaryRequirements: z.string().trim().optional(),
  specialInstructions: z.string().trim().optional(),
  orderSource: z.enum(['ADMIN', 'CUSTOMER_PORTAL', 'AI_AGENT']).optional().default('ADMIN'),
  packageId: z.string().trim().optional().nullable(),
  menuCustomization: z
    .object({
      addedMenuItemIds: z.array(z.string().trim().min(1)).default([]),
      removedDefaultItemIds: z.array(z.string().trim().min(1)).default([]),
      replacements: z
        .array(
          z.object({
            removeMenuItemId: z.string().trim().min(1),
            addMenuItemId: z.string().trim().min(1),
          })
        )
        .default([]),
    })
    .optional(),
  quotation: z.number().min(0).default(0),
  advancePayment: z.number().min(0).default(0),
  paymentStatus: z.enum(['unpaid', 'partial', 'paid']).optional(),
  orderStatus: z
    .enum(['Enquiry', 'Quotation', 'Confirmed', 'Preparing', 'Ready', 'Completed', 'Cancelled'])
    .default('Enquiry'),
  idempotencyKey: z.string().trim().max(128).optional().nullable(),
});

export const orderStatusSchema = z.object({
  orderStatus: z.enum([
    'Enquiry',
    'Quotation',
    'Confirmed',
    'Preparing',
    'Ready',
    'Completed',
    'Cancelled',
  ]),
  reason: z.string().trim().optional(),
});

export const orderPaymentSchema = z.object({
  advancePayment: z.number().min(0).optional(),
  paymentStatus: z.enum(['unpaid', 'partial', 'paid']).optional(),
});

export const menuItemSchema = z.object({
  name: z.string().trim().min(2),
  category: z.string().trim().min(2),
  mealType: z.string().trim().optional(),
  pricePerServing: z.number().min(0).default(0),
  priceAdjustmentPerPlate: z.number().min(0).default(0),
  servingRuleRatio: z.number().positive().default(1),
  recipeId: z.string().trim().optional().nullable(),
  isVegetarian: z.boolean().default(true),
  allergens: z.array(z.string().trim()).default([]),
  description: z.string().trim().optional().default(''),
  imageUrl: safeImageUrlSchema,
  isAvailable: z.boolean().default(true),
  isCustomerVisible: z.boolean().default(true),
  eligiblePackageCategories: z.array(z.string().trim()).default([]),
  packagePriceOverrides: z.record(z.string(), z.number().min(0)).default({}),
});

export const menuArchiveSchema = z.object({
  isArchived: z.boolean(),
});

export const menuVisibilitySchema = z.object({
  isCustomerVisible: z.boolean().optional(),
  isAvailable: z.boolean().optional(),
});

export const foodCategoriesSchema = z.object({
  categories: z.array(z.string().trim().min(2)).min(1, 'At least one food category is required'),
});

export const packageItemInputSchema = z.object({
  menuItemId: z.string().trim().min(1),
  isDefault: z.boolean().default(true),
  isMandatory: z.boolean().default(false),
  additionalPricePerPlate: z.number().min(0).default(0),
  removalCreditPerPlate: z.number().min(0).default(0),
  replaceableGroup: z.string().trim().optional().default(''),
  categoryLabel: z.string().trim().optional().default(''),
  sortOrder: z.number().int().min(0).default(0),
});

export const cateringPackageSchema = z.object({
  name: z.string().trim().min(2),
  description: z.string().trim().optional().default(''),
  foodCategory: z.string().trim().min(2).default('Standard Veg'),
  dietaryType: z.enum(['veg', 'non_veg', 'mixed']).default('veg'),
  basePricePerPlate: z.number().min(0),
  minimumGuestCount: z.number().int().positive().optional().nullable(),
  minSelectableItems: z.number().int().positive().optional().nullable(),
  maxSelectableItems: z.number().int().positive().optional().nullable(),
  categoryRules: z
    .record(
      z.string(),
      z.object({
        min: z.number().int().min(0).optional(),
        max: z.number().int().positive().optional(),
      })
    )
    .default({}),
  imageUrl: safeImageUrlSchema,
  isActive: z.boolean().default(true),
  isCustomerVisible: z.boolean().default(true),
  sortOrder: z.number().int().min(0).default(0),
  items: z.array(packageItemInputSchema).optional(),
});

export const pricingCalculationSchema = z.object({
  businessId: z.string().trim().optional(),
  packageId: z.string().trim().min(1, 'Package ID is required'),
  guestCount: z.number().int().positive('Guest count must be a positive integer'),
  eventType: z.string().trim().optional().default(''),
  evaluationDate: z.string().trim().optional(),
  addedMenuItemIds: z.array(z.string().trim().min(1)).default([]),
  removedDefaultItemIds: z.array(z.string().trim().min(1)).default([]),
  replacements: z
    .array(
      z.object({
        removeMenuItemId: z.string().trim().min(1),
        addMenuItemId: z.string().trim().min(1),
      })
    )
    .default([]),
});

const dateStrSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD format')
  .optional()
  .nullable()
  .or(z.literal(''));

export const bulkDiscountRuleSchema = z
  .object({
    name: z.string().trim().min(2, 'Discount rule name is required'),
    minGuests: z.number().int().positive('Minimum guest count must be >= 1'),
    maxGuests: z.number().int().positive().optional().nullable(),
    discountType: z.enum(['percentage', 'fixed_amount']).default('percentage'),
    discountValue: z.number().positive('Discount value must be greater than 0'),
    eligiblePackageTypes: z.array(z.string().trim().min(1)).default([]),
    eligibleEventTypes: z.array(z.string().trim().min(1)).default([]),
    startDate: dateStrSchema,
    endDate: dateStrSchema,
    isActive: z.boolean().default(true),
    priority: z.number().int().min(0).default(0),
  })
  .superRefine((val, ctx) => {
    if (val.maxGuests != null && val.maxGuests < val.minGuests) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxGuests'],
        message: 'Maximum guest count cannot be smaller than minimum guest count',
      });
    }
    if (val.discountType === 'percentage' && val.discountValue > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['discountValue'],
        message: 'Percentage discount cannot exceed 100%',
      });
    }
    if (val.startDate && val.endDate && val.startDate > val.endDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endDate'],
        message: 'End date cannot precede start date',
      });
    }
  });

export const bulkDiscountRuleUpdateSchema = z
  .object({
    name: z.string().trim().min(2).optional(),
    minGuests: z.number().int().positive().optional(),
    maxGuests: z.number().int().positive().optional().nullable(),
    discountType: z.enum(['percentage', 'fixed_amount']).optional(),
    discountValue: z.number().positive().optional(),
    eligiblePackageTypes: z.array(z.string().trim().min(1)).optional(),
    eligibleEventTypes: z.array(z.string().trim().min(1)).optional(),
    startDate: dateStrSchema,
    endDate: dateStrSchema,
    isActive: z.boolean().optional(),
    priority: z.number().int().min(0).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.minGuests != null && val.maxGuests != null && val.maxGuests < val.minGuests) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxGuests'],
        message: 'Maximum guest count cannot be smaller than minimum guest count',
      });
    }
    if (val.discountType === 'percentage' && val.discountValue != null && val.discountValue > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['discountValue'],
        message: 'Percentage discount cannot exceed 100%',
      });
    }
    if (val.startDate && val.endDate && val.startDate > val.endDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endDate'],
        message: 'End date cannot precede start date',
      });
    }
  });

export const bulkDiscountStatusSchema = z.object({
  isActive: z.boolean(),
});

export const bulkDiscountPreviewSchema = z.object({
  guestCount: z.number().int().positive(),
  subtotal: z.number().min(0),
  packageId: z.string().trim().optional().nullable(),
  eventType: z.string().trim().optional().default(''),
  evaluationDate: dateStrSchema,
});

export const orderDiscountOverrideSchema = z.object({
  discountAmount: z.number().min(0, 'Discount amount cannot be negative'),
  reason: z.string().trim().min(3, 'Audit reason is required when manually overriding a discount'),
});

export const customerOrderSubmissionSchema = pricingCalculationSchema.extend({
  customerName: z.string().trim().min(2, 'Customer name is required'),
  phone: z.string().trim().min(6, 'Valid mobile/phone number is required'),
  email: z.string().trim().email('Enter a valid email address').optional().or(z.literal('')),
  eventType: z.string().trim().min(2, 'Event type is required'),
  eventDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Event date must use YYYY-MM-DD format'),
  eventTime: z.string().trim().min(2, 'Event start time is required').default('12:30'),
  venue: z.string().trim().min(2, 'Event venue is required'),
  mealType: z.enum(['Breakfast', 'Lunch', 'Dinner', 'Snacks / High Tea']).default('Lunch'),
  dietaryRequirements: z.string().trim().optional().default(''),
  specialInstructions: z.string().trim().optional().default(''),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export const orderEnquiryActionSchema = z
  .object({
    action: z.enum(['accept_enquiry', 'request_info', 'send_quotation', 'reject_enquiry']),
    customerMessage: z.string().trim().optional().default(''),
    note: z.string().trim().optional().default(''),
    proposedQuotation: z.number().min(0).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.action === 'request_info' && (!val.customerMessage || val.customerMessage.trim().length < 3)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['customerMessage'],
        message: 'Provide a clear message explaining what additional information is needed.',
      });
    }
    if (val.action === 'reject_enquiry' && (!val.note || val.note.trim().length < 3)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['note'],
        message: 'Provide a clear reason when declining a customer enquiry.',
      });
    }
  });

export const customerAgentChatSchema = z.object({
  businessId: z.string().trim().min(1).max(80).optional(),
  conversationId: z.string().trim().min(1).max(80).optional(),
  sessionToken: z
    .string()
    .trim()
    .min(8, 'Session token must be at least 8 characters')
    .max(120)
    .optional(),
  message: z
    .string()
    .trim()
    .min(1, 'Please enter a message for the catering assistant')
    .max(2000, 'Message is too long (maximum 2000 characters)'),
  context: z
    .object({
      packageId: z.string().trim().max(80).optional(),
      guestCount: z.coerce.number().int().min(1).max(50000).optional(),
      eventType: z.string().trim().max(120).optional(),
      foodPreference: z.string().trim().max(30).optional(),
    })
    .optional(),
});

export const customerAgentConfirmOrderSchema = z.object({
  businessId: z.string().trim().min(1).max(80).optional(),
  conversationId: z.string().trim().min(1, 'Conversation ID is required').max(80),
  sessionToken: z
    .string()
    .trim()
    .min(8, 'Session token is required')
    .max(120),
  idempotencyKey: z.string().trim().min(4).max(120).optional(),
});

export const publicQuotationSchema = pricingCalculationSchema.extend({
  customerName: z.string().trim().min(2, 'Customer name is required'),
  phone: z.string().trim().min(6, 'Valid contact phone is required'),
  eventType: z.string().trim().min(2).default('Custom Catering Enquiry'),
  eventDate: z.string().trim().default('TBD'),
  eventTime: z.string().trim().default('12:00'),
  venue: z.string().trim().default('TBD'),
  mealType: z.enum(['Breakfast', 'Lunch', 'Dinner', 'Snacks / High Tea']).default('Lunch'),
  dietaryRequirements: z.string().trim().optional().default(''),
  specialInstructions: z.string().trim().optional().default(''),
});

export const cateringPackageStatusSchema = z.object({
  isActive: z.boolean().optional(),
  isCustomerVisible: z.boolean().optional(),
});

export const cateringPackageItemsReplaceSchema = z.object({
  items: z.array(packageItemInputSchema),
});

export const recipeSchema = z.object({
  menuItemId: z.string().trim().optional().nullable(),
  name: z.string().trim().min(2),
  category: z.string().trim().optional(),
  mealType: z.string().trim().optional(),
  baseYield: z.number().positive(),
  servingUnit: z.string().trim().min(1).default('plates'),
  prepTimeMinutes: z.number().int().positive().default(45),
  allergens: z.array(z.string().trim()).default([]),
  prepInstructions: z.string().trim().min(4),
  imageUrl: safeImageUrlSchema,
  approvalStatus: z
    .enum(['draft', 'pending_approval', 'approved', 'rejected'])
    .default('pending_approval'),
  ingredients: z
    .array(
      z.object({
        ingredientId: z.string().trim().optional().nullable(),
        name: z.string().trim().min(1),
        quantity: z.number().positive(),
        unit: z.string().trim().min(1),
        unitCostSnapshot: z.number().min(0).default(0),
      })
    )
    .min(1, 'At least one ingredient is required'),
});

export const recipeApprovalSchema = z.object({
  approvalStatus: z.enum(['approved', 'rejected', 'pending_approval', 'draft']),
  approvalNotes: z.string().trim().optional(),
});

export const calculateIngredientsSchema = z.object({
  orderId: z.string().trim().optional(),
  guestCount: z.number().int().positive().optional(),
  selectedMenu: z
    .array(
      z.object({
        menuItemId: z.string().trim().optional().nullable(),
        name: z.string().trim().min(1),
        servingFactor: z.number().positive().optional(),
      })
    )
    .optional(),
});

export const ingredientSchema = z.object({
  name: z.string().trim().min(2),
  category: z.string().trim().min(2),
  currentStock: z.number().min(0),
  unit: z.string().trim().min(1),
  minimumStock: z.number().min(0),
  unitCost: z.number().min(0),
  imageUrl: safeImageUrlSchema,
  preferredSupplierId: z.string().trim().optional().nullable(),
  supplierName: z.string().trim().optional(),
  idempotencyKey: z.string().trim().max(128).optional().nullable(),
});

export const stockAdjustSchema = z.object({
  type: z.enum(['addition', 'deduction', 'adjustment', 'wastage']),
  quantity: z.number().min(0),
  unit: z.string().trim().optional(),
  reason: z.string().trim().min(2),
  relatedOrderId: z.string().trim().optional().nullable(),
  idempotencyKey: z.string().trim().optional(),
});

export const supplierSchema = z.object({
  name: z.string().trim().min(2),
  category: z.string().trim().min(2),
  contactPerson: z.string().trim().optional(),
  phone: z.string().trim().min(6),
  email: z.string().trim().email().optional().or(z.literal('')),
  address: z.string().trim().optional(),
  leadTimeDays: z.number().int().min(0).default(1),
  paymentTerms: z.string().trim().optional(),
  status: z.enum(['active', 'inactive']).default('active'),
});

export const purchaseRequestSchema = z.object({
  supplierId: z.string().trim().min(1),
  neededByDate: z.string().trim().min(4),
  relatedOrderId: z.string().trim().optional().nullable(),
  status: z.enum(['Draft', 'Pending Approval']).default('Pending Approval'),
  notes: z.string().trim().optional(),
  items: z
    .array(
      z.object({
        ingredientId: z.string().trim().min(1),
        quantity: z.number().positive(),
        unit: z.string().trim().optional(),
      })
    )
    .min(1),
});

export const purchaseApprovalSchema = z.object({
  approvalStatus: z.enum(['Approved', 'Rejected']),
  rejectionReason: z.string().trim().optional(),
});

export const purchaseReceiveSchema = z.object({
  syncInventory: z.boolean().default(true),
  deliveryRef: z.string().trim().optional(),
  idempotencyKey: z.string().trim().optional(),
  notes: z.string().trim().optional(),
  items: z
    .array(
      z.object({
        ingredientId: z.string().trim().min(1),
        receivedQuantity: z.number().min(0),
        unit: z.string().trim().optional(),
      })
    )
    .optional(),
});

function normalizeTaskStatus(val) {
  const map = {
    todo: 'Pending',
    pending: 'Pending',
    in_progress: 'In Progress',
    'in progress': 'In Progress',
    review: 'In Progress',
    completed: 'Completed',
    blocked: 'Blocked',
  };
  if (typeof val === 'string') {
    const key = val.trim().toLowerCase();
    return map[key] || val;
  }
  return val;
}

const taskStatusEnum = z.preprocess(
  normalizeTaskStatus,
  z.enum(['Pending', 'In Progress', 'Completed', 'Blocked'])
);

export const staffTaskSchema = z
  .object({
    title: z.string().trim().min(2),
    description: z.string().trim().optional(),
    category: z.string().trim().optional(),
    eventId: z.string().trim().optional().nullable(),
    orderId: z.string().trim().optional().nullable(),
    assignedTo: z.string().trim().optional().nullable(),
    assignedToName: z.string().trim().optional(),
    priority: z.enum(['low', 'medium', 'high']).default('medium'),
    dueDate: z.string().trim().min(4).optional(),
    deadline: z.string().trim().min(4).optional(),
    status: taskStatusEnum.default('Pending'),
    blockedReason: z.string().trim().optional(),
  })
  .refine((data) => Boolean(data.dueDate || data.deadline), {
    message: 'dueDate is required',
    path: ['dueDate'],
  });

export const staffTaskUpdateSchema = z.object({
  title: z.string().trim().min(2).optional(),
  description: z.string().trim().optional(),
  category: z.string().trim().optional(),
  eventId: z.string().trim().optional().nullable(),
  orderId: z.string().trim().optional().nullable(),
  assignedTo: z.string().trim().optional().nullable(),
  assignedToName: z.string().trim().optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  dueDate: z.string().trim().min(4).optional(),
  deadline: z.string().trim().min(4).optional(),
  status: taskStatusEnum.optional(),
  blockedReason: z.string().trim().optional(),
});

export const taskAssignSchema = z.object({
  assignedTo: z.string().trim().nullable(),
});

export const taskStatusSchema = z.object({
  status: taskStatusEnum,
  blockedReason: z.string().trim().optional(),
});

export const prepTaskTemplateSchema = z.object({
  name: z.string().trim().min(2),
  eventType: z.string().trim().optional(),
  description: z.string().trim().optional(),
  steps: z
    .array(
      z.object({
        title: z.string().trim().min(2),
        category: z.string().trim().optional(),
        description: z.string().trim().optional(),
        offsetHoursBeforeEvent: z.number().min(0).default(12),
        defaultPriority: z.enum(['low', 'medium', 'high']).default('medium'),
        requiredSkill: z.string().trim().optional(),
      })
    )
    .min(1, 'At least one template step is required'),
});

export const eventSchema = z.object({
  orderId: z.string().trim().optional().nullable(),
  title: z.string().trim().min(2),
  eventType: z.string().trim().min(2),
  eventDate: z.string().trim().min(4),
  startTime: z.string().trim().min(2),
  endTime: z.string().trim().optional(),
  venue: z.string().trim().min(2),
  guestCount: z.number().int().positive(),
  mealType: z.string().trim().min(2),
  prepDeadline: z.string().trim().optional().nullable(),
  assignedLeadId: z.string().trim().optional().nullable(),
  assignedStaffIds: z.array(z.string().trim()).optional(),
  status: z.enum(['scheduled', 'in_prep', 'completed', 'cancelled']).default('scheduled'),
  notes: z.string().trim().optional(),
});

export const generateEventTasksSchema = z.object({
  templateId: z.string().trim().min(1),
  autoAssign: z.boolean().default(true),
});

export const agentChatSchema = z.object({
  conversationId: z.string().trim().optional(),
  message: z.string().trim().min(1),
});

export const approvalDecisionSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  decisionNotes: z.string().trim().optional(),
});

const dateStringSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format');

export const reportFilterQuerySchema = z
  .object({
    startDate: dateStringSchema.optional(),
    endDate: dateStringSchema.optional(),
    date: dateStringSchema.optional(),
    eventType: z.string().trim().optional(),
    orderStatus: z
      .enum(['all', 'Enquiry', 'Quotation', 'Confirmed', 'Preparing', 'Ready', 'Completed', 'Cancelled'])
      .optional(),
    paymentStatus: z.enum(['all', 'unpaid', 'partial', 'paid']).optional(),
    format: z.enum(['json', 'html']).optional(),
  })
  .refine(
    (q) => {
      if (q.startDate && q.endDate) {
        return q.startDate <= q.endDate;
      }
      return true;
    },
    {
      message: 'startDate must be earlier than or equal to endDate',
      path: ['startDate'],
    }
  );
