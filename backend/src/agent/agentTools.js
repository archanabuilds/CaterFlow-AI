import { z } from 'zod';
import { prisma } from '../config/db.js';
import { isDemoMode } from '../config/env.js';
import * as demoRepo from '../demo/demoRepository.js';
import { logActivity } from '../services/activityService.js';
import { getDailyReport, getEventCostReport } from '../services/analyticsService.js';
import { listBusinessStaff } from '../services/businessService.js';
import { listEventsWithDiagnostics } from '../services/eventService.js';
import { calculateOrderIngredients } from '../services/ingredientCalculationService.js';
import { checkOrderInventoryRequirements } from '../services/inventoryCheckService.js';
import {
  listIngredients,
  listLowStockAlerts,
  listStockTransactions,
} from '../services/inventoryService.js';
import { listMenuItems } from '../services/menuService.js';
import { getOperationsSummaryReport } from '../services/operationsService.js';
import { createOrder, getOrder, listOrders, updateOrderStatus } from '../services/orderService.js';
import { createPurchaseRequest, listPurchaseRequests } from '../services/procurementService.js';
import { listRecipes } from '../services/recipeService.js';
import {
  createTask,
  listOverdueTasksForUser,
  listTasksForUser,
} from '../services/taskService.js';
import { AppError } from '../utils/AppError.js';
import { isValidUuid } from '../utils/crudFactory.js';
import { computeOrderOutstanding, summarizeOrderFinancials } from '../utils/financialMetrics.js';
import { convertQuantity } from '../utils/units.js';
import {
  createApprovalRequestRecord,
  listApprovalRequestsForBusiness,
} from './conversationService.js';
import { runSecureToolExecution } from './toolExecutor.js';

async function resolveOrderByIdOrNumber(businessId, { orderId, orderNumber } = {}) {
  if (isDemoMode()) {
    const demoOrders = demoRepo.listDemoOrders(businessId);
    if (orderId && isValidUuid(orderId)) {
      return demoRepo.getDemoOrder(businessId, String(orderId).trim());
    }
    const ref = String(orderNumber || orderId || '').trim().toLowerCase();
    const match = demoOrders.find((o) => o.orderNumber.toLowerCase() === ref);
    if (!match) {
      throw new AppError(`Order "${orderNumber || orderId}" not found`, 404, 'NOT_FOUND');
    }
    return match;
  }

  if (orderId && isValidUuid(orderId)) {
    return getOrder(businessId, String(orderId).trim());
  }
  const ref = String(orderNumber || orderId || '').trim();
  if (!ref) {
    throw new AppError('Provide either orderId or orderNumber', 400, 'VALIDATION_ERROR');
  }
  const order = await prisma.order.findFirst({
    where: {
      businessId,
      orderNumber: { equals: ref, mode: 'insensitive' },
    },
    include: {
      customer: {
        select: { id: true, name: true, phone: true, email: true, address: true, companyName: true },
      },
    },
  });
  if (!order) {
    throw new AppError(`Order "${ref}" not found`, 404, 'NOT_FOUND');
  }
  return order;
}

const createOrderArgsSchema = z.object({
  customerName: z.string().trim().optional(),
  phone: z.string().trim().optional(),
  eventType: z.string().trim().optional(),
  eventDate: z.string().trim().optional(),
  eventTime: z.string().trim().optional(),
  venue: z.string().trim().optional(),
  guestCount: z.number().int().positive().optional(),
  mealType: z.enum(['Breakfast', 'Lunch', 'Dinner', 'Snacks / High Tea']).optional(),
  selectedMenu: z
    .array(
      z.object({
        menuItemId: z.string().trim().optional().nullable(),
        name: z.string().trim().min(1),
        servingFactor: z.number().positive().optional().default(1),
      })
    )
    .optional()
    .default([]),
  quotation: z.number().min(0).optional(),
  advancePayment: z.number().min(0).optional().default(0),
  dietaryRequirements: z.string().trim().optional().default(''),
  specialInstructions: z.string().trim().optional().default(''),
  orderStatus: z.enum(['Enquiry', 'Quotation']).optional().default('Quotation'),
  confirmed: z.boolean().optional().default(false),
  idempotencyKey: z.string().trim().optional(),
});

const getUpcomingOrdersArgsSchema = z.object({
  orderStatus: z.string().trim().optional(),
  paymentStatus: z.string().trim().optional(),
  mealType: z.string().trim().optional(),
  eventDate: z.string().trim().optional(),
  search: z.string().trim().optional(),
  upcomingOnly: z.boolean().optional().default(false),
  limit: z.number().int().min(1).max(50).optional().default(20),
});

const getOrderDetailsArgsSchema = z
  .object({
    orderId: z.string().trim().optional(),
    orderNumber: z.string().trim().optional(),
  })
  .refine((v) => Boolean(v.orderId || v.orderNumber), {
    message: 'Either orderId or orderNumber is required',
  });

const updateOrderStatusArgsSchema = z
  .object({
    orderId: z.string().trim().optional(),
    orderNumber: z.string().trim().optional(),
    orderStatus: z.enum([
      'Enquiry',
      'Quotation',
      'Confirmed',
      'Preparing',
      'Ready',
      'Completed',
      'Cancelled',
    ]),
    reason: z.string().trim().optional().default(''),
    confirmed: z.boolean().optional().default(false),
    idempotencyKey: z.string().trim().optional(),
  })
  .refine((v) => Boolean(v.orderId || v.orderNumber), {
    message: 'Either orderId or orderNumber is required',
  });

const getMenuItemsArgsSchema = z.object({
  search: z.string().trim().optional(),
  approvedOnly: z.boolean().optional().default(false),
  includeArchived: z.boolean().optional().default(false),
});

const getRecipeDetailsArgsSchema = z
  .object({
    recipeId: z.string().trim().optional(),
    name: z.string().trim().optional(),
  })
  .refine((v) => Boolean(v.recipeId || v.name), {
    message: 'Provide either recipeId or recipe name',
  });

const calculateIngredientsArgsSchema = z
  .object({
    orderId: z.string().trim().optional(),
    orderNumber: z.string().trim().optional(),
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
  })
  .refine((v) => Boolean(v.orderId || v.orderNumber || (v.guestCount && v.selectedMenu?.length)), {
    message: 'Provide orderId/orderNumber OR both guestCount and selectedMenu',
  });

const checkInventoryArgsSchema = z.object({
  orderId: z.string().trim().optional(),
  orderNumber: z.string().trim().optional(),
  search: z.string().trim().optional(),
  category: z.string().trim().optional(),
  lowStockOnly: z.boolean().optional().default(false),
});

const getLowStockItemsArgsSchema = z.object({});

