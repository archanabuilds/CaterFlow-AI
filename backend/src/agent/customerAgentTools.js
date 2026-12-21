import crypto from 'node:crypto';
import { z } from 'zod';
import {
  getPublicPackageDetails,
  listPublicFoodCatalogue,
  listPublicPackages,
} from '../services/catalogueService.js';
import { submitCustomerPortalOrder } from '../services/customerOrderService.js';
import { evaluateBulkDiscount } from '../services/discountEngine.js';
import { listPublicBulkDiscountTiers } from '../services/discountService.js';
import {
  calculateCustomerPackageQuote,
  createPublicQuotation,
  getPackageCustomizationOptions,
} from '../services/pricingService.js';
import { AppError } from '../utils/AppError.js';
import { customerOrderSubmissionSchema } from '../validators/schemas.js';

export const CUSTOMER_ALLOWED_TOOL_NAMES = new Set([
  'get_available_packages',
  'get_package_details',
  'get_available_menu_items',
  'get_menu_item_details',
  'calculate_customized_menu_price',
  'calculate_bulk_discount',
  'get_customer_quotation',
  'prepare_customer_order',
  'submit_customer_order',
]);

export const CUSTOMER_TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'get_available_packages',
      description:
        'List active catering packages visible to customers. Can filter by dietaryType (veg/non_veg/mixed), category, search text, guestCount, and budget limits (verified with backend pricing + bulk discounts).',
      parameters: {
        type: 'object',
        properties: {
          dietaryType: { type: 'string', enum: ['all', 'veg', 'non_veg', 'mixed'] },
          category: { type: 'string' },
          search: { type: 'string' },
          guestCount: { type: 'integer', minimum: 1 },
          maxPerPlateBudget: { type: 'number', minimum: 1 },
          maxTotalBudget: { type: 'number', minimum: 1 },
          eventType: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_package_details',
      description:
        'Get detailed package information including included default dishes, mandatory/optional status, removal credits, and eligible paid customization add-on dishes.',
      parameters: {
        type: 'object',
        properties: {
          packageId: { type: 'string', description: 'UUID of the catering package' },
        },
        required: ['packageId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_available_menu_items',
      description:
        'List customer-visible dishes from the food catalogue. Supports filtering by category, dietary (veg/non_veg), packageCategory, or search keyword.',
      parameters: {
        type: 'object',
        properties: {
          category: { type: 'string' },
          dietary: { type: 'string', enum: ['all', 'veg', 'non_veg'] },
          packageCategory: { type: 'string' },
          search: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_menu_item_details',
      description:
        'Get detailed customer-safe information for a single dish (description, category, dietary label, price adjustment, optional package-specific rate).',
      parameters: {
        type: 'object',
        properties: {
          menuItemId: { type: 'string', description: 'UUID of the menu item' },
          packageId: { type: 'string', description: 'Optional package UUID for package-specific pricing' },
        },
        required: ['menuItemId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calculate_customized_menu_price',
      description:
        'Authoritatively calculate customized menu price per plate, additions/removals/replacements adjustments, subtotal, applicable bulk discount, and final estimated total.',
      parameters: {
        type: 'object',
        properties: {
          packageId: { type: 'string' },
          guestCount: { type: 'integer', minimum: 1 },
          eventType: { type: 'string' },
          evaluationDate: { type: 'string', description: 'Optional YYYY-MM-DD date' },
          addedMenuItemIds: { type: 'array', items: { type: 'string' } },
          removedDefaultItemIds: { type: 'array', items: { type: 'string' } },
          replacements: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                removeMenuItemId: { type: 'string' },
                addMenuItemId: { type: 'string' },
              },
              required: ['removeMenuItemId', 'addMenuItemId'],
            },
          },
        },
        required: ['packageId', 'guestCount'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calculate_bulk_discount',
      description:
        'Check active bulk discount tiers and compute the exact discount amount for a guest count and subtotal (or package).',
      parameters: {
        type: 'object',
        properties: {
          guestCount: { type: 'integer', minimum: 1 },
          subtotal: { type: 'number', minimum: 0 },
          packageId: { type: 'string' },
          eventType: { type: 'string' },
          evaluationDate: { type: 'string' },
        },
        required: ['guestCount'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_customer_quotation',
      description:
        'Generate a complete itemized catering quotation preview (and optionally save a formal QTN snapshot when customerName & phone are provided and saveSnapshot is true).',
      parameters: {
        type: 'object',
        properties: {
          packageId: { type: 'string' },
          guestCount: { type: 'integer', minimum: 1 },
          eventType: { type: 'string' },
          evaluationDate: { type: 'string' },
          addedMenuItemIds: { type: 'array', items: { type: 'string' } },
          removedDefaultItemIds: { type: 'array', items: { type: 'string' } },
          replacements: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                removeMenuItemId: { type: 'string' },
                addMenuItemId: { type: 'string' },
              },
              required: ['removeMenuItemId', 'addMenuItemId'],
            },
          },
          saveSnapshot: { type: 'boolean' },
          customerName: { type: 'string' },
          phone: { type: 'string' },
          venue: { type: 'string' },
          eventDate: { type: 'string' },
          eventTime: { type: 'string' },
          mealType: { type: 'string' },
        },
        required: ['packageId', 'guestCount'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'prepare_customer_order',
      description:
        'Validate all customer, event, package, and customized menu details, recalculate final price and bulk discount, and store a prepared draft order for explicit customer confirmation before submission.',
      parameters: {
        type: 'object',
        properties: {
          packageId: { type: 'string' },
          guestCount: { type: 'integer', minimum: 1 },
          customerName: { type: 'string' },
          phone: { type: 'string' },
          email: { type: 'string' },
          eventType: { type: 'string' },
          eventDate: { type: 'string', description: 'YYYY-MM-DD' },
          eventTime: { type: 'string', description: 'HH:mm' },
          venue: { type: 'string' },
          mealType: { type: 'string', enum: ['Breakfast', 'Lunch', 'Dinner', 'Snacks / High Tea'] },
          dietaryRequirements: { type: 'string' },
          specialInstructions: { type: 'string' },
          addedMenuItemIds: { type: 'array', items: { type: 'string' } },
          removedDefaultItemIds: { type: 'array', items: { type: 'string' } },
          replacements: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                removeMenuItemId: { type: 'string' },
                addMenuItemId: { type: 'string' },
              },
              required: ['removeMenuItemId', 'addMenuItemId'],
            },
          },
        },
        required: ['packageId', 'guestCount'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'submit_customer_order',
      description:
        'Submit a confirmed customer catering order enquiry into CaterFlow after the customer has explicitly reviewed and confirmed the prepared summary.',
      parameters: {
        type: 'object',
        properties: {
          confirmed: {
            type: 'boolean',
            description: 'Must be true only after the user explicitly confirmed the prepared order summary.',
          },
          idempotencyKey: { type: 'string' },
          packageId: { type: 'string' },
          guestCount: { type: 'integer', minimum: 1 },
          customerName: { type: 'string' },
          phone: { type: 'string' },
          email: { type: 'string' },
          eventType: { type: 'string' },
          eventDate: { type: 'string' },
          eventTime: { type: 'string' },
          venue: { type: 'string' },
          mealType: { type: 'string', enum: ['Breakfast', 'Lunch', 'Dinner', 'Snacks / High Tea'] },
          dietaryRequirements: { type: 'string' },
          specialInstructions: { type: 'string' },
          addedMenuItemIds: { type: 'array', items: { type: 'string' } },
          removedDefaultItemIds: { type: 'array', items: { type: 'string' } },
          replacements: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                removeMenuItemId: { type: 'string' },
                addMenuItemId: { type: 'string' },
              },
              required: ['removeMenuItemId', 'addMenuItemId'],
            },
          },
        },
        required: ['confirmed'],
      },
    },
  },
];

const replacementSchema = z.object({
  removeMenuItemId: z.string().trim().min(1),
  addMenuItemId: z.string().trim().min(1),
});

const getAvailablePackagesArgsSchema = z.object({
  dietaryType: z.enum(['all', 'veg', 'non_veg', 'mixed']).optional().default('all'),
  category: z.string().trim().optional(),
  search: z.string().trim().optional(),
  guestCount: z.coerce.number().int().min(1).max(50000).optional(),
  maxPerPlateBudget: z.coerce.number().positive().optional(),
  maxTotalBudget: z.coerce.number().positive().optional(),
  eventType: z.string().trim().optional().default(''),
});

const getPackageDetailsArgsSchema = z.object({
  packageId: z.string().trim().min(1, 'packageId is required'),
});

const getAvailableMenuItemsArgsSchema = z.object({
  category: z.string().trim().optional(),
  dietary: z.enum(['all', 'veg', 'non_veg']).optional().default('all'),
  packageCategory: z.string().trim().optional(),
  search: z.string().trim().optional(),
});

const getMenuItemDetailsArgsSchema = z.object({
  menuItemId: z.string().trim().min(1, 'menuItemId is required'),
  packageId: z.string().trim().optional(),
});

const calculateCustomizedMenuPriceArgsSchema = z.object({
  packageId: z.string().trim().min(1, 'packageId is required'),
  guestCount: z.coerce.number().int().min(1).max(50000),
  eventType: z.string().trim().optional().default(''),
  evaluationDate: z.string().trim().optional().nullable(),
  addedMenuItemIds: z.array(z.string().trim().min(1)).optional().default([]),
  removedDefaultItemIds: z.array(z.string().trim().min(1)).optional().default([]),
  replacements: z.array(replacementSchema).optional().default([]),
});

const calculateBulkDiscountArgsSchema = z.object({
  guestCount: z.coerce.number().int().min(1).max(50000),
  subtotal: z.coerce.number().min(0).optional(),
  packageId: z.string().trim().optional(),
  eventType: z.string().trim().optional().default(''),
  evaluationDate: z.string().trim().optional().nullable(),
});

const getCustomerQuotationArgsSchema = calculateCustomizedMenuPriceArgsSchema.extend({
  saveSnapshot: z.boolean().optional().default(false),
  customerName: z.string().trim().optional(),
  phone: z.string().trim().optional(),
  venue: z.string().trim().optional(),
  eventDate: z.string().trim().optional(),
  eventTime: z.string().trim().optional(),
  mealType: z.string().trim().optional(),
});

const prepareCustomerOrderArgsSchema = z.object({
  packageId: z.string().trim().min(1, 'packageId is required'),
  guestCount: z.coerce.number().int().min(1).max(50000),
  customerName: z.string().trim().optional().default(''),
  phone: z.string().trim().optional().default(''),
  email: z.string().trim().optional().default(''),
  eventType: z.string().trim().optional().default(''),
  eventDate: z.string().trim().optional().default(''),
  eventTime: z.string().trim().optional().default(''),
  venue: z.string().trim().optional().default(''),
  mealType: z.enum(['Breakfast', 'Lunch', 'Dinner', 'Snacks / High Tea']).optional().default('Lunch'),
  dietaryRequirements: z.string().trim().optional().default(''),
  specialInstructions: z.string().trim().optional().default(''),
  addedMenuItemIds: z.array(z.string().trim().min(1)).optional().default([]),
  removedDefaultItemIds: z.array(z.string().trim().min(1)).optional().default([]),
  replacements: z.array(replacementSchema).optional().default([]),
});

const submitCustomerOrderArgsSchema = z.object({
  confirmed: z.boolean().optional().default(false),
  idempotencyKey: z.string().trim().optional(),
  packageId: z.string().trim().optional(),
  guestCount: z.coerce.number().int().min(1).max(50000).optional(),
  customerName: z.string().trim().optional(),
  phone: z.string().trim().optional(),
  email: z.string().trim().optional(),
  eventType: z.string().trim().optional(),
  eventDate: z.string().trim().optional(),
  eventTime: z.string().trim().optional(),
  venue: z.string().trim().optional(),
  mealType: z.enum(['Breakfast', 'Lunch', 'Dinner', 'Snacks / High Tea']).optional(),
  dietaryRequirements: z.string().trim().optional(),
  specialInstructions: z.string().trim().optional(),
  addedMenuItemIds: z.array(z.string().trim().min(1)).optional(),
  removedDefaultItemIds: z.array(z.string().trim().min(1)).optional(),
  replacements: z.array(replacementSchema).optional(),
});

function parseToolArgs(rawArguments) {
  if (rawArguments == null) return {};
  if (typeof rawArguments === 'object' && !Array.isArray(rawArguments)) {
    return rawArguments;
  }
  try {
    const parsed = JSON.parse(String(rawArguments));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed;
    }
    throw new Error('Tool arguments must be a JSON object.');
  } catch {
    throw new AppError('Invalid tool arguments received from AI assistant.', 400, 'INVALID_TOOL_ARGUMENTS');
  }
}

