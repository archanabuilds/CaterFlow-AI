import crypto from 'node:crypto';
import { resetToolExecutionCache } from '../agent/toolExecutor.js';
import { AppError } from '../utils/AppError.js';
import { ALLOWED_ORDER_TRANSITIONS } from '../utils/constants.js';
import { isValidUuid, sanitizeBusinessPayload } from '../utils/crudFactory.js';
import { summarizeOrderFinancials } from '../utils/financialMetrics.js';
import { snapshotApprovedRecipesOnSelectedMenu } from '../utils/recipeSnapshot.js';
import { buildCustomerStatusUpdateEntry } from '../services/customerOrderService.js';
import { computePackageCustomizationQuote } from '../services/pricingEngine.js';
import {
  convertQuantity,
  formatNormalizedUnit,
  getUnitFamily,
  normalizeQuantityUnit,
} from '../utils/units.js';
import {
  createInitialDemoState,
  DEMO_CREDENTIALS,
  hashDemoPassword,
  verifyDemoPassword,
} from './demoData.js';

let demoState = createInitialDemoState();
const demoSessions = new Map();

export function resetDemoState() {
  demoState = createInitialDemoState();
  demoSessions.clear();
  resetToolExecutionCache();
  return demoState;
}

export function createDemoSessionToken(user) {
  const token = `demo_${crypto.randomBytes(32).toString('hex')}`;
  demoSessions.set(token, {
    userId: user.id,
    createdAt: Date.now(),
  });
  return token;
}

export function resolveDemoSessionUser(token) {
  if (!token || typeof token !== 'string') return null;
  const session = demoSessions.get(token);
  if (!session) return null;
  const user = findDemoUserById(session.userId);
  if (!user || !user.isActive) {
    demoSessions.delete(token);
    return null;
  }
  return user;
}

export function revokeDemoSessionToken(token) {
  if (token) {
    demoSessions.delete(token);
  }
}

export function getDemoState() {
  return demoState;
}

export function getDemoDatasetSnapshot(businessId) {
  return {
    isDemo: true,
    business: demoState.business.id === businessId ? demoState.business : null,
    orders: demoState.orders.filter((o) => o.businessId === businessId),
    events: demoState.events.filter((e) => e.businessId === businessId),
    ingredients: demoState.ingredients.filter((i) => i.businessId === businessId && i.isActive),
    stockReservations: demoState.stockReservations.filter(
      (r) => r.businessId === businessId && r.status === 'active'
    ),
    stockTransactions: demoState.stockTransactions.filter((t) => t.businessId === businessId),
    purchaseRequests: demoState.purchaseRequests.filter((p) => p.businessId === businessId),
    staffTasks: demoState.staffTasks.filter((t) => t.businessId === businessId),
    recipes: demoState.recipes.filter((r) => r.businessId === businessId),
    menuItems: demoState.menuItems.filter((m) => m.businessId === businessId),
    users: demoState.users.filter((u) => u.businessId === businessId).map(sanitizeDemoUser),
  };
}

function uuid() {
  return crypto.randomUUID();
}

function assertDemoUuid(id, label = 'Resource ID') {
  if (!isValidUuid(id)) {
    throw new AppError(`Invalid ${label}`, 400, 'INVALID_ID');
  }
}

export function sanitizeDemoUser(user) {
  return {
    id: user.id,
    businessId: user.businessId,
    name: user.name,
    email: user.email,
    role: user.role,
    phone: user.phone,
    shift: user.shift,
    workCategories: user.workCategories || [],
    availability: user.availability || { status: 'available', unavailableDates: [], notes: '' },
    isActive: user.isActive,
  };
}

export function logDemoActivity({
  businessId,
  actorId = null,
  actorType = 'user',
  action,
  entityType,
  entityId = null,
  summary,
  metadata = {},
}) {
  const entry = {
    id: uuid(),
    businessId,
    actorId,
    actorType,
    action,
    entityType,
    entityId,
    summary: summary.startsWith('[DEMO]') ? summary : `[DEMO] ${summary}`,
    metadata: { ...metadata, isDemo: true },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  demoState.activityLogs.unshift(entry);
  return entry;
}

// Auth & Business
export function findDemoUserById(userId) {
  return demoState.users.find((u) => u.id === userId) || null;
}

export function getDemoBusiness(businessId) {
  if (demoState.business.id !== businessId) {
    throw new AppError('Business not found', 404, 'NOT_FOUND');
  }
  return demoState.business;
}

export async function loginDemoUser({ email, password }) {
  const normalized = String(email || '').trim().toLowerCase();
  const user = demoState.users.find((u) => u.email.toLowerCase() === normalized);
  if (!user || !user.isActive) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }
  const matches = verifyDemoPassword(password, user.passwordHash);
  if (!matches) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }
  user.lastLoginAt = new Date().toISOString();
  logDemoActivity({
    businessId: user.businessId,
    actorId: user.id,
    action: 'demo.login',
    entityType: 'User',
    entityId: user.id,
    summary: `Demo sign-in by ${user.name} (${user.role})`,
  });
  return {
    user: sanitizeDemoUser(user),
    business: demoState.business,
  };
}

export async function loginPredefinedDemoOwner({ email, password } = {}) {
  const targetEmail = email ? String(email).trim().toLowerCase() : DEMO_CREDENTIALS.email;
  const targetPassword = password ?? DEMO_CREDENTIALS.password;
  if (targetEmail !== DEMO_CREDENTIALS.email) {
    throw new AppError(
      `Only the predefined demo account (${DEMO_CREDENTIALS.email}) can use demo sign-in.`,
      401,
      'INVALID_CREDENTIALS'
    );
  }
  return loginDemoUser({ email: targetEmail, password: targetPassword });
}

export function updateDemoBusiness(businessId, updates, actorId) {
  if (demoState.business.id !== businessId) {
    throw new AppError('Business not found', 404, 'NOT_FOUND');
  }
  const clean = sanitizeBusinessPayload(updates);
  demoState.business = {
    ...demoState.business,
    ...clean,
    ...(clean.preferences
      ? { preferences: { ...demoState.business.preferences, ...clean.preferences } }
      : {}),
    ...(clean.notifications
      ? { notifications: { ...demoState.business.notifications, ...clean.notifications } }
      : {}),
    updatedAt: new Date().toISOString(),
  };
  logDemoActivity({
    businessId,
    actorId,
    action: 'business.updated',
    entityType: 'Business',
    entityId: businessId,
    summary: `Updated demo business settings for ${demoState.business.name}`,
  });
  return demoState.business;
}