const getStockHistoryArgsSchema = z.object({
  ingredientId: z.string().trim().optional(),
  ingredientName: z.string().trim().optional(),
  type: z.enum(['addition', 'deduction', 'adjustment', 'wastage', 'goods_received', 'all']).optional(),
  limit: z.number().int().min(1).max(50).optional().default(20),
});

const listSuppliersArgsSchema = z.object({
  search: z.string().trim().optional(),
  category: z.string().trim().optional(),
  status: z.enum(['active', 'inactive', 'all']).optional().default('active'),
});

const createPurchaseRequestArgsSchema = z.object({
  supplierId: z.string().trim().optional(),
  supplierName: z.string().trim().optional(),
  neededByDate: z.string().trim().min(4),
  relatedOrderId: z.string().trim().optional().nullable(),
  notes: z.string().trim().optional().default(''),
  confirmed: z.boolean().optional().default(false),
  idempotencyKey: z.string().trim().optional(),
  items: z
    .array(
      z.object({
        ingredientId: z.string().trim().optional(),
        ingredientName: z.string().trim().optional(),
        quantity: z.number().positive(),
        unit: z.string().trim().optional(),
      })
    )
    .min(1, 'At least one item is required'),
});

const getPendingApprovalsArgsSchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected', 'all']).optional().default('pending'),
});

const getPurchaseRequestsArgsSchema = z.object({
  approvalStatus: z.string().trim().optional(),
  requestNumber: z.string().trim().optional(),
  limit: z.number().int().min(1).max(50).optional().default(20),
});

const getStaffAvailabilityArgsSchema = z.object({
  role: z.enum(['owner', 'manager', 'kitchen_staff', 'inventory_staff', 'all']).optional(),
  availability: z.enum(['available', 'busy', 'on_leave', 'all']).optional(),
  date: z.string().trim().optional(),
});

const createKitchenTaskArgsSchema = z.object({
  title: z.string().trim().min(2),
  description: z.string().trim().optional().default(''),
  dueDate: z.string().trim().min(4),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional().default('medium'),
  assignedTo: z.string().trim().optional().nullable(),
  assignedToName: z.string().trim().optional(),
  eventId: z.string().trim().optional().nullable(),
  orderId: z.string().trim().optional().nullable(),
  confirmed: z.boolean().optional().default(false),
  idempotencyKey: z.string().trim().optional(),
});

const getPendingTasksArgsSchema = z.object({
  dueTodayOnly: z.boolean().optional().default(false),
  assignedToName: z.string().trim().optional(),
  limit: z.number().int().min(1).max(50).optional().default(25),
});

const getOverdueTasksArgsSchema = z.object({
  limit: z.number().int().min(1).max(50).optional().default(25),
});

const generateEventReportArgsSchema = z.object({
  startDate: z.string().trim().optional(),
  endDate: z.string().trim().optional(),
  eventType: z.string().trim().optional(),
  orderStatus: z.string().trim().optional(),
  paymentStatus: z.string().trim().optional(),
});

const generateDailyReportArgsSchema = z.object({
  date: z.string().trim().optional(),
});