function validateWithSchema(schema, rawArgs) {
  const parsed = schema.safeParse(rawArgs);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ');
    throw new AppError(`Invalid tool parameters: ${issues}`, 400, 'INVALID_TOOL_ARGUMENTS');
  }
  return parsed.data;
}

function sanitizePackageSummary(pkg, verifiedQuote = null) {
  return {
    id: pkg.id,
    name: pkg.name,
    description: pkg.description || '',
    foodCategory: pkg.foodCategory,
    dietaryType: pkg.dietaryType,
    basePricePerPlate: Number(pkg.basePricePerPlate || 0),
    minimumGuestCount: pkg.minimumGuestCount ?? 1,
    defaultItemCount: Array.isArray(pkg.defaultItems) ? pkg.defaultItems.length : 0,
    defaultItems: (pkg.defaultItems || []).map((item) => ({
      menuItemId: item.menuItemId,
      name: item.name,
      category: item.category,
      isVegetarian: Boolean(item.isVegetarian),
      isMandatory: Boolean(item.isMandatory),
      removalCreditPerPlate: Number(item.removalCreditPerPlate || 0),
    })),
    ...(verifiedQuote ? { verifiedQuote } : {}),
  };
}

function deriveDraftHash(draftPayload) {
  const canonical = JSON.stringify({
    packageId: draftPayload.packageId,
    guestCount: draftPayload.guestCount,
    customerName: draftPayload.customerName,
    phone: draftPayload.phone,
    eventType: draftPayload.eventType,
    eventDate: draftPayload.eventDate,
    eventTime: draftPayload.eventTime,
    venue: draftPayload.venue,
    addedMenuItemIds: [...(draftPayload.addedMenuItemIds || [])].sort(),
    removedDefaultItemIds: [...(draftPayload.removedDefaultItemIds || [])].sort(),
    replacements: [...(draftPayload.replacements || [])].sort((a, b) =>
      `${a.removeMenuItemId}:${a.addMenuItemId}`.localeCompare(`${b.removeMenuItemId}:${b.addMenuItemId}`)
    ),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 20);
}

export async function executeCustomerAgentTool({ toolName, rawArguments, context = {} }) {
  if (!CUSTOMER_ALLOWED_TOOL_NAMES.has(toolName)) {
    throw new AppError(
      `Tool "${toolName}" is restricted and cannot be accessed in the customer portal.`,
      403,
      'CUSTOMER_TOOL_FORBIDDEN'
    );
  }

  const businessId = context.businessId;
  const parsedArgs = parseToolArgs(rawArguments);

  if (toolName === 'get_available_packages') {
    const args = validateWithSchema(getAvailablePackagesArgsSchema, parsedArgs);
    const catalog = await listPublicPackages({
      businessId,
      dietaryType: args.dietaryType,
      category: args.category,
      search: args.search,
    });

    const enriched = [];
    for (const pkg of catalog.packages) {
      let verifiedQuote = null;
      const effectiveGuestCount =
        args.guestCount != null
          ? Math.max(Number(args.guestCount), Number(pkg.minimumGuestCount || 1))
          : null;

      if (effectiveGuestCount != null) {
        if (args.guestCount < Number(pkg.minimumGuestCount || 1)) {
          continue;
        }
        try {
          const quoteResult = await calculateCustomerPackageQuote({
            businessId,
            packageId: pkg.id,
            guestCount: effectiveGuestCount,
            eventType: args.eventType || '',
          });
          verifiedQuote = quoteResult.quote.breakdown;
        } catch {
          continue;
        }

        if (
          args.maxPerPlateBudget != null &&
          Number(verifiedQuote.finalPricePerPlate) > args.maxPerPlateBudget
        ) {
          continue;
        }
        if (
          args.maxTotalBudget != null &&
          Number(verifiedQuote.finalEstimatedAmount) > args.maxTotalBudget
        ) {
          continue;
        }
      }

      enriched.push(sanitizePackageSummary(pkg, verifiedQuote));
    }

    if (args.maxTotalBudget != null || args.maxPerPlateBudget != null) {
      enriched.sort((a, b) => {
        const aCost = a.verifiedQuote?.finalEstimatedAmount ?? a.basePricePerPlate;
        const bCost = b.verifiedQuote?.finalEstimatedAmount ?? b.basePricePerPlate;
        return bCost - aCost;
      });
    }

    return {
      result: {
        isDemo: catalog.isDemo,
        totalPackages: enriched.length,
        packages: enriched,
      },
      uiEffects: {
        recommendations: enriched.slice(0, 4).map((pkg) => ({
          packageId: pkg.id,
          name: pkg.name,
          dietaryType: pkg.dietaryType,
          foodCategory: pkg.foodCategory,
          basePricePerPlate: pkg.basePricePerPlate,
          minimumGuestCount: pkg.minimumGuestCount,
          defaultItemCount: pkg.defaultItemCount,
          verifiedQuote: pkg.verifiedQuote || null,
        })),
      },
    };
  }

  if (toolName === 'get_package_details') {
    const args = validateWithSchema(getPackageDetailsArgsSchema, parsedArgs);
    const [details, customization] = await Promise.all([
      getPublicPackageDetails(args.packageId, { businessId }),
      getPackageCustomizationOptions(args.packageId, { businessId }),
    ]);
    return {
      result: {
        isDemo: details.isDemo,
        package: {
          id: details.package.id,
          name: details.package.name,
          description: details.package.description,
          foodCategory: details.package.foodCategory,
          dietaryType: details.package.dietaryType,
          basePricePerPlate: details.package.basePricePerPlate,
          minimumGuestCount: details.package.minimumGuestCount,
          minSelectableItems: details.package.minSelectableItems,
          maxSelectableItems: details.package.maxSelectableItems,
        },
        defaultItems: customization.defaultItems.map((d) => ({
          menuItemId: d.menuItemId,
          name: d.name,
          category: d.category,
          isVegetarian: d.isVegetarian,
          isMandatory: d.isMandatory,
          removalCreditPerPlate: d.removalCreditPerPlate,
          replaceableGroup: d.replaceableGroup || null,
        })),
        availableAdditions: customization.availableAdditions.map((a) => ({
          menuItemId: a.menuItemId,
          name: a.name,
          category: a.category,
          isVegetarian: a.isVegetarian,
          pricePerPlate: a.pricePerPlate,
          description: a.description || '',
        })),
        baselineQuote: customization.baselineQuote?.breakdown || null,
      },
    };
  }

  if (toolName === 'get_available_menu_items') {
    const args = validateWithSchema(getAvailableMenuItemsArgsSchema, parsedArgs);
    const catalogue = await listPublicFoodCatalogue({
      businessId,
      category: args.category,
      dietary: args.dietary,
      packageCategory: args.packageCategory,
      search: args.search,
    });
    return {
      result: {
        isDemo: catalogue.isDemo,
        categories: catalogue.categories,
        totalItems: catalogue.items.length,
        items: catalogue.items.slice(0, 60).map((item) => ({
          menuItemId: item.id,
          name: item.name,
          category: item.category,
          dietaryLabel: item.dietaryLabel,
          isVegetarian: item.isVegetarian,
          priceAdjustmentPerPlate: item.priceAdjustmentPerPlate,
          description: item.description,
          allergens: item.allergens,
        })),
      },
    };
  }

  if (toolName === 'get_menu_item_details') {
    const args = validateWithSchema(getMenuItemDetailsArgsSchema, parsedArgs);
    const catalogue = await listPublicFoodCatalogue({ businessId });
    const found = catalogue.items.find((item) => item.id === args.menuItemId);
    if (!found) {
      throw new AppError('Menu item not found or unavailable to customers.', 404, 'NOT_FOUND');
    }

    let packagePricing = null;
    if (args.packageId) {
      const options = await getPackageCustomizationOptions(args.packageId, { businessId });
      const def = options.defaultItems.find((d) => d.menuItemId === found.id);
      const add = options.availableAdditions.find((a) => a.menuItemId === found.id);
      if (def) {
        packagePricing = {
          roleInPackage: 'default_included',
          isMandatory: def.isMandatory,
          removalCreditPerPlate: def.removalCreditPerPlate,
        };
      } else if (add) {
        packagePricing = {
          roleInPackage: 'eligible_addition',
          pricePerPlate: add.pricePerPlate,
        };
      } else {
        packagePricing = {
          roleInPackage: 'not_eligible_for_this_package',
        };
      }
    }

    return {
      result: {
        isDemo: catalogue.isDemo,
        item: {
          menuItemId: found.id,
          name: found.name,
          category: found.category,
          mealType: found.mealType,
          dietaryLabel: found.dietaryLabel,
          isVegetarian: found.isVegetarian,
          priceAdjustmentPerPlate: found.priceAdjustmentPerPlate,
          description: found.description,
          allergens: found.allergens,
        },
        packagePricing,
      },
    };
  }

  if (toolName === 'calculate_customized_menu_price') {
    const args = validateWithSchema(calculateCustomizedMenuPriceArgsSchema, parsedArgs);
    const quoteRes = await calculateCustomerPackageQuote({
      businessId,
      packageId: args.packageId,
      guestCount: args.guestCount,
      eventType: args.eventType,
      evaluationDate: args.evaluationDate || null,
      addedMenuItemIds: args.addedMenuItemIds,
      removedDefaultItemIds: args.removedDefaultItemIds,
      replacements: args.replacements,
    });

    const quotePayload = {
      isDemo: quoteRes.isDemo,
      isEstimate: true,
      packageId: quoteRes.quote.packageId,
      packageName: quoteRes.quote.packageName,
      guestCount: quoteRes.quote.guestCount,
      breakdown: quoteRes.quote.breakdown,
      counts: quoteRes.quote.counts,
      selectedItems: quoteRes.quote.selectedItems.map((i) => ({
        menuItemId: i.menuItemId,
        name: i.name,
        category: i.category,
        isVegetarian: i.isVegetarian,
        pricingType: i.pricingType,
        priceAdjustmentPerPlate: i.priceAdjustmentPerPlate,
      })),
      removedItems: quoteRes.quote.removedItems,
      replacements: quoteRes.quote.replacements,
    };

    return {
      result: quotePayload,
      uiEffects: {
        quotePreview: quotePayload,
      },
    };
  }

  if (toolName === 'calculate_bulk_discount') {
    const args = validateWithSchema(calculateBulkDiscountArgsSchema, parsedArgs);
    if (args.packageId && args.subtotal == null) {
      const quoteRes = await calculateCustomerPackageQuote({
        businessId,
        packageId: args.packageId,
        guestCount: args.guestCount,
        eventType: args.eventType,
        evaluationDate: args.evaluationDate || null,
      });
      const tiers = await listPublicBulkDiscountTiers({ businessId });
      return {
        result: {
          isDemo: quoteRes.isDemo,
          guestCount: args.guestCount,
          packageName: quoteRes.quote.packageName,
          subtotal: quoteRes.quote.breakdown.subtotal,
          discountAmount: quoteRes.quote.breakdown.discountAmount,
          discountLabel: quoteRes.quote.breakdown.discountLabel,
          appliedRule: quoteRes.quote.breakdown.appliedDiscountRule,
          finalEstimatedAmount: quoteRes.quote.breakdown.finalEstimatedAmount,
          availableTiers: tiers.tiers,
        },
      };
    }

    const tiers = await listPublicBulkDiscountTiers({ businessId });
    let pkgMeta = {};
    if (args.packageId) {
      const pkgDetails = await getPublicPackageDetails(args.packageId, { businessId });
      pkgMeta = pkgDetails.package;
    }

    const subtotal = Number(args.subtotal ?? 0);
    const evalResult = evaluateBulkDiscount({
      rules: tiers.tiers.map((t) => ({ ...t, isActive: true })),
      guestCount: args.guestCount,
      eligibleSubtotal: subtotal,
      pkg: pkgMeta,
      eventType: args.eventType || '',
      evaluationDate: args.evaluationDate || null,
    });

    return {
      result: {
        isDemo: tiers.isDemo,
        guestCount: args.guestCount,
        subtotal,
        discountAmount: evalResult.discountAmount,
        discountLabel: evalResult.discountLabel,
        appliedRule: evalResult.rule,
        finalEstimatedAmount: evalResult.finalEstimatedAmount,
        availableTiers: tiers.tiers,
      },
    };
  }

  if (toolName === 'get_customer_quotation') {
    const args = validateWithSchema(getCustomerQuotationArgsSchema, parsedArgs);
    const quoteRes = await calculateCustomerPackageQuote({
      businessId,
      packageId: args.packageId,
      guestCount: args.guestCount,
      eventType: args.eventType,
      evaluationDate: args.evaluationDate || null,
      addedMenuItemIds: args.addedMenuItemIds,
      removedDefaultItemIds: args.removedDefaultItemIds,
      replacements: args.replacements,
    });

    let savedQuotation = null;
    if (args.saveSnapshot && args.customerName && args.phone) {
      savedQuotation = await createPublicQuotation({
        businessId,
        packageId: args.packageId,
        guestCount: args.guestCount,
        eventType: args.eventType || 'Catering Enquiry',
        eventDate: args.eventDate || 'TBD',
        eventTime: args.eventTime || '12:30',
        venue: args.venue || 'TBD',
        mealType: args.mealType || 'Lunch',
        customerName: args.customerName,
        phone: args.phone,
        addedMenuItemIds: args.addedMenuItemIds,
        removedDefaultItemIds: args.removedDefaultItemIds,
        replacements: args.replacements,
      });
    }

    const quotePreview = {
      isDemo: quoteRes.isDemo,
      isEstimate: true,
      quotationNumber: savedQuotation?.orderNumber || null,
      packageId: quoteRes.quote.packageId,
      packageName: quoteRes.quote.packageName,
      guestCount: quoteRes.quote.guestCount,
      breakdown: quoteRes.quote.breakdown,
      counts: quoteRes.quote.counts,
      selectedItems: quoteRes.quote.selectedItems.map((i) => ({
        menuItemId: i.menuItemId,
        name: i.name,
        category: i.category,
        isVegetarian: i.isVegetarian,
        pricingType: i.pricingType,
        priceAdjustmentPerPlate: i.priceAdjustmentPerPlate,
      })),
      removedItems: quoteRes.quote.removedItems,
      replacements: quoteRes.quote.replacements,
    };

    return {
      result: quotePreview,
      uiEffects: {
        quotePreview,
      },
    };
  }

  if (toolName === 'prepare_customer_order') {
    const args = validateWithSchema(prepareCustomerOrderArgsSchema, parsedArgs);

    const missingFields = [];
    if (!args.customerName || args.customerName.length < 2) missingFields.push('customerName');
    if (!args.phone || args.phone.length < 6) missingFields.push('phone');
    if (!args.eventType || args.eventType.length < 2) missingFields.push('eventType');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(args.eventDate || '')) missingFields.push('eventDate (YYYY-MM-DD)');
    if (!args.eventTime || args.eventTime.length < 2) missingFields.push('eventTime');
    if (!args.venue || args.venue.length < 2) missingFields.push('venue');

    // Always validate package + menu selection + pricing even if contact details are still being collected
    const quoteRes = await calculateCustomerPackageQuote({
      businessId,
      packageId: args.packageId,
      guestCount: args.guestCount,
      eventType: args.eventType || '',
      evaluationDate: /^\d{4}-\d{2}-\d{2}$/.test(args.eventDate || '') ? args.eventDate : null,
      addedMenuItemIds: args.addedMenuItemIds,
      removedDefaultItemIds: args.removedDefaultItemIds,
      replacements: args.replacements,
    });

    if (missingFields.length > 0) {
      return {
        result: {
          readyToSubmit: false,
          missingFields,
          message: `Menu and pricing are verified, but the following required fields are still needed before preparing the order: ${missingFields.join(', ')}.`,
          verifiedQuote: quoteRes.quote.breakdown,
        },
        uiEffects: {
          quotePreview: {
            isDemo: quoteRes.isDemo,
            isEstimate: true,
            packageId: quoteRes.quote.packageId,
            packageName: quoteRes.quote.packageName,
            guestCount: quoteRes.quote.guestCount,
            breakdown: quoteRes.quote.breakdown,
            counts: quoteRes.quote.counts,
            selectedItems: quoteRes.quote.selectedItems,
            removedItems: quoteRes.quote.removedItems,
            replacements: quoteRes.quote.replacements,
          },
        },
      };
    }

    const validatedSubmission = validateWithSchema(customerOrderSubmissionSchema, {
      packageId: args.packageId,
      guestCount: args.guestCount,
      customerName: args.customerName,
      phone: args.phone,
      email: args.email || '',
      eventType: args.eventType,
      eventDate: args.eventDate,
      eventTime: args.eventTime || '12:30',
      venue: args.venue,
      mealType: args.mealType || 'Lunch',
      dietaryRequirements: args.dietaryRequirements || '',
      specialInstructions: args.specialInstructions || '',
      addedMenuItemIds: args.addedMenuItemIds,
      removedDefaultItemIds: args.removedDefaultItemIds,
      replacements: args.replacements,
    });

    const draftHash = deriveDraftHash(validatedSubmission);
    const draftOrder = {
      businessId,
      draftHash,
      idempotencyKey: `cflow_ai_${context.conversationId || 'draft'}_${draftHash}`,
      payload: validatedSubmission,
      summary: {
        isDemo: quoteRes.isDemo,
        packageId: quoteRes.quote.packageId,
        packageName: quoteRes.quote.packageName,
        customerName: validatedSubmission.customerName,
        phone: validatedSubmission.phone,
        email: validatedSubmission.email || '',
        eventType: validatedSubmission.eventType,
        eventDate: validatedSubmission.eventDate,
        eventTime: validatedSubmission.eventTime,
        venue: validatedSubmission.venue,
        mealType: validatedSubmission.mealType,
        guestCount: quoteRes.quote.guestCount,
        dietaryRequirements: validatedSubmission.dietaryRequirements || '',
        specialInstructions: validatedSubmission.specialInstructions || '',
        breakdown: quoteRes.quote.breakdown,
        counts: quoteRes.quote.counts,
        selectedItems: quoteRes.quote.selectedItems.map((i) => ({
          menuItemId: i.menuItemId,
          name: i.name,
          category: i.category,
          isVegetarian: i.isVegetarian,
          pricingType: i.pricingType,
          priceAdjustmentPerPlate: i.priceAdjustmentPerPlate,
        })),
        removedItems: quoteRes.quote.removedItems,
        replacements: quoteRes.quote.replacements,
      },
      preparedAt: new Date().toISOString(),
    };

    return {
      result: {
        readyToSubmit: true,
        requiresExplicitConfirmation: true,
        draftHash,
        confirmationPrompt:
          'Order summary prepared and verified. Present these details clearly to the customer and ask for their explicit confirmation before submitting.',
        orderSummary: draftOrder.summary,
      },
      draftOrder,
      uiEffects: {
        confirmationCard: draftOrder.summary,
      },
    };
  }

  if (toolName === 'submit_customer_order') {
    const args = validateWithSchema(submitCustomerOrderArgsSchema, parsedArgs);
    if (args.confirmed !== true) {
      throw new AppError(
        'Explicit customer confirmation is required before submitting this order. Present the prepared order summary first and set confirmed: true only after the customer agrees.',
        400,
        'CONFIRMATION_REQUIRED'
      );
    }

    const baseDraft = context.draftOrder?.payload || null;
    if (!baseDraft && (!args.packageId || !args.customerName || !args.phone || !args.eventDate || !args.venue)) {
      throw new AppError(
        'No prepared order draft exists yet. Call prepare_customer_order with complete customer and event details first.',
        400,
        'ORDER_NOT_PREPARED'
      );
    }

    const mergedInput = {
      ...(baseDraft || {}),
      ...(args.packageId ? { packageId: args.packageId } : {}),
      ...(args.guestCount ? { guestCount: args.guestCount } : {}),
      ...(args.customerName ? { customerName: args.customerName } : {}),
      ...(args.phone ? { phone: args.phone } : {}),
      ...(args.email !== undefined ? { email: args.email } : {}),
      ...(args.eventType ? { eventType: args.eventType } : {}),
      ...(args.eventDate ? { eventDate: args.eventDate } : {}),
      ...(args.eventTime ? { eventTime: args.eventTime } : {}),
      ...(args.venue ? { venue: args.venue } : {}),
      ...(args.mealType ? { mealType: args.mealType } : {}),
      ...(args.dietaryRequirements !== undefined ? { dietaryRequirements: args.dietaryRequirements } : {}),
      ...(args.specialInstructions !== undefined ? { specialInstructions: args.specialInstructions } : {}),
      ...(args.addedMenuItemIds ? { addedMenuItemIds: args.addedMenuItemIds } : {}),
      ...(args.removedDefaultItemIds ? { removedDefaultItemIds: args.removedDefaultItemIds } : {}),
      ...(args.replacements ? { replacements: args.replacements } : {}),
    };

    const validatedOrder = validateWithSchema(customerOrderSubmissionSchema, mergedInput);
    const idempotencyKey =
      args.idempotencyKey ||
      context.draftOrder?.idempotencyKey ||
      `cflow_ai_${context.conversationId || 'order'}_${deriveDraftHash(validatedOrder)}`;

    const receipt = await submitCustomerPortalOrder({
      ...validatedOrder,
      businessId,
      idempotencyKey,
    });

    const submissionResult = {
      isDemo: receipt.isDemo,
      deduplicated: Boolean(receipt.deduplicated),
      orderId: receipt.id,
      orderNumber: receipt.orderNumber,
      orderSource: receipt.orderSource,
      orderStatus: receipt.orderStatus,
      enquiryStatus: receipt.enquiryStatus,
      trackingToken: receipt.trackingToken,
      packageName: receipt.packageName,
      guestCount: receipt.guestCount,
      eventDate: receipt.eventDate,
      finalEstimatedAmount: receipt.quotation,
      discountAmount: receipt.discountAmount,
    };

    return {
      result: submissionResult,
      submittedOrderNumber: receipt.orderNumber,
      uiEffects: {
        submissionResult,
      },
    };
  }

  throw new AppError(`Tool "${toolName}" is not supported.`, 400, 'UNSUPPORTED_TOOL');
}