export function listDemoStaff(businessId, query = {}) {
  let users = demoState.users.filter((u) => u.businessId === businessId);
  if (query.role && query.role !== 'all') {
    users = users.filter((u) => u.role === query.role);
  }
  if (query.activeOnly === 'true') {
    users = users.filter((u) => u.isActive);
  }
  if (query.availability && query.availability !== 'all') {
    users = users.filter((u) => (u.availability?.status || 'available') === query.availability);
  }
  if (query.search && query.search.trim()) {
    const q = query.search.trim().toLowerCase();
    users = users.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.shift || '').toLowerCase().includes(q) ||
        (u.workCategories || []).some((c) => c.toLowerCase().includes(q))
    );
  }
  return users.map(sanitizeDemoUser);
}

export async function createDemoStaff(businessId, payload, actorId) {
  const email = payload.email.toLowerCase();
  if (demoState.users.some((u) => u.email.toLowerCase() === email)) {
    throw new AppError('Email is already registered', 409, 'EMAIL_EXISTS');
  }
  const passwordHash = hashDemoPassword(payload.password);
  const staff = {
    id: uuid(),
    businessId,
    name: payload.name,
    email,
    passwordHash,
    role: payload.role,
    phone: payload.phone || '',
    shift: payload.shift || 'Day',
    workCategories: payload.workCategories || [],
    availability: payload.availability || { status: 'available', unavailableDates: [], notes: '' },
    isActive: true,
    lastLoginAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  demoState.users.unshift(staff);
  logDemoActivity({
    businessId,
    actorId,
    action: 'staff.created',
    entityType: 'User',
    entityId: staff.id,
    summary: `Added demo staff member ${staff.name} (${staff.role})`,
  });
  return sanitizeDemoUser(staff);
}

export function updateDemoStaff(businessId, staffId, updates, actorId, operationalOnly = false) {
  assertDemoUuid(staffId, 'Staff ID');
  const staff = demoState.users.find((u) => u.id === staffId && u.businessId === businessId);
  if (!staff) throw new AppError('Staff member not found', 404, 'NOT_FOUND');

  if (!operationalOnly) {
    const isRoleOrActiveChange = updates.role !== undefined || updates.isActive !== undefined;
    if (isRoleOrActiveChange && staff.id === actorId) {
      throw new AppError(
        'Owners cannot change their own role or deactivate themselves',
        400,
        'SELF_MODIFICATION_BLOCKED'
      );
    }
    if (isRoleOrActiveChange && staff.role === 'owner') {
      throw new AppError('Owner account role/status cannot be modified here', 403, 'FORBIDDEN');
    }
    if (updates.role !== undefined) staff.role = updates.role;
    if (updates.isActive !== undefined) staff.isActive = updates.isActive;
  }

  if (updates.shift !== undefined) staff.shift = updates.shift;
  if (updates.phone !== undefined) staff.phone = updates.phone;
  if (updates.workCategories !== undefined) staff.workCategories = updates.workCategories;
  if (updates.availability !== undefined) {
    staff.availability = {
      status: updates.availability.status ?? staff.availability?.status ?? 'available',
      unavailableDates:
        updates.availability.unavailableDates ?? staff.availability?.unavailableDates ?? [],
      notes: updates.availability.notes ?? staff.availability?.notes ?? '',
    };
  }
  staff.updatedAt = new Date().toISOString();
  return sanitizeDemoUser(staff);
}

export function listDemoInvitations(businessId) {
  return demoState.staffInvitations.filter((inv) => inv.businessId === businessId);
}

export function createDemoInvitation(businessId, payload, actorId) {
  const email = payload.email.toLowerCase();
  if (demoState.users.some((u) => u.email.toLowerCase() === email)) {
    throw new AppError('A user with this email already exists', 409, 'EMAIL_EXISTS');
  }
  demoState.staffInvitations.forEach((inv) => {
    if (inv.businessId === businessId && inv.email === email && inv.status === 'pending') {
      inv.status = 'revoked';
    }
  });
  const rawToken = crypto.randomBytes(24).toString('hex');
  const invitation = {
    id: uuid(),
    businessId,
    email,
    name: payload.name,
    role: payload.role,
    phone: payload.phone || '',
    shift: payload.shift || 'Day',
    invitedBy: actorId,
    expiresAt: new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
    acceptedAt: null,
    status: 'pending',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  demoState.staffInvitations.unshift(invitation);
  return { invitation, inviteToken: rawToken };
}

// Generic scoped helpers for Customers & Suppliers
export function listDemoCollection(key, businessId) {
  return demoState[key].filter((r) => r.businessId === businessId);
}

export function getDemoRecordById(key, businessId, id, label = 'Record') {
  assertDemoUuid(id, label);
  const found = demoState[key].find((r) => r.id === id && r.businessId === businessId);
  if (!found) throw new AppError(`${label} not found`, 404, 'NOT_FOUND');
  return found;
}

export function createDemoRecord(key, businessId, payload) {
  const clean = sanitizeBusinessPayload(payload);
  const record = {
    ...clean,
    id: uuid(),
    businessId,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  demoState[key].unshift(record);
  return record;
}

export function updateDemoRecord(key, businessId, id, payload, label = 'Record') {
  const existing = getDemoRecordById(key, businessId, id, label);
  const clean = sanitizeBusinessPayload(payload);
  Object.assign(existing, clean, { updatedAt: new Date().toISOString() });
  return existing;
}

export function deleteDemoRecord(key, businessId, id, label = 'Record') {
  assertDemoUuid(id, label);
  const idx = demoState[key].findIndex((r) => r.id === id && r.businessId === businessId);
  if (idx === -1) throw new AppError(`${label} not found`, 404, 'NOT_FOUND');
  const [removed] = demoState[key].splice(idx, 1);
  return removed;
}

// Menu & Recipes
export function listDemoMenuItems(businessId, query = {}) {
  let items = demoState.menuItems.filter((m) => m.businessId === businessId);
  if (query.includeArchived !== 'true') {
    items = items.filter((m) => !m.isArchived);
  }
  if (query.category && query.category !== 'all') {
    items = items.filter((m) => m.category === query.category);
  }
  if (query.search && query.search.trim()) {
    const q = query.search.trim().toLowerCase();
    items = items.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        (m.description || '').toLowerCase().includes(q)
    );
  }
  return items.map((m) => {
    const recipe = m.recipeId
      ? demoState.recipes.find((r) => r.id === m.recipeId && r.businessId === businessId) || null
      : null;
    return {
      ...m,
      recipe: recipe
        ? {
            id: recipe.id,
            name: recipe.name,
            baseYield: recipe.baseYield,
            servingUnit: recipe.servingUnit,
            prepTimeMinutes: recipe.prepTimeMinutes,
            approvalStatus: recipe.approvalStatus,
            estimatedBatchCost: recipe.estimatedBatchCost,
          }
        : null,
    };
  });
}

export function listDemoRecipes(businessId, query = {}) {
  let list = demoState.recipes.filter((r) => r.businessId === businessId);
  if (query.approvalStatus && query.approvalStatus !== 'all') {
    list = list.filter((r) => r.approvalStatus === query.approvalStatus);
  }
  return list;
}

export function createDemoRecipe(businessId, payload, actorId) {
  const estimatedBatchCost = Math.round(
    (payload.ingredients || []).reduce(
      (s, it) => s + Number(it.quantity || 0) * Number(it.unitCostSnapshot || 0),
      0
    ) * 100
  ) / 100;
  const created = createDemoRecord('recipes', businessId, {
    ...payload,
    estimatedBatchCost,
  });
  if (created.menuItemId) {
    const menu = demoState.menuItems.find(
      (m) => m.id === created.menuItemId && m.businessId === businessId
    );
    if (menu) {
      menu.recipeId = created.id;
      menu.allergens = created.allergens || [];
    }
  }
  logDemoActivity({
    businessId,
    actorId,
    action: 'recipe.created',
    entityType: 'Recipe',
    entityId: created.id,
    summary: `Created demo recipe ${created.name}`,
  });
  return created;
}

export function decideDemoRecipeApproval(businessId, id, { approvalStatus, approvalNotes = '' }, actorId) {
  const recipe = getDemoRecordById('recipes', businessId, id, 'Recipe');
  recipe.approvalStatus = approvalStatus;
  recipe.approvalNotes = approvalNotes;
  recipe.approvedBy = approvalStatus === 'approved' ? actorId : null;
  recipe.approvedAt = approvalStatus === 'approved' ? new Date().toISOString() : null;
  recipe.updatedAt = new Date().toISOString();
  return recipe;
}

// Deterministic Ingredient Calculation Engine (same math as production)
export function calculateDemoOrderIngredients({
  businessId,
  orderId = null,
  guestCount = null,
  selectedMenu = null,
}) {
  let order = null;
  if (orderId) {
    order = getDemoRecordById('orders', businessId, orderId, 'Order');
  }
  const effectiveGuestCount = Number(guestCount || order?.guestCount || 0);
  if (!effectiveGuestCount || effectiveGuestCount <= 0) {
    throw new AppError('A positive guestCount is required for calculation', 400, 'INVALID_GUEST_COUNT');
  }
  const menuSelection =
    Array.isArray(selectedMenu) && selectedMenu.length > 0 ? selectedMenu : order?.selectedMenu || [];
  if (!menuSelection.length) {
    throw new AppError('Selected menu is empty.', 400, 'EMPTY_MENU_SELECTION');
  }

  const allMenuItems = demoState.menuItems.filter((m) => m.businessId === businessId);
  const allRecipes = demoState.recipes.filter((r) => r.businessId === businessId);
  const inventoryItems = demoState.ingredients.filter((i) => i.businessId === businessId && i.isActive);

  const menuById = new Map(allMenuItems.map((m) => [m.id, m]));
  const menuByName = new Map(allMenuItems.map((m) => [m.name.toLowerCase(), m]));
  const recipeById = new Map(allRecipes.map((r) => [r.id, r]));
  const recipeByName = new Map(allRecipes.map((r) => [r.name.toLowerCase(), r]));

  const missingRecipes = [];
  const unapprovedRecipes = [];
  const dishCalculations = [];
  const aggregatedMap = new Map();

  for (const selected of menuSelection) {
    const menuItem =
      (selected.menuItemId && menuById.get(selected.menuItemId)) ||
      menuByName.get(String(selected.name || '').trim().toLowerCase()) ||
      null;
    const dishName = menuItem?.name || selected.name;
    const useSnapshot =
      order &&
      !selectedMenu &&
      ['Confirmed', 'Preparing', 'Ready', 'Completed'].includes(order.orderStatus) &&
      selected.recipeSnapshot?.approvalStatus === 'approved';
    let recipe =
      (useSnapshot ? selected.recipeSnapshot : null) ||
      (menuItem?.recipeId && recipeById.get(menuItem.recipeId)) ||
      recipeByName.get(String(dishName || '').trim().toLowerCase()) ||
      null;

    if (!recipe) {
      missingRecipes.push({ dishName, reason: 'No recipe found for this menu item.' });
      continue;
    }
    if (recipe.approvalStatus !== 'approved') {
      unapprovedRecipes.push({
        dishName,
        recipeId: recipe.id,
        recipeName: recipe.name,
        approvalStatus: recipe.approvalStatus,
        reason: `Recipe "${recipe.name}" has status "${recipe.approvalStatus}". Only approved recipes can be used.`,
      });
      continue;
    }

    const servingRule = Number(selected.servingFactor || menuItem?.servingRuleRatio || 1);
    const requiredServings = effectiveGuestCount * servingRule;
    const scaleFactor = requiredServings / Number(recipe.baseYield);

    dishCalculations.push({
      dishName,
      recipeId: recipe.id,
      recipeName: recipe.name,
      baseYield: recipe.baseYield,
      servingUnit: recipe.servingUnit,
      requiredServings,
      scaleFactor: Math.round(scaleFactor * 10000) / 10000,
    });

    for (const ing of recipe.ingredients || []) {
      const scaledQty = Number(ing.quantity) * scaleFactor;
      const normalized = normalizeQuantityUnit(scaledQty, ing.unit);
      const key = `${ing.ingredientId || ing.name.toLowerCase()}::${normalized.family}`;
      const current = aggregatedMap.get(key) || {
        ingredientId: ing.ingredientId || null,
        name: ing.name,
        family: normalized.family,
        baseUnit: normalized.baseUnit,
        baseQuantity: 0,
        breakdown: [],
      };
      current.baseQuantity += normalized.baseQuantity;
      const line = formatNormalizedUnit(normalized.family, normalized.baseUnit, normalized.baseQuantity);
      current.breakdown.push({ dishName, recipeName: recipe.name, quantity: line.quantity, unit: line.unit });
      aggregatedMap.set(key, current);
    }
  }

  if (missingRecipes.length > 0 || unapprovedRecipes.length > 0) {
    throw new AppError(
      'Cannot calculate ingredients because one or more selected dishes do not have an approved recipe.',
      422,
      'RECIPE_INPUT_REQUIRED',
      { missingRecipes, unapprovedRecipes }
    );
  }

  const invById = new Map(inventoryItems.map((i) => [i.id, i]));
  const invByName = new Map(inventoryItems.map((i) => [i.name.trim().toLowerCase(), i]));

  const ingredients = Array.from(aggregatedMap.values())
    .map((entry) => {
      const display = formatNormalizedUnit(entry.family, entry.baseUnit, entry.baseQuantity);
      const invMatch =
        (entry.ingredientId && invById.get(entry.ingredientId)) ||
        invByName.get(entry.name.trim().toLowerCase()) ||
        null;
      let stockStatus = null;
      if (invMatch) {
        const invNorm = normalizeQuantityUnit(invMatch.currentStock, invMatch.unit);
        if (invNorm.family === entry.family) {
          const shortfallBase = Math.max(0, entry.baseQuantity - invNorm.baseQuantity);
          const sf = formatNormalizedUnit(entry.family, entry.baseUnit, shortfallBase);
          stockStatus = {
            ingredientId: invMatch.id,
            currentStock: invMatch.currentStock,
            stockUnit: invMatch.unit,
            shortfall: sf.quantity,
            shortfallUnit: sf.unit,
            sufficient: shortfallBase === 0,
          };
        }
      }
      return {
        ingredientId: entry.ingredientId || invMatch?.id || null,
        name: entry.name,
        requiredQuantity: display.quantity,
        unit: display.unit,
        breakdown: entry.breakdown,
        inventory: stockStatus,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    orderId: order?.id || null,
    orderNumber: order?.orderNumber || null,
    guestCount: effectiveGuestCount,
    dishes: dishCalculations,
    ingredients,
    calculatedAt: new Date().toISOString(),
    isDemo: true,
  };
}

// Orders
export function listDemoOrders(businessId, query = {}) {
  let orders = demoState.orders.filter((o) => o.businessId === businessId);
  if (query.orderStatus && query.orderStatus !== 'all') {
    orders = orders.filter((o) => o.orderStatus === query.orderStatus);
  }
  if (query.paymentStatus && query.paymentStatus !== 'all') {
    orders = orders.filter((o) => o.paymentStatus === query.paymentStatus);
  }
  if (query.mealType && query.mealType !== 'all') {
    orders = orders.filter((o) => o.mealType === query.mealType);
  }
  if (query.search && query.search.trim()) {
    const q = query.search.trim().toLowerCase();
    orders = orders.filter(
      (o) =>
        o.orderNumber.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.venue.toLowerCase().includes(q) ||
        o.eventType.toLowerCase().includes(q)
    );
  }
  return orders;
}

export function getDemoOrder(businessId, id) {
  const order = getDemoRecordById('orders', businessId, id, 'Order');
  const customer = order.customerId
    ? demoState.customers.find((c) => c.id === order.customerId && c.businessId === businessId) || null
    : null;
  return { ...order, customer };
}

export function createDemoOrder(businessId, payload, actorId) {
  const cleanPayload = { ...payload };
  const menuCustomization = cleanPayload.menuCustomization;
  delete cleanPayload.menuCustomization;

  if (cleanPayload.packageId) {
    const pkg = demoState.cateringPackages.find(
      (p) => p.id === cleanPayload.packageId && p.businessId === businessId && p.isActive
    );
    if (!pkg) {
      throw new AppError('Catering package not found or inactive', 404, 'NOT_FOUND');
    }
    const pkgItems = demoState.packageItems.filter(
      (pi) => pi.packageId === pkg.id && pi.businessId === businessId
    );
    const bulkDiscountRules = (demoState.bulkDiscountRules || []).filter(
      (r) => r.businessId === businessId && r.isActive
    );
    const quote = computePackageCustomizationQuote({
      pkg,
      packageItems: pkgItems,
      allMenuItems: demoState.menuItems.filter((m) => m.businessId === businessId),
      bulkDiscountRules,
      selection: {
        guestCount: cleanPayload.guestCount,
        eventType: cleanPayload.eventType || '',
        addedMenuItemIds: menuCustomization?.addedMenuItemIds || [],
        removedDefaultItemIds: menuCustomization?.removedDefaultItemIds || [],
        replacements: menuCustomization?.replacements || [],
      },
    });
    cleanPayload.packageId = pkg.id;
    cleanPayload.packageName = pkg.name;
    cleanPayload.originalSubtotal = quote.breakdown.originalSubtotal;
    cleanPayload.discountAmount = quote.breakdown.discountAmount;
    cleanPayload.appliedDiscountRuleId = quote.breakdown.appliedDiscountRule?.id || null;
    cleanPayload.appliedDiscountSnapshot = quote.breakdown.appliedDiscountRule
      ? {
          ruleId: quote.breakdown.appliedDiscountRule.id,
          ruleName: quote.breakdown.appliedDiscountRule.name,
          discountType: quote.breakdown.discountType,
          discountValue: quote.breakdown.discountValue,
          eligibleSubtotal: quote.breakdown.originalSubtotal,
          discountAmount: quote.breakdown.discountAmount,
          finalEstimatedAmount: quote.breakdown.finalEstimatedAmount,
          guestCount: quote.guestCount,
          isManualOverride: false,
          snapshotAt: new Date().toISOString(),
        }
      : null;
    cleanPayload.quotation = quote.breakdown.finalEstimatedAmount;
    cleanPayload.pricingSnapshot = {
      snapshotVersion: 2,
      savedAt: new Date().toISOString(),
      isEstimate: false,
      packageId: quote.packageId,
      packageName: quote.packageName,
      foodCategory: quote.foodCategory,
      dietaryType: quote.dietaryType,
      guestCount: quote.guestCount,
      breakdown: quote.breakdown,
      selectedItems: quote.selectedItems,
      removedItems: quote.removedItems,
      replacements: quote.replacements,
    };
    if (!Array.isArray(cleanPayload.selectedMenu) || cleanPayload.selectedMenu.length === 0) {
      cleanPayload.selectedMenu = quote.selectedItems.map((it) => ({
        menuItemId: it.menuItemId,
        name: it.name,
        category: it.category,
        isVegetarian: it.isVegetarian,
        isDefault: it.isDefault,
        priceAdjustmentPerPlate: it.priceAdjustmentPerPlate,
        pricingType: it.pricingType,
        servingFactor: 1,
      }));
    }
  }

  if (cleanPayload.advancePayment > cleanPayload.quotation) {
    throw new AppError('Advance payment cannot exceed quotation', 400, 'INVALID_PAYMENT');
  }
  const paymentStatus =
    cleanPayload.paymentStatus ||
    (cleanPayload.advancePayment <= 0
      ? 'unpaid'
      : cleanPayload.advancePayment >= cleanPayload.quotation
        ? 'paid'
        : 'partial');
  const selectedMenu =
    cleanPayload.orderStatus === 'Confirmed'
      ? snapshotApprovedRecipesOnSelectedMenu(
          cleanPayload.selectedMenu || [],
          demoState.menuItems.filter((m) => m.businessId === businessId),
          demoState.recipes.filter((r) => r.businessId === businessId)
        )
      : cleanPayload.selectedMenu || [];
  const order = createDemoRecord('orders', businessId, {
    ...cleanPayload,
    orderSource: cleanPayload.orderSource || 'ADMIN',
    selectedMenu,
    paymentStatus,
    orderNumber: `ORD-${new Date().getFullYear()}-${Math.floor(105 + Math.random() * 890)}`,
    createdBy: actorId,
  });
  const linkedEventStatus =
    order.orderStatus === 'Cancelled'
      ? 'cancelled'
      : order.orderStatus === 'Completed'
      ? 'completed'
      : ['Preparing', 'Ready'].includes(order.orderStatus)
      ? 'in_prep'
      : 'scheduled';
  createDemoRecord('events', businessId, {
    orderId: order.id,
    title: `${order.eventType} — ${order.customerName}`,
    eventType: order.eventType,
    eventDate: order.eventDate,
    startTime: order.eventTime,
    venue: order.venue,
    guestCount: order.guestCount,
    mealType: order.mealType,
    assignedLeadId: null,
    assignedStaffIds: [],
    status: linkedEventStatus,
    notes: '',
  });
  logDemoActivity({
    businessId,
    actorId,
    action: 'order.created',
    entityType: 'Order',
    entityId: order.id,
    summary: `Created demo order ${order.orderNumber} for ${order.customerName}`,
  });
  return order;
}

export function updateDemoOrderStatus(businessId, id, nextStatus, actorId, reason = '') {
  const order = getDemoRecordById('orders', businessId, id, 'Order');
  if (order.orderStatus === nextStatus) return order;
  const allowed = ALLOWED_ORDER_TRANSITIONS[order.orderStatus] || [];
  if (!allowed.includes(nextStatus)) {
    throw new AppError(`Invalid status transition from "${order.orderStatus}" to "${nextStatus}"`, 400, 'INVALID_STATUS_TRANSITION');
  }
  if (nextStatus === 'Confirmed' && Array.isArray(order.selectedMenu) && order.selectedMenu.length > 0) {
    order.selectedMenu = snapshotApprovedRecipesOnSelectedMenu(
      order.selectedMenu,
      demoState.menuItems.filter((m) => m.businessId === businessId),
      demoState.recipes.filter((r) => r.businessId === businessId)
    );
  }
  order.orderStatus = nextStatus;
  if (nextStatus === 'Cancelled' && reason) order.cancellationReason = reason;
  order.customerUpdates = [
    ...(Array.isArray(order.customerUpdates) ? order.customerUpdates : []),
    buildCustomerStatusUpdateEntry({
      orderNumber: order.orderNumber,
      nextStatus,
      quotation: order.quotation,
    }),
  ];
  order.updatedAt = new Date().toISOString();

  const linkedEventStatus =
    nextStatus === 'Cancelled'
      ? 'cancelled'
      : nextStatus === 'Completed'
      ? 'completed'
      : ['Preparing', 'Ready'].includes(nextStatus)
      ? 'in_prep'
      : 'scheduled';
  for (const evt of demoState.events) {
    if (evt.businessId === businessId && evt.orderId === order.id) {
      evt.status = linkedEventStatus;
      evt.updatedAt = new Date().toISOString();
    }
  }
  return order;
}

// Inventory
export function listDemoIngredients(businessId, query = {}) {
  let items = demoState.ingredients.filter((i) => i.businessId === businessId && i.isActive);
  if (query.category && query.category !== 'all') {
    items = items.filter((i) => i.category === query.category);
  }
  if (query.search && query.search.trim()) {
    const q = query.search.trim().toLowerCase();
    items = items.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q) ||
        (i.supplierName || '').toLowerCase().includes(q)
    );
  }
  const activeReservations = demoState.stockReservations.filter(
    (r) => r.businessId === businessId && r.status === 'active'
  );
  const reservedMap = new Map();
  for (const r of activeReservations) {
    reservedMap.set(r.ingredientId, (reservedMap.get(r.ingredientId) || 0) + Number(r.quantityReserved));
  }
  const enriched = items.map((item) => {
    const reservedStock = Math.round((reservedMap.get(item.id) || 0) * 1000) / 1000;
    const availableStock = Math.max(0, Math.round((Number(item.currentStock) - reservedStock) * 1000) / 1000);
    return {
      ...item,
      reservedStock,
      availableStock,
      isLowStock: availableStock <= Number(item.minimumStock),
    };
  });
  return query.lowStockOnly === 'true' ? enriched.filter((i) => i.isLowStock) : enriched;
}

export function adjustDemoStock(businessId, id, payload, actor) {
  const { type, quantity, unit = null, reason, relatedOrderId = null, idempotencyKey = undefined } = payload;
  if (
    idempotencyKey &&
    demoState.stockTransactions.some((t) => t.businessId === businessId && t.idempotencyKey === idempotencyKey)
  ) {
    throw new AppError('Duplicate stock transaction detected and blocked.', 409, 'DUPLICATE_TRANSACTION');
  }
  const ingredient = getDemoRecordById('ingredients', businessId, id, 'Ingredient');
  const effectiveUnit = unit || ingredient.unit;
  const convertedQty = convertQuantity(Number(quantity), effectiveUnit, ingredient.unit);
  const previousStock = Number(ingredient.currentStock);
  let newStock = previousStock;
  if (type === 'addition' || type === 'goods_received') newStock = previousStock + convertedQty;
  else if (type === 'deduction' || type === 'wastage') {
    if (previousStock - convertedQty < 0) {
      throw new AppError(`Insufficient stock for ${ingredient.name}`, 400, 'INSUFFICIENT_STOCK');
    }
    newStock = previousStock - convertedQty;
  } else if (type === 'adjustment') newStock = convertedQty;

  ingredient.currentStock = Number(newStock.toFixed(3));
  ingredient.updatedAt = new Date().toISOString();
  const tx = {
    id: uuid(),
    businessId,
    ingredientId: ingredient.id,
    ingredientName: ingredient.name,
    type,
    quantity: convertedQty,
    quantityDelta: Number((ingredient.currentStock - previousStock).toFixed(3)),
    previousStock,
    resultingStock: ingredient.currentStock,
    newStock: ingredient.currentStock,
    unit: ingredient.unit,
    inputQuantity: Number(quantity),
    inputUnit: effectiveUnit,
    reason,
    referenceType: relatedOrderId ? 'Order' : payload.referenceType || 'Manual',
    referenceId: relatedOrderId || payload.referenceId || null,
    relatedOrderId: relatedOrderId || null,
    performedBy: actor?.id || actor || null,
    performedByName: actor?.name || 'Demo Operator',
    idempotencyKey: idempotencyKey || null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  demoState.stockTransactions.unshift(tx);
  return { ingredient, transaction: tx };
}

export function updateDemoIngredient(businessId, id, payload) {
  const existing = getDemoRecordById('ingredients', businessId, id, 'Ingredient');
  if (payload.currentStock !== undefined && Number(payload.currentStock) !== Number(existing.currentStock)) {
    throw new AppError('Stock cannot be overwritten silently via edit.', 400, 'SILENT_STOCK_OVERWRITE_BLOCKED');
  }
  if (payload.unit && getUnitFamily(payload.unit) !== getUnitFamily(existing.unit)) {
    throw new AppError(`Incompatible unit change from "${existing.unit}" to "${payload.unit}".`, 400, 'INCOMPATIBLE_UNITS');
  }
  const { currentStock: _ignored, ...safe } = payload;
  return updateDemoRecord('ingredients', businessId, id, safe, 'Ingredient');
}

export function checkDemoOrderRequirements(businessId, orderId) {
  const order = getDemoRecordById('orders', businessId, orderId, 'Order');
  const calc = calculateDemoOrderIngredients({ businessId, orderId });
  const invItems = demoState.ingredients.filter((i) => i.businessId === businessId && i.isActive);
  const invById = new Map(invItems.map((i) => [i.id, i]));
  const invByName = new Map(invItems.map((i) => [i.name.trim().toLowerCase(), i]));

  const sufficientItems = [];
  const insufficientItems = [];

  for (const reqItem of calc.ingredients) {
    const inv = (reqItem.ingredientId && invById.get(reqItem.ingredientId)) || invByName.get(reqItem.name.toLowerCase()) || null;
    if (!inv) {
      insufficientItems.push({
        ingredientId: null,
        name: reqItem.name,
        requiredQuantity: reqItem.requiredQuantity,
        unit: reqItem.unit,
        currentStock: 0,
        availableStock: 0,
        shortfall: reqItem.requiredQuantity,
        status: 'missing_from_inventory',
      });
      continue;
    }
    const reqInInvUnit = convertQuantity(reqItem.requiredQuantity, reqItem.unit, inv.unit);
    const reservedOthers = demoState.stockReservations
      .filter((r) => r.businessId === businessId && r.status === 'active' && r.ingredientId === inv.id && r.orderId !== order.id)
      .reduce((s, r) => s + Number(r.quantityReserved), 0);
    const availableStock = Math.max(0, Math.round((Number(inv.currentStock) - reservedOthers) * 1000) / 1000);
    const shortfall = Math.max(0, Math.round((reqInInvUnit - availableStock) * 1000) / 1000);
    const rec = {
      ingredientId: inv.id,
      name: inv.name,
      requiredQuantity: reqInInvUnit,
      unit: inv.unit,
      currentStock: inv.currentStock,
      reservedByOtherOrders: reservedOthers,
      availableStock,
      shortfall,
      preferredSupplierId: inv.preferredSupplierId,
      supplierName: inv.supplierName,
      unitCost: inv.unitCost,
    };
    if (shortfall > 0) insufficientItems.push({ ...rec, status: 'shortage' });
    else sufficientItems.push({ ...rec, status: 'sufficient' });
  }

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    orderStatus: order.orderStatus,
    guestCount: order.guestCount,
    hasShortages: insufficientItems.length > 0,
    sufficientItems,
    insufficientItems,
    isDemo: true,
  };
}

// Procurement
export function createDemoPurchaseRequest(businessId, payload, actorId) {
  const supplier = getDemoRecordById('suppliers', businessId, payload.supplierId, 'Supplier');
  let estimatedCost = 0;
  const enrichedItems = payload.items.map((row) => {
    const ing = getDemoRecordById('ingredients', businessId, row.ingredientId, 'Ingredient');
    const qtyInIngUnit = row.unit ? convertQuantity(row.quantity, row.unit, ing.unit) : row.quantity;
    estimatedCost += qtyInIngUnit * Number(ing.unitCost || 0);
    return {
      ingredientId: ing.id,
      name: ing.name,
      quantity: Math.round(qtyInIngUnit * 1000) / 1000,
      receivedQuantity: 0,
      unit: ing.unit,
      unitCost: ing.unitCost,
    };
  });

  const pr = createDemoRecord('purchaseRequests', businessId, {
    requestNumber: `PR-DEMO-${Math.floor(100 + Math.random() * 899)}`,
    supplierId: supplier.id,
    supplierName: supplier.name,
    relatedOrderId: payload.relatedOrderId || null,
    requestedBy: actorId,
    approvedBy: null,
    receivedBy: null,
    neededByDate: payload.neededByDate,
    items: enrichedItems,
    estimatedCost: Math.round(estimatedCost * 100) / 100,
    approvalStatus: payload.status === 'Draft' ? 'Draft' : 'Pending Approval',
    notes: payload.notes || '[DEMO] Purchase request',
    rejectionReason: '',
    approvedAt: null,
    orderedAt: null,
    receivedAt: null,
    goodsReceipts: [],
  });
  logDemoActivity({
    businessId,
    actorId,
    action: 'purchase_request.created',
    entityType: 'PurchaseRequest',
    entityId: pr.id,
    summary: `Created demo purchase request ${pr.requestNumber} (${pr.approvalStatus})`,
  });
  return pr;
}

export function decideDemoPurchaseRequest(businessId, id, { approvalStatus, rejectionReason = '' }, actorId) {
  const pr = getDemoRecordById('purchaseRequests', businessId, id, 'Purchase Request');
  if (pr.approvalStatus !== 'Pending Approval' && pr.approvalStatus !== 'Draft') {
    throw new AppError(`Cannot approve/reject PR in "${pr.approvalStatus}" status`, 400, 'INVALID_STATE');
  }
  pr.approvalStatus = approvalStatus;
  pr.approvedBy = actorId;
  pr.approvedAt = new Date().toISOString();
  if (approvalStatus === 'Rejected' && rejectionReason) pr.rejectionReason = rejectionReason;
  pr.updatedAt = new Date().toISOString();
  logDemoActivity({
    businessId,
    actorId,
    action: `purchase_request.${approvalStatus.toLowerCase()}`,
    entityType: 'PurchaseRequest',
    entityId: pr.id,
    summary: `Demo PR ${pr.requestNumber} ${approvalStatus}`,
  });
  return pr;
}

export function receiveDemoPurchaseGoods(businessId, id, payload = {}, actor) {
  const pr = getDemoRecordById('purchaseRequests', businessId, id, 'Purchase Request');
  if (!['Approved', 'Ordered', 'Partially Received'].includes(pr.approvalStatus)) {
    throw new AppError(`Cannot receive goods when status is "${pr.approvalStatus}"`, 400, 'INVALID_STATE');
  }
  const { items: requestedReceiptItems = null, syncInventory = true, deliveryRef = '', idempotencyKey = '', notes = '' } = payload;
  if (idempotencyKey && pr.goodsReceipts.some((r) => r.idempotencyKey === idempotencyKey)) {
    throw new AppError('Duplicate goods receipt submission detected.', 409, 'DUPLICATE_RECEIPT');
  }
  const lines = [];
  if (Array.isArray(requestedReceiptItems) && requestedReceiptItems.length > 0) {
    for (const incoming of requestedReceiptItems) {
      const prItem = pr.items.find((it) => it.ingredientId === incoming.ingredientId);
      if (!prItem) throw new AppError('Ingredient does not belong to PR', 400, 'INVALID_ITEM');
      const qty = incoming.unit ? convertQuantity(Number(incoming.receivedQuantity), incoming.unit, prItem.unit) : Number(incoming.receivedQuantity);
      if (qty > 0) lines.push({ prItem, qty });
    }
  } else {
    for (const prItem of pr.items) {
      const rem = prItem.quantity - prItem.receivedQuantity;
      if (rem > 0) lines.push({ prItem, qty: rem });
    }
  }
  if (!lines.length) throw new AppError('No positive quantities provided', 400, 'EMPTY_RECEIPT');

  const receiptNumber = `GRN-${pr.requestNumber}-${pr.goodsReceipts.length + 1}`;
  for (const { prItem, qty } of lines) {
    if (syncInventory) {
      adjustDemoStock(businessId, prItem.ingredientId, {
        type: 'goods_received',
        quantity: qty,
        unit: prItem.unit,
        reason: `[DEMO] Goods Received (${receiptNumber})`,
        referenceType: 'PurchaseRequest',
        referenceId: pr.id,
      }, actor);
    }
    prItem.receivedQuantity = Math.round((prItem.receivedQuantity + qty) * 1000) / 1000;
  }
  pr.goodsReceipts.push({
    receiptNumber,
    deliveryRef,
    idempotencyKey,
    receivedBy: actor?.id || actor,
    receivedByName: actor?.name || '',
    receivedAt: new Date().toISOString(),
    notes,
    items: lines.map(({ prItem, qty }) => ({ ingredientId: prItem.ingredientId, name: prItem.name, quantityReceived: qty, unit: prItem.unit })),
  });
  const allReceived = pr.items.every((it) => it.receivedQuantity >= it.quantity - 0.001);
  pr.approvalStatus = allReceived ? 'Received' : 'Partially Received';
  pr.receivedAt = new Date().toISOString();
  return pr;
}

// Events & Tasks
export function listDemoEventsWithDiagnostics(businessId) {
  const events = demoState.events.filter((e) => e.businessId === businessId);
  const staffMap = new Map(demoState.users.map((u) => [u.id, u]));
  const activeEvents = events.filter((e) => e.status !== 'cancelled');

  const dateCounts = new Map();
  for (const e of activeEvents) dateCounts.set(e.eventDate, (dateCounts.get(e.eventDate) || 0) + 1);
  const overlappingDates = Array.from(dateCounts.entries()).filter(([, c]) => c > 1).map(([d]) => d);

  const staffWarnings = [];
  for (const evt of activeEvents) {
    const assigned = new Set([evt.assignedLeadId, ...(evt.assignedStaffIds || [])].filter(Boolean));
    for (const uid of assigned) {
      const s = staffMap.get(uid);
      if (!s) continue;
      if ((s.availability?.unavailableDates || []).includes(evt.eventDate)) {
        staffWarnings.push({
          eventId: evt.id,
          eventTitle: evt.title,
          eventDate: evt.eventDate,
          staffId: s.id,
          staffName: s.name,
          type: 'unavailable_date',
          message: `${s.name} marked ${evt.eventDate} unavailable.`,
        });
      }
    }
  }

  return {
    events: events.map((e) => ({
      ...e,
      assignedLead: e.assignedLeadId ? sanitizeDemoUser(staffMap.get(e.assignedLeadId) || { id: e.assignedLeadId, name: '' }) : null,
      taskStats: {
        total: demoState.staffTasks.filter((t) => t.eventId === e.id).length,
        completed: demoState.staffTasks.filter((t) => t.eventId === e.id && t.status === 'Completed').length,
      },
    })),
    overlappingDates,
    staffWarnings,
  };
}

export function listDemoTasks(businessId, user, query = {}) {
  let tasks = demoState.staffTasks.filter((t) => t.businessId === businessId);
  if (user.role === 'kitchen_staff') tasks = tasks.filter((t) => t.assignedTo === user.id);
  else if (query.assignedTo && query.assignedTo !== 'all') tasks = tasks.filter((t) => t.assignedTo === query.assignedTo);
  if (query.status && query.status !== 'all') tasks = tasks.filter((t) => t.status === query.status);
  if (query.priority && query.priority !== 'all') tasks = tasks.filter((t) => t.priority === query.priority);
  if (query.overdue === 'true') {
    const now = new Date();
    tasks = tasks.filter((t) => t.status !== 'Completed' && new Date(t.dueDate) < now);
  }
  const eventMap = new Map(demoState.events.map((e) => [e.id, e]));
  return tasks.map((t) => ({
    ...t,
    event: t.eventId && eventMap.get(t.eventId)
      ? { id: eventMap.get(t.eventId).id, title: eventMap.get(t.eventId).title, eventDate: eventMap.get(t.eventId).eventDate }
      : null,
  }));
}

export function createDemoTask(businessId, payload, actorId) {
  let assignedToName = payload.assignedToName || '';
  if (payload.assignedTo) {
    const staff = demoState.users.find((u) => u.id === payload.assignedTo && u.businessId === businessId);
    if (!staff) throw new AppError('Assigned staff member not found', 404, 'NOT_FOUND');
    assignedToName = staff.name;
  }
  const task = createDemoRecord('staffTasks', businessId, {
    title: payload.title,
    description: payload.description || '',
    category: payload.category || 'General Prep',
    eventId: payload.eventId || null,
    orderId: payload.orderId || null,
    assignedTo: payload.assignedTo || null,
    assignedToName,
    priority: payload.priority || 'medium',
    dueDate: new Date(payload.dueDate || payload.deadline).toISOString(),
    status: payload.status || 'Pending',
    blockedReason: payload.blockedReason || '',
    completedAt: payload.status === 'Completed' ? new Date().toISOString() : null,
    createdBy: actorId,
  });
  logDemoActivity({
    businessId,
    actorId,
    action: 'task.created',
    entityType: 'StaffTask',
    entityId: task.id,
    summary: `Created demo task "${task.title}"`,
  });
  return task;
}

// Operations, Agent Conversations & Approvals
export function getDemoOperationsSummary(businessId) {
  const orders = demoState.orders.filter((o) => o.businessId === businessId);
  const activeOrders = orders.filter((o) => o.orderStatus !== 'Cancelled');
  const orderFinancials = summarizeOrderFinancials(orders);
  const ingredients = listDemoIngredients(businessId);
  const tasks = demoState.staffTasks.filter((t) => t.businessId === businessId);
  const pendingPRs = demoState.purchaseRequests.filter(
    (pr) => pr.businessId === businessId && pr.approvalStatus === 'Pending Approval'
  );
  return {
    totalOrders: orders.length,
    activeOrders: activeOrders.length,
    pendingOrders: orders.filter((o) => ['Enquiry', 'Quotation'].includes(o.orderStatus)).length,
    totalRevenue: orderFinancials.quotedAmount,
    quotedAmount: orderFinancials.quotedAmount,
    recordedRevenue: orderFinancials.recordedRevenue,
    outstandingPayments: orderFinancials.outstandingPayments,
    financials: orderFinancials,
    lowStockCount: ingredients.filter((i) => i.isLowStock).length,
    pendingTasksCount: tasks.filter((t) => t.status !== 'Completed').length,
    pendingApprovalsCount: pendingPRs.length,
    isDemo: true,
  };
}

export function createDemoApprovalRequest({
  businessId,
  conversationId = null,
  requestedBy,
  actionType,
  title,
  description = '',
  payload = {},
}) {
  const approval = {
    id: uuid(),
    businessId,
    conversationId,
    requestedBy,
    actionType,
    title: title.startsWith('[DEMO]') ? title : `[DEMO] ${title}`,
    description: description.startsWith('[DEMO]') ? description : `[DEMO] ${description}`,
    payload: { ...payload, isDemo: true },
    status: 'pending',
    reviewedBy: null,
    reviewedAt: null,
    decisionNotes: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  demoState.approvalRequests.unshift(approval);
  return approval;
}

export function decideDemoApprovalRequest(businessId, id, { decision, decisionNotes = '' }, actorId) {
  const approval = getDemoRecordById('approvalRequests', businessId, id, 'Approval Request');
  if (approval.status !== 'pending') {
    throw new AppError('Approval request already processed', 400, 'INVALID_STATE');
  }
  approval.status = decision;
  approval.reviewedBy = actorId;
  approval.reviewedAt = new Date().toISOString();
  approval.decisionNotes = decisionNotes || '[DEMO] Owner decision recorded';
  approval.updatedAt = new Date().toISOString();

  // If linked to a demo PurchaseRequest, Order transition, or Bulk stock adjustment, apply human Owner decision
  const prId = approval.payload?.purchaseRequestId;
  if (prId) {
    const pr = demoState.purchaseRequests.find((p) => p.id === prId && p.businessId === businessId);
    if (pr && ['Draft', 'Pending Approval'].includes(pr.approvalStatus)) {
      pr.approvalStatus = decision === 'approved' ? 'Approved' : 'Rejected';
      pr.approvedBy = actorId;
      pr.approvedAt = new Date().toISOString();
      if (decision === 'rejected') pr.rejectionReason = decisionNotes || '[DEMO] Rejected by owner';
      pr.updatedAt = new Date().toISOString();
    }
  } else if (
    decision === 'approved' &&
    approval.payload?.orderId &&
    approval.payload?.targetOrderStatus
  ) {
    updateDemoOrderStatus(
      businessId,
      approval.payload.orderId,
      approval.payload.targetOrderStatus,
      actorId,
      decisionNotes || `[DEMO] Confirmed via Approval Request ${approval.id}`
    );
  } else if (
    decision === 'approved' &&
    approval.payload?.ingredientId &&
    approval.payload?.stockAdjustment
  ) {
    const reviewer = demoState.users.find((u) => u.id === actorId) || { id: actorId, name: 'Demo Owner' };
    adjustDemoStock(businessId, approval.payload.ingredientId, approval.payload.stockAdjustment, reviewer);
  }

  logDemoActivity({
    businessId,
    actorId,
    action: `approval.${decision}`,
    entityType: 'ApprovalRequest',
    entityId: approval.id,
    summary: `Demo approval "${approval.title}" marked ${decision} by owner`,
  });

  return approval;
}

export function listDemoConversations(businessId, userId) {
  return demoState.agentConversations.filter(
    (c) => c.businessId === businessId && c.userId === userId
  );
}

export function getDemoConversation(businessId, userId, id) {
  assertDemoUuid(id, 'Conversation ID');
  const conv = demoState.agentConversations.find(
    (c) => c.id === id && c.businessId === businessId && c.userId === userId
  );
  if (!conv) throw new AppError('Agent conversation not found', 404, 'NOT_FOUND');
  return conv;
}

export function createDemoConversation(businessId, userId, title) {
  const conv = {
    id: uuid(),
    businessId,
    userId,
    title: title || 'Operations Session (DEMO)',
    messages: [],
    status: 'active',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  demoState.agentConversations.unshift(conv);
  return conv;
}

export function saveDemoConversationMessages(id, messages) {
  const conv = demoState.agentConversations.find((c) => c.id === id);
  if (!conv) return null;
  conv.messages = messages;
  conv.updatedAt = new Date().toISOString();
  return conv;
}