const AGENT_TOOL_REGISTRY = [
  // ================= ORDERS =================
  {
    name: 'create_order',
    roles: ['owner', 'manager'],
    mutating: true,
    schema: createOrderArgsSchema,
    definition: {
      type: 'function',
      function: {
        name: 'create_order',
        description:
          'Validate missing details, preview (confirmed=false), and create a new catering order (confirmed=true) using backend order services.',
        parameters: {
          type: 'object',
          properties: {
            customerName: { type: 'string' },
            phone: { type: 'string' },
            eventType: { type: 'string', description: 'e.g. Wedding, Corporate, Birthday' },
            eventDate: { type: 'string', description: 'YYYY-MM-DD' },
            eventTime: { type: 'string', description: 'e.g. 12:30 or 19:00' },
            venue: { type: 'string' },
            guestCount: { type: 'integer' },
            mealType: { type: 'string', enum: ['Breakfast', 'Lunch', 'Dinner', 'Snacks / High Tea'] },
            selectedMenu: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  menuItemId: { type: 'string' },
                  name: { type: 'string' },
                  servingFactor: { type: 'number' },
                },
                required: ['name'],
              },
            },
            quotation: { type: 'number', description: 'Total quoted amount in INR' },
            advancePayment: { type: 'number', description: 'Advance received in INR (default 0)' },
            dietaryRequirements: { type: 'string' },
            specialInstructions: { type: 'string' },
            orderStatus: { type: 'string', enum: ['Enquiry', 'Quotation'] },
            confirmed: { type: 'boolean', description: 'False previews proposed order; true creates it.' },
            idempotencyKey: { type: 'string' },
          },
        },
      },
    },
    async execute({ businessId, user }, args) {
      const missingFields = [];
      if (!args.customerName || args.customerName.length < 2) missingFields.push('customerName');
      if (!args.phone || args.phone.length < 6) missingFields.push('phone');
      if (!args.eventType || args.eventType.length < 2) missingFields.push('eventType');
      if (!args.eventDate || args.eventDate.length < 4) missingFields.push('eventDate');
      if (!args.eventTime || args.eventTime.length < 2) missingFields.push('eventTime');
      if (!args.venue || args.venue.length < 2) missingFields.push('venue');
      if (!args.guestCount) missingFields.push('guestCount');
      if (!args.mealType) missingFields.push('mealType');

      if (missingFields.length > 0) {
        return {
          created: false,
          missingRequiredFields: missingFields,
          providedFields: args,
          message: `Cannot create order yet. Ask the user to supply the missing required fields: ${missingFields.join(', ')}.`,
        };
      }

      const menuCatalogue = isDemoMode()
        ? demoRepo.listDemoCollection('menuItems', businessId)
        : await listMenuItems(businessId, { includeArchived: 'false' });

      const resolvedMenu = [];
      for (const item of args.selectedMenu || []) {
        const match = menuCatalogue.find(
          (m) =>
            (item.menuItemId && String(m.id) === String(item.menuItemId)) ||
            m.name.toLowerCase() === String(item.name).trim().toLowerCase()
        );
        resolvedMenu.push({
          menuItemId: match?.id || item.menuItemId || null,
          name: match?.name || item.name,
          servingFactor: Number(item.servingFactor || match?.servingRuleRatio || 1),
        });
      }

      const estimatedQuotation =
        args.quotation !== undefined
          ? Number(args.quotation)
          : resolvedMenu.reduce((sum, entry) => {
              const m = menuCatalogue.find((item) => item.id === entry.menuItemId);
              return sum + Number(m?.pricePerServing || 0) * Number(args.guestCount) * Number(entry.servingFactor || 1);
            }, 0);

      const orderPayload = {
        customerName: args.customerName,
        phone: args.phone,
        eventType: args.eventType,
        eventDate: args.eventDate,
        eventTime: args.eventTime,
        venue: args.venue,
        guestCount: args.guestCount,
        mealType: args.mealType,
        selectedMenu: resolvedMenu,
        quotation: Math.round(estimatedQuotation * 100) / 100,
        advancePayment: Number(args.advancePayment || 0),
        dietaryRequirements: args.dietaryRequirements || '',
        specialInstructions: args.specialInstructions || '',
        orderSource: 'AI_AGENT',
        orderStatus: args.orderStatus || 'Quotation',
      };

      if (!args.confirmed) {
        return {
          requiresConfirmation: true,
          actionType: 'create_order',
          message: `Review proposed order for ${orderPayload.customerName} (${orderPayload.guestCount} guests on ${orderPayload.eventDate} at ${orderPayload.venue}) and confirm to create.`,
          preview: orderPayload,
        };
      }

      const created = isDemoMode()
        ? demoRepo.createDemoOrder(businessId, orderPayload, user.id)
        : await createOrder(businessId, orderPayload, user.id);

      if (isDemoMode()) {
        demoRepo.logDemoActivity({
          businessId,
          actorId: user.id,
          actorType: 'agent',
          action: 'agent.order_created',
          entityType: 'Order',
          entityId: created.id,
          summary: `[DEMO] AI Agent created order ${created.orderNumber} for ${created.customerName}`,
        });
      } else {
        await logActivity({
          businessId,
          actorId: user.id,
          actorType: 'agent',
          action: 'agent.order_created',
          entityType: 'Order',
          entityId: created.id,
          summary: `AI Agent created order ${created.orderNumber} for ${created.customerName}`,
        });
      }

      return {
        isDemo: isDemoMode(),
        created: true,
        id: created.id,
        orderNumber: created.orderNumber,
        orderStatus: created.orderStatus,
        customerName: created.customerName,
        eventDate: created.eventDate,
        venue: created.venue,
        guestCount: created.guestCount,
        quotation: created.quotation,
      };
    },
  },
  {
    name: 'get_upcoming_orders',
    roles: ['owner', 'manager'],
    schema: getUpcomingOrdersArgsSchema,
    definition: {
      type: 'function',
      function: {
        name: 'get_upcoming_orders',
        description:
          'Retrieve catering orders from backend database, optionally filtered by status, paymentStatus, mealType, eventDate, or search.',
        parameters: {
          type: 'object',
          properties: {
            orderStatus: { type: 'string' },
            paymentStatus: { type: 'string' },
            mealType: { type: 'string' },
            eventDate: { type: 'string' },
            search: { type: 'string' },
            upcomingOnly: { type: 'boolean' },
            limit: { type: 'integer' },
          },
        },
      },
    },
    async execute({ businessId }, args) {
      let orders = isDemoMode()
        ? demoRepo.listDemoOrders(businessId, args)
        : await listOrders(businessId, args);

      if (args.eventDate) {
        orders = orders.filter((o) => o.eventDate === args.eventDate);
      }
      if (args.upcomingOnly) {
        const today = new Date().toISOString().slice(0, 10);
        orders = orders.filter((o) => !['Completed', 'Cancelled'].includes(o.orderStatus) && o.eventDate >= today);
      }

      const sliced = orders.slice(0, args.limit);
      return {
        isDemo: isDemoMode(),
        totalCount: orders.length,
        returnedCount: sliced.length,
        financialSummary: summarizeOrderFinancials(orders),
        orders: sliced.map((o) => {
          const outstandingPayment = computeOrderOutstanding(o);
          return {
            id: o.id,
            orderNumber: o.orderNumber,
            customerName: o.customerName,
            eventType: o.eventType,
            eventDate: o.eventDate,
            eventTime: o.eventTime,
            venue: o.venue,
            guestCount: o.guestCount,
            mealType: o.mealType,
            orderStatus: o.orderStatus,
            paymentStatus: o.paymentStatus,
            quotation: o.quotation,
            advancePayment: o.advancePayment,
            outstandingPayment,
            balanceDue: outstandingPayment,
            selectedMenu: o.selectedMenu,
          };
        }),
      };
    },
  },
  {
    name: 'get_order_details',
    roles: ['owner', 'manager'],
    schema: getOrderDetailsArgsSchema,
    definition: {
      type: 'function',
      function: {
        name: 'get_order_details',
        description: 'Fetch full details for a specific catering order by UUID or orderNumber.',
        parameters: {
          type: 'object',
          properties: {
            orderId: { type: 'string' },
            orderNumber: { type: 'string' },
          },
        },
      },
    },
    async execute({ businessId }, args) {
      const order = await resolveOrderByIdOrNumber(businessId, args);
      const outstandingPayment = computeOrderOutstanding(order);
      return {
        isDemo: isDemoMode(),
        id: order.id,
        orderNumber: order.orderNumber,
        customerName: order.customerName,
        phone: order.phone,
        eventType: order.eventType,
        eventDate: order.eventDate,
        eventTime: order.eventTime,
        venue: order.venue,
        guestCount: order.guestCount,
        mealType: order.mealType,
        orderStatus: order.orderStatus,
        paymentStatus: order.paymentStatus,
        quotation: order.quotation,
        advancePayment: order.advancePayment,
        outstandingPayment,
        balanceDue: outstandingPayment,
        selectedMenu: order.selectedMenu,
        dietaryRequirements: order.dietaryRequirements,
        specialInstructions: order.specialInstructions,
      };
    },
  },
  {
    name: 'update_order_status',
    roles: ['owner', 'manager'],
    mutating: true,
    schema: updateOrderStatusArgsSchema,
    definition: {
      type: 'function',
      function: {
        name: 'update_order_status',
        description:
          'Transition an order workflow status. Final quotation confirmation (Confirmed) or cancellation requires human Owner approval.',
        parameters: {
          type: 'object',
          properties: {
            orderId: { type: 'string' },
            orderNumber: { type: 'string' },
            orderStatus: {
              type: 'string',
              enum: ['Enquiry', 'Quotation', 'Confirmed', 'Preparing', 'Ready', 'Completed', 'Cancelled'],
            },
            reason: { type: 'string' },
            confirmed: { type: 'boolean' },
            idempotencyKey: { type: 'string' },
          },
          required: ['orderStatus'],
        },
      },
    },
    async execute({ businessId, user, conversationId }, args) {
      const order = await resolveOrderByIdOrNumber(businessId, args);
      const isHighImpact = ['Confirmed', 'Cancelled'].includes(args.orderStatus);

      // Final quotation confirmation / high-impact change initiated by non-owner OR awaiting human sign-off queues ApprovalRequest
      if (isHighImpact && (user.role !== 'owner' || !args.confirmed)) {
        const approval = await createApprovalRequestRecord({
          businessId,
          conversationId,
          requestedBy: user.id,
          actionType:
            args.orderStatus === 'Confirmed' ? 'final_quotation_confirmation' : 'order_cancellation',
          title: `${args.orderStatus === 'Confirmed' ? 'Confirm Final Quotation' : 'Cancel Order'}: ${order.orderNumber}`,
          description: `Requested status transition from ${order.orderStatus} to ${args.orderStatus} for ${order.customerName} (Quoted: INR ${order.quotation}).`,
          payload: {
            orderId: order.id,
            orderNumber: order.orderNumber,
            currentStatus: order.orderStatus,
            targetOrderStatus: args.orderStatus,
            quotation: order.quotation,
            reason: args.reason || '',
          },
        });

        return {
          isDemo: isDemoMode(),
          updated: false,
          status: 'pending_human_approval',
          approvalRequestId: approval.id,
          orderId: order.id,
          orderNumber: order.orderNumber,
          currentStatus: order.orderStatus,
          targetOrderStatus: args.orderStatus,
          message: `Created human Approval Request (${approval.id}) for Owner sign-off before transitioning ${order.orderNumber} to ${args.orderStatus}.`,
        };
      }

      if (!args.confirmed) {
        return {
          requiresConfirmation: true,
          actionType: 'update_order_status',
          message: `Confirm updating order ${order.orderNumber} from ${order.orderStatus} to ${args.orderStatus}.`,
          preview: {
            orderId: order.id,
            orderNumber: order.orderNumber,
            currentStatus: order.orderStatus,
            targetOrderStatus: args.orderStatus,
            reason: args.reason || '',
          },
        };
      }

      const updated = isDemoMode()
        ? demoRepo.updateDemoOrderStatus(businessId, order.id, args.orderStatus, user.id, args.reason)
        : await updateOrderStatus(businessId, order.id, args.orderStatus, user.id, args.reason);

      return {
        isDemo: isDemoMode(),
        updated: true,
        id: updated.id,
        orderNumber: updated.orderNumber,
        orderStatus: updated.orderStatus,
      };
    },
  },

  // ================= RECIPES & MENUS =================
  {
    name: 'get_menu_items',
    roles: ['owner', 'manager'],
    schema: getMenuItemsArgsSchema,
    definition: {
      type: 'function',
      function: {
        name: 'get_menu_items',
        description: 'Retrieve menu catalogue items and linked standardized recipes.',
        parameters: {
          type: 'object',
          properties: {
            search: { type: 'string' },
            approvedOnly: { type: 'boolean' },
            includeArchived: { type: 'boolean' },
          },
        },
      },
    },
    async execute({ businessId }, args) {
      let menuItems = isDemoMode()
        ? demoRepo.listDemoCollection('menuItems', businessId)
        : await listMenuItems(businessId, {
            search: args.search,
            includeArchived: String(args.includeArchived),
          });
      let recipes = isDemoMode()
        ? demoRepo.listDemoRecipes(businessId, args.approvedOnly ? { approvalStatus: 'approved' } : {})
        : await listRecipes(businessId, args.approvedOnly ? { approvalStatus: 'approved' } : {});

      if (isDemoMode() && args.search) {
        const q = args.search.toLowerCase();
        menuItems = menuItems.filter(
          (m) => m.name.toLowerCase().includes(q) || m.category.toLowerCase().includes(q)
        );
        recipes = recipes.filter((r) => r.name.toLowerCase().includes(q));
      }

      return {
        isDemo: isDemoMode(),
        menuItemsCount: menuItems.length,
        recipesCount: recipes.length,
        menuItems: menuItems.map((m) => ({
          id: m.id,
          name: m.name,
          category: m.category,
          mealType: m.mealType,
          pricePerServing: m.pricePerServing,
          servingRuleRatio: m.servingRuleRatio,
          recipeId: m.recipeId,
          isArchived: m.isArchived,
        })),
        recipes: recipes.map((r) => ({
          id: r.id,
          name: r.name,
          approvalStatus: r.approvalStatus,
          baseYield: r.baseYield,
          servingUnit: r.servingUnit,
          prepTimeMinutes: r.prepTimeMinutes,
          allergens: r.allergens,
          ingredients: r.ingredients,
        })),
      };
    },
  },
  {
    name: 'get_recipe_details',
    roles: ['owner', 'manager'],
    schema: getRecipeDetailsArgsSchema,
    definition: {
      type: 'function',
      function: {
        name: 'get_recipe_details',
        description: 'Get complete recipe yield, approval status, ingredients, instructions, and allergens.',
        parameters: {
          type: 'object',
          properties: {
            recipeId: { type: 'string' },
            name: { type: 'string' },
          },
        },
      },
    },
    async execute({ businessId }, args) {
      const recipes = isDemoMode()
        ? demoRepo.listDemoRecipes(businessId)
        : await listRecipes(businessId);
      const found = recipes.find(
        (r) =>
          (args.recipeId && String(r.id) === String(args.recipeId)) ||
          (args.name && r.name.toLowerCase() === args.name.trim().toLowerCase()) ||
          (args.name && r.name.toLowerCase().includes(args.name.trim().toLowerCase()))
      );
      if (!found) {
        throw new AppError(`Recipe "${args.name || args.recipeId}" not found`, 404, 'NOT_FOUND');
      }
      return {
        isDemo: isDemoMode(),
        id: found.id,
        name: found.name,
        menuItemId: found.menuItemId,
        approvalStatus: found.approvalStatus,
        baseYield: found.baseYield,
        servingUnit: found.servingUnit,
        prepTimeMinutes: found.prepTimeMinutes,
        allergens: found.allergens || [],
        prepInstructions: found.prepInstructions,
        ingredients: found.ingredients || [],
      };
    },
  },
  {
    name: 'calculate_ingredients',
    roles: ['owner', 'manager'],
    schema: calculateIngredientsArgsSchema,
    definition: {
      type: 'function',
      function: {
        name: 'calculate_ingredients',
        description:
          'Run the deterministic backend calculation engine for an order or menu/guestCount. Enforces approved recipes only.',
        parameters: {
          type: 'object',
          properties: {
            orderId: { type: 'string' },
            orderNumber: { type: 'string' },
            guestCount: { type: 'integer' },
            selectedMenu: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  menuItemId: { type: 'string' },
                  name: { type: 'string' },
                  servingFactor: { type: 'number' },
                },
                required: ['name'],
              },
            },
          },
        },
      },
    },
    async execute({ businessId }, args) {
      let resolvedOrderId = args.orderId;
      if (!resolvedOrderId && args.orderNumber) {
        const order = await resolveOrderByIdOrNumber(businessId, { orderNumber: args.orderNumber });
        resolvedOrderId = order.id;
      }

      return isDemoMode()
        ? demoRepo.calculateDemoOrderIngredients({
            businessId,
            orderId: resolvedOrderId,
            guestCount: args.guestCount,
            selectedMenu: args.selectedMenu,
          })
        : calculateOrderIngredients({
            businessId,
            orderId: resolvedOrderId,
            guestCount: args.guestCount,
            selectedMenu: args.selectedMenu,
          });
    },
  },

  // ================= INVENTORY =================
  {
    name: 'check_inventory',
    roles: ['owner', 'manager'],
    schema: checkInventoryArgsSchema,
    definition: {
      type: 'function',
      function: {
        name: 'check_inventory',
        description:
          'Check live inventory stock (current, reserved, available) OR compare an order’s deterministic ingredient requirements against live stock to identify shortages.',
        parameters: {
          type: 'object',
          properties: {
            orderId: { type: 'string' },
            orderNumber: { type: 'string' },
            search: { type: 'string' },
            category: { type: 'string' },
            lowStockOnly: { type: 'boolean' },
          },
        },
      },
    },
    async execute({ businessId }, args) {
      if (args.orderId || args.orderNumber) {
        const order = await resolveOrderByIdOrNumber(businessId, {
          orderId: args.orderId,
          orderNumber: args.orderNumber,
        });
        return isDemoMode()
          ? demoRepo.checkDemoOrderRequirements(businessId, order.id)
          : checkOrderInventoryRequirements(businessId, order.id);
      }

      const items = isDemoMode()
        ? demoRepo.listDemoIngredients(businessId, {
            search: args.search,
            category: args.category,
            lowStockOnly: args.lowStockOnly ? 'true' : undefined,
          })
        : await listIngredients(businessId, {
            search: args.search,
            category: args.category,
            lowStockOnly: args.lowStockOnly ? 'true' : undefined,
          });

      return {
        isDemo: isDemoMode(),
        totalItems: items.length,
        lowStockCount: items.filter((i) => i.isLowStock).length,
        items: items.map((i) => ({
          id: i.id,
          name: i.name,
          category: i.category,
          currentStock: i.currentStock,
          reservedStock: i.reservedStock,
          availableStock: i.availableStock,
          minimumStock: i.minimumStock,
          unit: i.unit,
          unitCost: i.unitCost,
          isLowStock: i.isLowStock,
          preferredSupplierId: i.preferredSupplierId,
          supplierName: i.supplierName,
        })),
      };
    },
  },
  {
    name: 'get_low_stock_items',
    roles: ['owner', 'manager'],
    schema: getLowStockItemsArgsSchema,
    definition: {
      type: 'function',
      function: {
        name: 'get_low_stock_items',
        description: 'List all active ingredients currently at or below their minimum stock threshold.',
        parameters: { type: 'object', properties: {} },
      },
    },
    async execute({ businessId }) {
      const items = isDemoMode()
        ? demoRepo.listDemoIngredients(businessId, { lowStockOnly: 'true' })
        : await listLowStockAlerts(businessId);
      return {
        isDemo: isDemoMode(),
        count: items.length,
        items: items.map((i) => ({
          id: i.id,
          name: i.name,
          category: i.category,
          currentStock: i.currentStock,
          reservedStock: i.reservedStock,
          availableStock: i.availableStock,
          minimumStock: i.minimumStock,
          unit: i.unit,
          preferredSupplierId: i.preferredSupplierId,
          supplierName: i.supplierName,
        })),
      };
    },
  },
  {
    name: 'get_stock_history',
    roles: ['owner', 'manager'],
    schema: getStockHistoryArgsSchema,
    definition: {
      type: 'function',
      function: {
        name: 'get_stock_history',
        description: 'Retrieve audited stock movement transactions (additions, deductions, wastage, receipts).',
        parameters: {
          type: 'object',
          properties: {
            ingredientId: { type: 'string' },
            ingredientName: { type: 'string' },
            type: {
              type: 'string',
              enum: ['addition', 'deduction', 'adjustment', 'wastage', 'goods_received', 'all'],
            },
            limit: { type: 'integer' },
          },
        },
      },
    },
    async execute({ businessId }, args) {
      let txList = isDemoMode()
        ? demoRepo.listDemoCollection('stockTransactions', businessId)
        : await listStockTransactions(businessId, {
            ingredientId: args.ingredientId,
          });

      if (args.ingredientName) {
        const q = args.ingredientName.trim().toLowerCase();
        txList = txList.filter((t) => String(t.ingredientName || '').toLowerCase().includes(q));
      }
      if (args.type && args.type !== 'all') {
        txList = txList.filter((t) => t.type === args.type);
      }

      const sliced = txList.slice(0, args.limit);
      return {
        isDemo: isDemoMode(),
        count: sliced.length,
        transactions: sliced.map((t) => ({
          id: t.id,
          ingredientId: t.ingredientId,
          ingredientName: t.ingredientName,
          type: t.type,
          quantity: t.quantity,
          previousStock: t.previousStock,
          resultingStock: t.resultingStock ?? t.newStock,
          unit: t.unit,
          reason: t.reason,
          createdAt: t.createdAt,
        })),
      };
    },
  },

  // ================= PROCUREMENT =================
  {
    name: 'list_suppliers',
    roles: ['owner', 'manager'],
    schema: listSuppliersArgsSchema,
    definition: {
      type: 'function',
      function: {
        name: 'list_suppliers',
        description: 'Retrieve active catering suppliers and lead times.',
        parameters: {
          type: 'object',
          properties: {
            search: { type: 'string' },
            category: { type: 'string' },
            status: { type: 'string', enum: ['active', 'inactive', 'all'] },
          },
        },
      },
    },
    async execute({ businessId }, args) {
      const suppliers = isDemoMode()
        ? demoRepo.listDemoCollection('suppliers', businessId)
        : await prisma.supplier.findMany({
            where: {
              businessId,
              ...(args.status !== 'all' ? { status: args.status } : {}),
            },
            orderBy: { name: 'asc' },
          });
      const filtered = suppliers.filter((s) => {
        if (args.status !== 'all' && s.status !== args.status) return false;
        if (args.category && s.category.toLowerCase() !== args.category.toLowerCase()) return false;
        if (args.search) {
          const q = args.search.toLowerCase();
          return s.name.toLowerCase().includes(q) || s.category.toLowerCase().includes(q);
        }
        return true;
      });
      return {
        isDemo: isDemoMode(),
        count: filtered.length,
        suppliers: filtered.map((s) => ({
          id: s.id,
          name: s.name,
          category: s.category,
          leadTimeDays: s.leadTimeDays,
          paymentTerms: s.paymentTerms,
          phone: s.phone,
          status: s.status,
        })),
      };
    },
  },
  {
    name: 'create_purchase_request',
    roles: ['owner', 'manager'],
    mutating: true,
    schema: createPurchaseRequestArgsSchema,
    definition: {
      type: 'function',
      function: {
        name: 'create_purchase_request',
        description:
          'Prepare a Draft Purchase Request and queue a human ApprovalRequest for Owner sign-off. Call with confirmed=false first to preview, then confirmed=true.',
        parameters: {
          type: 'object',
          properties: {
            supplierId: { type: 'string' },
            supplierName: { type: 'string' },
            neededByDate: { type: 'string', description: 'YYYY-MM-DD' },
            relatedOrderId: { type: 'string' },
            notes: { type: 'string' },
            confirmed: { type: 'boolean' },
            idempotencyKey: { type: 'string' },
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  ingredientId: { type: 'string' },
                  ingredientName: { type: 'string' },
                  quantity: { type: 'number' },
                  unit: { type: 'string' },
                },
                required: ['quantity'],
              },
            },
          },
          required: ['neededByDate', 'items'],
        },
      },
    },
    async execute({ businessId, user, conversationId }, args) {
      const demo = isDemoMode();
      const allSuppliers = demo ? demoRepo.listDemoCollection('suppliers', businessId) : null;
      const allIngredients = demo ? demoRepo.listDemoCollection('ingredients', businessId) : null;

      // Resolve ingredients first so preferredSupplierId can assist if supplier wasn't named explicitly
      const resolvedItems = [];
      let inferredSupplierId = null;
      let totalEstimatedCost = 0;

      for (const row of args.items) {
        let ingredient = null;
        if (demo) {
          ingredient = allIngredients.find(
            (i) =>
              i.isActive !== false &&
              ((row.ingredientId && i.id === row.ingredientId) ||
                (row.ingredientName && i.name.toLowerCase() === row.ingredientName.trim().toLowerCase()))
          );
        } else {
          if (row.ingredientId && isValidUuid(row.ingredientId)) {
            ingredient = await prisma.ingredient.findFirst({
              where: { id: row.ingredientId, businessId, isActive: true },
            });
          } else if (row.ingredientName) {
            ingredient = await prisma.ingredient.findFirst({
              where: { businessId, isActive: true, name: { equals: row.ingredientName.trim(), mode: 'insensitive' } },
            });
          }
        }
        if (!ingredient) {
          throw new AppError(
            `Ingredient "${row.ingredientName || row.ingredientId}" not found in inventory.`,
            404,
            'NOT_FOUND'
          );
        }
        if (!inferredSupplierId && ingredient.preferredSupplierId) {
          inferredSupplierId = ingredient.preferredSupplierId;
        }
        const unit = row.unit || ingredient.unit;
        const convertedQty = convertQuantity(Number(row.quantity), unit, ingredient.unit);
        const lineCost = Math.round(convertedQty * Number(ingredient.unitCost || 0) * 100) / 100;
        totalEstimatedCost += lineCost;

        resolvedItems.push({
          ingredientId: ingredient.id,
          name: ingredient.name,
          quantity: Number(row.quantity),
          unit,
          estimatedLineCost: lineCost,
        });
      }

      let supplier = null;
      if (args.supplierId || args.supplierName || inferredSupplierId) {
        const targetSupId = args.supplierId || inferredSupplierId;
        if (demo) {
          supplier = allSuppliers.find(
            (s) =>
              (targetSupId && s.id === targetSupId) ||
              (args.supplierName && s.name.toLowerCase() === args.supplierName.trim().toLowerCase())
          );
        } else {
          if (targetSupId && isValidUuid(targetSupId)) {
            supplier = await prisma.supplier.findFirst({ where: { id: targetSupId, businessId } });
          } else if (args.supplierName) {
            supplier = await prisma.supplier.findFirst({
              where: { businessId, name: { equals: args.supplierName.trim(), mode: 'insensitive' } },
            });
          }
        }
      }

      if (!supplier) {
        throw new AppError(
          'Supplier could not be resolved. Provide supplierId/supplierName or set a preferred supplier.',
          400,
          'VALIDATION_ERROR'
        );
      }

      totalEstimatedCost = Math.round(totalEstimatedCost * 100) / 100;

      if (!args.confirmed) {
        return {
          requiresConfirmation: true,
          actionType: 'create_purchase_request',
          message: `Review Purchase Request Draft for ${supplier.name} (est. INR ${totalEstimatedCost}, needed ${args.neededByDate}) and confirm to save.`,
          preview: {
            supplierId: supplier.id,
            supplierName: supplier.name,
            neededByDate: args.neededByDate,
            estimatedCost: totalEstimatedCost,
            items: resolvedItems,
          },
        };
      }

      const prPayload = {
        supplierId: supplier.id,
        neededByDate: args.neededByDate,
        relatedOrderId: args.relatedOrderId || null,
        status: 'Draft',
        notes: args.notes || 'Drafted via CaterFlow AI (Groq)',
        items: resolvedItems.map((i) => ({
          ingredientId: i.ingredientId,
          quantity: i.quantity,
          unit: i.unit,
        })),
      };

      const createdPr = demo
        ? demoRepo.createDemoPurchaseRequest(businessId, prPayload, user.id)
        : await createPurchaseRequest(businessId, prPayload, user.id);

      const approval = await createApprovalRequestRecord({
        businessId,
        conversationId,
        requestedBy: user.id,
        actionType: 'purchase_request_approval',
        title: `Approve Purchase Request ${createdPr.requestNumber}`,
        description: `Purchase draft for ${createdPr.supplierName} (Est. INR ${createdPr.estimatedCost}, ${resolvedItems.length} item(s)) awaiting human Owner approval.`,
        payload: {
          purchaseRequestId: createdPr.id,
          requestNumber: createdPr.requestNumber,
          supplierId: createdPr.supplierId,
          supplierName: createdPr.supplierName,
          estimatedCost: createdPr.estimatedCost,
          items: resolvedItems,
        },
      });

      if (demo) {
        demoRepo.logDemoActivity({
          businessId,
          actorId: user.id,
          actorType: 'agent',
          action: 'agent.purchase_draft_created',
          entityType: 'PurchaseRequest',
          entityId: createdPr.id,
          summary: `[DEMO] AI Agent drafted ${createdPr.requestNumber} and queued Approval Request`,
        });
      } else {
        await logActivity({
          businessId,
          actorId: user.id,
          actorType: 'agent',
          action: 'agent.purchase_draft_created',
          entityType: 'PurchaseRequest',
          entityId: createdPr.id,
          summary: `AI Agent drafted ${createdPr.requestNumber} and queued Approval Request`,
        });
      }

      return {
        isDemo: demo,
        created: true,
        purchaseRequestId: createdPr.id,
        requestNumber: createdPr.requestNumber,
        approvalStatus: createdPr.approvalStatus,
        approvalRequestId: approval.id,
        supplierName: createdPr.supplierName,
        estimatedCost: createdPr.estimatedCost,
        items: createdPr.items,
        message: `Draft ${createdPr.requestNumber} saved and queued for human Owner approval (${approval.id}).`,
      };
    },
  },
  {
    name: 'get_pending_approvals',
    roles: ['owner', 'manager'],
    schema: getPendingApprovalsArgsSchema,
    definition: {
      type: 'function',
      function: {
        name: 'get_pending_approvals',
        description: 'List human approval requests and purchase requests currently awaiting Owner sign-off.',
        parameters: {
          type: 'object',
          properties: {
            status: { type: 'string', enum: ['pending', 'approved', 'rejected', 'all'] },
          },
        },
      },
    },
    async execute({ businessId }, args) {
      const approvals = await listApprovalRequestsForBusiness(businessId, args.status);
      const prs = isDemoMode()
        ? demoRepo.listDemoCollection('purchaseRequests', businessId)
        : await listPurchaseRequests(businessId, {});
      const pendingPrs = prs.filter((pr) => ['Draft', 'Pending Approval'].includes(pr.approvalStatus));

      return {
        isDemo: isDemoMode(),
        pendingApprovalsCount: approvals.filter((a) => a.status === 'pending').length,
        approvals: approvals.map((a) => ({
          id: a.id,
          actionType: a.actionType,
          title: a.title,
          description: a.description,
          status: a.status,
          requestedBy: a.requester?.name || a.requestedBy,
          reviewedBy: a.reviewer?.name || a.reviewedBy,
          createdAt: a.createdAt,
          reviewedAt: a.reviewedAt,
        })),
        pendingPurchaseRequests: pendingPrs.map((pr) => ({
          id: pr.id,
          requestNumber: pr.requestNumber,
          supplierName: pr.supplierName,
          approvalStatus: pr.approvalStatus,
          estimatedCost: pr.estimatedCost,
          neededByDate: pr.neededByDate,
        })),
      };
    },
  },
  {
    name: 'get_purchase_requests',
    roles: ['owner', 'manager'],
    schema: getPurchaseRequestsArgsSchema,
    definition: {
      type: 'function',
      function: {
        name: 'get_purchase_requests',
        description: 'Retrieve purchase requests and approval statuses.',
        parameters: {
          type: 'object',
          properties: {
            approvalStatus: { type: 'string' },
            requestNumber: { type: 'string' },
            limit: { type: 'integer' },
          },
        },
      },
    },
    async execute({ businessId }, args) {
      let prs = isDemoMode()
        ? demoRepo.listDemoCollection('purchaseRequests', businessId)
        : await listPurchaseRequests(businessId, { approvalStatus: args.approvalStatus });

      if (isDemoMode() && args.approvalStatus) {
        prs = prs.filter((p) => p.approvalStatus === args.approvalStatus);
      }
      if (args.requestNumber) {
        const ref = args.requestNumber.trim().toLowerCase();
        prs = prs.filter((p) => p.requestNumber.toLowerCase() === ref);
      }
      return {
        isDemo: isDemoMode(),
        count: prs.length,
        purchaseRequests: prs.slice(0, args.limit),
      };
    },
  },

  // ================= STAFF & TASKS =================
  {
    name: 'get_staff_availability',
    roles: ['owner', 'manager'],
    schema: getStaffAvailabilityArgsSchema,
    definition: {
      type: 'function',
      function: {
        name: 'get_staff_availability',
        description: 'Check staff directory, roles, skills, and date availability.',
        parameters: {
          type: 'object',
          properties: {
            role: { type: 'string', enum: ['owner', 'manager', 'kitchen_staff', 'inventory_staff', 'all'] },
            availability: { type: 'string', enum: ['available', 'busy', 'on_leave', 'all'] },
            date: { type: 'string' },
          },
        },
      },
    },
    async execute({ businessId }, args) {
      let staff = isDemoMode()
        ? demoRepo.listDemoStaff(businessId)
        : await listBusinessStaff(businessId);
      staff = staff.filter((u) => {
        if (!u.isActive) return false;
        if (args.role && args.role !== 'all' && u.role !== args.role) return false;
        const st = u.availability?.status || 'available';
        if (args.availability && args.availability !== 'all' && st !== args.availability) return false;
        return true;
      });
      return {
        isDemo: isDemoMode(),
        count: staff.length,
        staff: staff.map((u) => ({
          id: u.id,
          name: u.name,
          role: u.role,
          shift: u.shift,
          availabilityStatus: u.availability?.status || 'available',
          unavailableDates: u.availability?.unavailableDates || [],
          isAvailableOnRequestedDate: args.date
            ? !(u.availability?.unavailableDates || []).includes(args.date)
            : undefined,
        })),
      };
    },
  },
  {
    name: 'create_kitchen_task',
    roles: ['owner', 'manager'],
    mutating: true,
    schema: createKitchenTaskArgsSchema,
    definition: {
      type: 'function',
      function: {
        name: 'create_kitchen_task',
        description: 'Create and assign a kitchen preparation task. Preview with confirmed=false first.',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            description: { type: 'string' },
            dueDate: { type: 'string' },
            priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
            assignedTo: { type: 'string' },
            assignedToName: { type: 'string' },
            eventId: { type: 'string' },
            orderId: { type: 'string' },
            confirmed: { type: 'boolean' },
            idempotencyKey: { type: 'string' },
          },
          required: ['title', 'dueDate'],
        },
      },
    },
    async execute({ businessId, user }, args) {
      const demo = isDemoMode();
      let resolvedAssignedTo = args.assignedTo || null;
      let resolvedAssignedToName = args.assignedToName || '';

      if (!resolvedAssignedTo && resolvedAssignedToName) {
        const staffMember = demo
          ? demoRepo
              .listDemoStaff(businessId)
              .find((u) => u.name.toLowerCase() === resolvedAssignedToName.trim().toLowerCase())
          : await prisma.user.findFirst({
              where: {
                businessId,
                isActive: true,
                name: { equals: resolvedAssignedToName.trim(), mode: 'insensitive' },
              },
            });
        if (!staffMember) {
          throw new AppError(`Staff member "${resolvedAssignedToName}" not found.`, 404, 'NOT_FOUND');
        }
        resolvedAssignedTo = staffMember.id;
        resolvedAssignedToName = staffMember.name;
      }

      if (!args.confirmed) {
        return {
          requiresConfirmation: true,
          actionType: 'create_kitchen_task',
          message: `Review task "${args.title}" assigned to ${resolvedAssignedToName || 'Unassigned'} (due ${args.dueDate}) and confirm.`,
          preview: {
            title: args.title,
            description: args.description,
            dueDate: args.dueDate,
            priority: args.priority,
            assignedToName: resolvedAssignedToName || 'Unassigned',
          },
        };
      }

      const payload = {
        title: args.title,
        description: args.description || '',
        dueDate: args.dueDate,
        priority: args.priority,
        assignedTo: resolvedAssignedTo,
        eventId: args.eventId || null,
        orderId: args.orderId || null,
      };

      const task = demo
        ? demoRepo.createDemoTask(businessId, payload, user.id)
        : await createTask(businessId, payload, user.id);

      if (demo) {
        demoRepo.logDemoActivity({
          businessId,
          actorId: user.id,
          actorType: 'agent',
          action: 'agent.task_created',
          entityType: 'StaffTask',
          entityId: task.id,
          summary: `[DEMO] AI Agent created task "${task.title}"`,
        });
      } else {
        await logActivity({
          businessId,
          actorId: user.id,
          actorType: 'agent',
          action: 'agent.task_created',
          entityType: 'StaffTask',
          entityId: task.id,
          summary: `AI Agent created task "${task.title}"`,
        });
      }

      return {
        isDemo: demo,
        created: true,
        id: task.id,
        title: task.title,
        assignedToName: task.assignedToName || 'Unassigned',
        dueDate: task.dueDate,
        priority: task.priority,
        status: task.status,
      };
    },
  },
  {
    name: 'get_pending_tasks',
    roles: ['owner', 'manager'],
    schema: getPendingTasksArgsSchema,
    definition: {
      type: 'function',
      function: {
        name: 'get_pending_tasks',
        description: 'Retrieve pending, in-progress, or blocked kitchen tasks.',
        parameters: {
          type: 'object',
          properties: {
            dueTodayOnly: { type: 'boolean' },
            assignedToName: { type: 'string' },
            limit: { type: 'integer' },
          },
        },
      },
    },
    async execute({ businessId, user }, args) {
      let tasks = isDemoMode()
        ? demoRepo.listDemoTasks(businessId, user, {})
        : await listTasksForUser(businessId, user, {});

      tasks = tasks.filter((t) => t.status !== 'Completed');
      if (args.dueTodayOnly) {
        const today = new Date().toISOString().slice(0, 10);
        tasks = tasks.filter((t) => String(t.dueDate || '').slice(0, 10) <= today);
      }
      if (args.assignedToName) {
        const q = args.assignedToName.trim().toLowerCase();
        tasks = tasks.filter((t) => String(t.assignedToName || '').toLowerCase().includes(q));
      }

      return {
        isDemo: isDemoMode(),
        count: tasks.length,
        tasks: tasks.slice(0, args.limit),
      };
    },
  },
  {
    name: 'get_overdue_tasks',
    roles: ['owner', 'manager'],
    schema: getOverdueTasksArgsSchema,
    definition: {
      type: 'function',
      function: {
        name: 'get_overdue_tasks',
        description: 'Retrieve overdue incomplete kitchen tasks.',
        parameters: {
          type: 'object',
          properties: { limit: { type: 'integer' } },
        },
      },
    },
    async execute({ businessId, user }, args) {
      const tasks = isDemoMode()
        ? demoRepo.listDemoTasks(businessId, user, { overdue: 'true' })
        : await listOverdueTasksForUser(businessId, user);
      return {
        isDemo: isDemoMode(),
        count: tasks.length,
        tasks: tasks.slice(0, args.limit),
      };
    },
  },

  // ================= REPORTS & DIAGNOSTICS =================
  {
    name: 'generate_event_report',
    roles: ['owner', 'manager'],
    schema: generateEventReportArgsSchema,
    definition: {
      type: 'function',
      function: {
        name: 'generate_event_report',
        description:
          'Generate event-wise cost, revenue, estimated approved-recipe expense, and operational risk report.',
        parameters: {
          type: 'object',
          properties: {
            startDate: { type: 'string' },
            endDate: { type: 'string' },
            eventType: { type: 'string' },
            orderStatus: { type: 'string' },
            paymentStatus: { type: 'string' },
          },
        },
      },
    },
    async execute({ businessId }, args) {
      const [eventReport, calendarData] = await Promise.all([
        getEventCostReport(businessId, args),
        isDemoMode()
          ? demoRepo.listDemoEventsWithDiagnostics(businessId)
          : listEventsWithDiagnostics(businessId),
      ]);
      return {
        ...eventReport,
        overlaps: calendarData.overlaps || [],
        staffWarnings: calendarData.staffWarnings || [],
      };
    },
  },
  {
    name: 'generate_daily_report',
    roles: ['owner', 'manager'],
    schema: generateDailyReportArgsSchema,
    definition: {
      type: 'function',
      function: {
        name: 'generate_daily_report',
        description:
          'Generate daily operations report (dateScopedFinancials for targetDate plus overallFinancials across all active business orders, tasks, stock movements, low-stock & overdue risks).',
        parameters: {
          type: 'object',
          properties: {
            date: { type: 'string', description: 'YYYY-MM-DD (defaults to today)' },
          },
        },
      },
    },
    async execute({ businessId }, args) {
      const [daily, summary, lowStock] = await Promise.all([
        getDailyReport(businessId, args),
        isDemoMode() ? demoRepo.getDemoOperationsSummary(businessId) : getOperationsSummaryReport(businessId),
        isDemoMode()
          ? demoRepo.listDemoIngredients(businessId, { lowStockOnly: 'true' })
          : listLowStockAlerts(businessId),
      ]);
      const overallFinancials = daily.overallFinancials || summary.financials;
      return {
        ...daily,
        dateScopedFinancials: daily.financials,
        overallFinancials,
        financialSnapshot: overallFinancials,
        financialScopeNote:
          'dateScopedFinancials reflects only orders with eventDate === date; overallFinancials reflects all non-cancelled business orders (quotedAmount, recordedRevenue, outstandingPayments).',
        operationsSummary: summary,
        lowStockAlerts: lowStock.slice(0, 10).map((i) => ({
          name: i.name,
          availableStock: i.availableStock,
          minimumStock: i.minimumStock,
          unit: i.unit,
        })),
      };
    },
  },
];

// Backward-compatible aliases so existing tests and callers continue working smoothly
const TOOL_ALIASES = {
  list_orders: 'get_upcoming_orders',
  get_menu_and_recipes: 'get_menu_items',
  calculate_order_ingredients: 'calculate_ingredients',
  check_inventory_and_shortages: 'check_inventory',
  create_purchase_request_draft: 'create_purchase_request',
  create_and_assign_task: 'create_kitchen_task',
  get_events_and_conflicts: 'generate_event_report',
  get_operational_summary: 'generate_daily_report',
};

const TOOL_MAP = new Map(AGENT_TOOL_REGISTRY.map((tool) => [tool.name, tool]));

function resolveToolByName(name) {
  const canonical = TOOL_ALIASES[name] || name;
  return TOOL_MAP.get(canonical) || null;
}

export function getGroqToolDefinitionsForRole(role) {
  return AGENT_TOOL_REGISTRY.filter((tool) => tool.roles.includes(role)).map(
    (tool) => tool.definition
  );
}

export function getRegisteredToolNames() {
  return AGENT_TOOL_REGISTRY.map((tool) => tool.name);
}

export async function executeAgentTool({ toolName, rawArguments, context }) {
  return runSecureToolExecution({
    toolName,
    rawArguments,
    context,
    resolveTool: resolveToolByName,
  });
}
