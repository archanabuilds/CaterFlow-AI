import { prisma } from '../config/db.js';
import { isDemoMode } from '../config/env.js';
import { getDemoDatasetSnapshot } from '../demo/demoRepository.js';
import { AppError } from '../utils/AppError.js';
import { ORDER_STATUSES } from '../utils/constants.js';
import { assertValidUuid, isValidUuid } from '../utils/crudFactory.js';
import {
  computeOrderOutstanding,
  summarizeOrderFinancials,
} from '../utils/financialMetrics.js';
import { convertQuantity } from '../utils/units.js';

export { computeOrderOutstanding, summarizeOrderFinancials };

function round2(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

function round3(value) {
  return Math.round(Number(value || 0) * 1000) / 1000;
}

function toIsoDate(value) {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return value.trim();
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function inDateRange(dateStr, { startDate, endDate } = {}) {
  if (!startDate && !endDate) return true;
  if (!dateStr) return false;
  if (startDate && dateStr < startDate) return false;
  if (endDate && dateStr > endDate) return false;
  return true;
}

async function loadDataset(businessId) {
  if (isDemoMode()) {
    return getDemoDatasetSnapshot(businessId);
  }

  const [
    business,
    orders,
    events,
    ingredients,
    stockReservations,
    stockTransactions,
    purchaseRequests,
    staffTasks,
    recipes,
    menuItems,
    users,
  ] = await Promise.all([
    prisma.business.findUnique({ where: { id: businessId } }),
    prisma.order.findMany({ where: { businessId }, orderBy: { createdAt: 'desc' } }),
    prisma.event.findMany({ where: { businessId }, orderBy: [{ eventDate: 'asc' }, { startTime: 'asc' }] }),
    prisma.ingredient.findMany({ where: { businessId, isActive: true }, orderBy: { name: 'asc' } }),
    prisma.stockReservation.findMany({ where: { businessId, status: 'active' } }),
    prisma.stockTransaction.findMany({ where: { businessId }, orderBy: { createdAt: 'desc' } }),
    prisma.purchaseRequest.findMany({ where: { businessId }, orderBy: { createdAt: 'desc' } }),
    prisma.staffTask.findMany({ where: { businessId }, orderBy: { dueDate: 'asc' } }),
    prisma.recipe.findMany({ where: { businessId } }),
    prisma.menuItem.findMany({ where: { businessId } }),
    prisma.user.findMany({
      where: { businessId },
      select: {
        id: true,
        name: true,
        role: true,
        isActive: true,
        availability: true,
        workCategories: true,
        shift: true,
      },
    }),
  ]);

  return {
    isDemo: false,
    business,
    orders,
    events,
    ingredients,
    stockReservations,
    stockTransactions,
    purchaseRequests,
    staffTasks,
    recipes,
    menuItems,
    users,
  };
}

function enrichIngredients(ingredients, stockReservations) {
  const reservedMap = new Map();
  for (const r of stockReservations) {
    reservedMap.set(String(r.ingredientId), (reservedMap.get(String(r.ingredientId)) || 0) + Number(r.quantityReserved || 0));
  }
  return ingredients.map((ing) => {
    const reservedStock = round3(reservedMap.get(String(ing.id)) || 0);
    const availableStock = Math.max(0, round3(Number(ing.currentStock || 0) - reservedStock));
    const isLowStock = availableStock <= Number(ing.minimumStock || 0);
    return {
      ...ing,
      reservedStock,
      availableStock,
      isLowStock,
      stockValue: round2(Number(ing.currentStock || 0) * Number(ing.unitCost || 0)),
    };
  });
}

function filterOrders(orders, filters = {}) {
  return orders.filter((o) => {
    if (!inDateRange(o.eventDate, filters)) return false;
    if (filters.eventType && filters.eventType !== 'all') {
      const target = filters.eventType.trim().toLowerCase();
      if (!String(o.eventType || '').toLowerCase().includes(target)) {
        return false;
      }
    }
    if (filters.orderStatus && filters.orderStatus !== 'all') {
      if (o.orderStatus !== filters.orderStatus) return false;
    }
    if (filters.paymentStatus && filters.paymentStatus !== 'all') {
      if (o.paymentStatus !== filters.paymentStatus) return false;
    }
    return true;
  });
}

function computeEstimatedOrderRecipeCost(order, menuItems, recipes, ingredients) {
  const selectedMenu = Array.isArray(order.selectedMenu) ? order.selectedMenu : [];
  if (selectedMenu.length === 0) {
    return { estimatedCost: null, hasFullRecipeCoverage: false, reason: 'No menu dishes selected' };
  }

  const menuById = new Map(menuItems.map((m) => [String(m.id), m]));
  const menuByName = new Map(menuItems.map((m) => [m.name.trim().toLowerCase(), m]));
  const recipeById = new Map(recipes.map((r) => [String(r.id), r]));
  const recipeByName = new Map();
  for (const r of recipes) {
    const key = r.name.trim().toLowerCase();
    const existing = recipeByName.get(key);
    if (!existing || r.approvalStatus === 'approved') {
      recipeByName.set(key, r);
    }
  }
  const ingById = new Map(ingredients.map((i) => [String(i.id), i]));
  const ingByName = new Map(ingredients.map((i) => [i.name.trim().toLowerCase(), i]));

  let totalCost = 0;
  for (const selected of selectedMenu) {
    const menu =
      (selected.menuItemId && menuById.get(String(selected.menuItemId))) ||
      menuByName.get(String(selected.name || '').trim().toLowerCase()) ||
      null;
    const lockedSnapshot =
      ['Confirmed', 'Preparing', 'Ready', 'Completed'].includes(order.orderStatus) &&
      selected.recipeSnapshot?.approvalStatus === 'approved'
        ? selected.recipeSnapshot
        : null;
    const recipe =
      lockedSnapshot ||
      (menu?.recipeId && recipeById.get(String(menu.recipeId))) ||
      recipeByName.get(String(menu?.name || selected.name || '').trim().toLowerCase()) ||
      null;

    if (!recipe || recipe.approvalStatus !== 'approved') {
      return {
        estimatedCost: null,
        hasFullRecipeCoverage: false,
        reason: recipe
          ? `Recipe "${recipe.name}" is ${recipe.approvalStatus}`
          : `No recipe for "${selected.name}"`,
      };
    }

    const servingFactor = Number(selected.servingFactor || menu?.servingRuleRatio || 1);
    const scaleFactor = (Number(order.guestCount || 0) * servingFactor) / Number(recipe.baseYield || 1);

    for (const rIng of recipe.ingredients || []) {
      const scaledQty = Number(rIng.quantity || 0) * scaleFactor;
      const inv =
        (rIng.ingredientId && ingById.get(String(rIng.ingredientId))) ||
        ingByName.get(String(rIng.name || '').trim().toLowerCase()) ||
        null;

      let lineCost = 0;
      if (inv) {
        try {
          const qtyInInvUnit = convertQuantity(scaledQty, rIng.unit, inv.unit);
          lineCost = qtyInInvUnit * Number(inv.unitCost || rIng.unitCostSnapshot || 0);
        } catch {
          lineCost = scaledQty * Number(rIng.unitCostSnapshot || 0);
        }
      } else {
        lineCost = scaledQty * Number(rIng.unitCostSnapshot || 0);
      }
      totalCost += lineCost;
    }
  }

  return {
    estimatedCost: round2(totalCost),
    hasFullRecipeCoverage: true,
    reason: 'Calculated deterministically from approved recipes',
  };
}

function getRecordedPrSpent(pr) {
  const items = Array.isArray(pr.items) ? pr.items : [];
  return round2(
    items.reduce((sum, item) => sum + Number(item.receivedQuantity || 0) * Number(item.unitCost || 0), 0)
  );
}

function computeFinancialMetrics(dataset, filteredOrders, filters = {}) {
  const activeOrders = filteredOrders.filter((o) => o.orderStatus !== 'Cancelled');
  const ingCostMap = new Map(dataset.ingredients.map((i) => [String(i.id), Number(i.unitCost || 0)]));

  const { quotedAmount, recordedRevenue, outstandingPayments } =
    summarizeOrderFinancials(activeOrders);

  // Actual recorded expenses ONLY from recorded procurement receipts & recorded wastage transactions
  const filteredPrs = dataset.purchaseRequests.filter((pr) =>
    inDateRange(toIsoDate(pr.receivedAt || pr.neededByDate || pr.createdAt), filters)
  );
  const actualProcurementExpenses = round2(
    filteredPrs.reduce((s, pr) => s + getRecordedPrSpent(pr), 0)
  );

  const filteredTx = dataset.stockTransactions.filter((t) =>
    inDateRange(toIsoDate(t.createdAt), filters)
  );
  const actualWastageExpenses = round2(
    filteredTx
      .filter((t) => t.type === 'wastage')
      .reduce((s, t) => s + Number(t.quantity || 0) * (ingCostMap.get(String(t.ingredientId)) || 0), 0)
  );
  const actualRecordedExpenses = round2(actualProcurementExpenses + actualWastageExpenses);

  // Estimated expenses strictly calculated from approved recipes (clearly tagged as estimate)
  let estimatedExpensesTotal = 0;
  let coveredQuotedTotal = 0;
  let coveredCount = 0;
  for (const order of activeOrders) {
    const est = computeEstimatedOrderRecipeCost(
      order,
      dataset.menuItems,
      dataset.recipes,
      dataset.ingredients
    );
    if (est.hasFullRecipeCoverage && est.estimatedCost !== null) {
      estimatedExpensesTotal += est.estimatedCost;
      coveredQuotedTotal += Number(order.quotation || 0);
      coveredCount += 1;
    }
  }

  const estimatedExpenses = coveredCount > 0 ? round2(estimatedExpensesTotal) : null;
  const estimatedProfit =
    estimatedExpenses !== null ? round2(coveredQuotedTotal - estimatedExpenses) : null;

  // Actual profit ONLY when sufficient actual recorded revenue AND actual recorded expenses exist
  const actualProfitAvailable = recordedRevenue > 0 && actualRecordedExpenses > 0;
  const actualProfit = actualProfitAvailable
    ? round2(recordedRevenue - actualRecordedExpenses)
    : null;

  return {
    quotedAmount,
    recordedRevenue,
    outstandingPayments,
    estimatedExpenses,
    estimatedExpensesIsEstimate: true,
    estimatedExpensesCoverageCount: coveredCount,
    estimatedExpensesTotalOrders: activeOrders.length,
    actualProcurementExpenses,
    actualWastageExpenses,
    actualRecordedExpenses,
    estimatedProfit,
    estimatedProfitIsEstimate: true,
    actualProfit,
    actualProfitAvailable,
    actualProfitNote: actualProfitAvailable
      ? 'Calculated from actual recorded customer payments minus actual recorded procurement receipts and wastage.'
      : 'Insufficient actual recorded revenue and recorded expense transactions to calculate actual profit.',
  };
}

function computeOperationalAlerts(dataset, enrichedInventory) {
  const alerts = [];
  const activeEvents = dataset.events.filter((e) => e.status !== 'cancelled');
  const dateCounts = new Map();
  for (const evt of activeEvents) {
    dateCounts.set(evt.eventDate, (dateCounts.get(evt.eventDate) || 0) + 1);
  }
  const overlapDates = Array.from(dateCounts.entries())
    .filter(([, count]) => count > 1)
    .map(([d]) => d);

  if (overlapDates.length > 0) {
    alerts.push({
      id: 'alert-overlap',
      category: 'calendar',
      severity: 'warning',
      title: `Event date overlap detected (${overlapDates.join(', ')})`,
      detail: 'Multiple catering events share the same date. Review kitchen & staffing capacity.',
      route: '/event-calendar',
    });
  }

  const now = Date.now();
  const overdueTasks = dataset.staffTasks.filter(
    (t) => t.status !== 'Completed' && new Date(t.dueDate).getTime() < now
  );
  if (overdueTasks.length > 0) {
    alerts.push({
      id: 'alert-overdue',
      category: 'tasks',
      severity: 'danger',
      title: `${overdueTasks.length} overdue kitchen/logistics task(s)`,
      detail: overdueTasks
        .slice(0, 3)
        .map((t) => t.title)
        .join('; '),
      route: '/staff-tasks',
    });
  }

  const pendingApprovals = dataset.purchaseRequests.filter(
    (pr) => pr.approvalStatus === 'Pending Approval'
  );
  if (pendingApprovals.length > 0) {
    alerts.push({
      id: 'alert-pr',
      category: 'procurement',
      severity: 'info',
      title: `${pendingApprovals.length} purchase request(s) awaiting owner approval`,
      detail: pendingApprovals
        .slice(0, 3)
        .map((pr) => `${pr.requestNumber} (${pr.supplierName})`)
        .join(', '),
      route: '/procurement',
    });
  }

  const lowStock = enrichedInventory.filter((i) => i.isLowStock);
  if (lowStock.length > 0) {
    alerts.push({
      id: 'alert-stock',
      category: 'inventory',
      severity: 'warning',
      title: `${lowStock.length} ingredient(s) at or below minimum stock`,
      detail: lowStock
        .slice(0, 5)
        .map((i) => i.name)
        .join(', '),
      route: '/inventory',
    });
  }

  return alerts;
}

export async function getDashboardData(businessId, user, filters = {}) {
  const dataset = await loadDataset(businessId);
  const role = user.role;
  const canOrders = ['owner', 'manager'].includes(role);
  const canInventory = ['owner', 'manager', 'inventory_staff'].includes(role);
  const canTasks = ['owner', 'manager', 'kitchen_staff'].includes(role);
  const canProcurement = ['owner', 'manager', 'inventory_staff'].includes(role);

  const enrichedInventory = enrichIngredients(dataset.ingredients, dataset.stockReservations);
  const filteredOrders = filterOrders(dataset.orders, filters);
  const financials = computeFinancialMetrics(dataset, filteredOrders, filters);

  const upcomingEvents = dataset.events
    .filter((e) => e.status !== 'cancelled' && e.status !== 'completed')
    .filter((e) => inDateRange(e.eventDate, filters))
    .filter((e) =>
      filters.eventType && filters.eventType !== 'all'
        ? String(e.eventType || '').toLowerCase().includes(filters.eventType.trim().toLowerCase())
        : true
    );

  const todayStr = new Date().toISOString().slice(0, 10);
  const visibleTasks = dataset.staffTasks.filter((t) =>
    role === 'kitchen_staff' ? String(t.assignedTo) === String(user.id) : true
  );
  const pendingTasks = visibleTasks.filter((t) => t.status !== 'Completed');
  const todaysTasks = visibleTasks
    .filter((t) => {
      const dueStr = toIsoDate(t.dueDate);
      const isOverdue = t.status !== 'Completed' && dueStr < todayStr;
      return dueStr === todayStr || isOverdue;
    })
    .map((t) => ({
      ...t,
      isToday: toIsoDate(t.dueDate) === todayStr,
      isOverdue: t.status !== 'Completed' && toIsoDate(t.dueDate) < todayStr,
    }));

  const lowStockAlerts = enrichedInventory.filter((i) => i.isLowStock);

  // Build Revenue Chart grouped by eventDate / month cleanly from backend data
  const ingCostMap = new Map(dataset.ingredients.map((i) => [String(i.id), Number(i.unitCost || 0)]));
  const chartMap = new Map();
  for (const o of filteredOrders.filter((ord) => ord.orderStatus !== 'Cancelled')) {
    const key = o.eventDate || toIsoDate(o.createdAt);
    const curr = chartMap.get(key) || {
      date: key,
      label: key,
      quotedAmount: 0,
      recordedRevenue: 0,
      recordedExpenses: 0,
    };
    curr.quotedAmount = round2(curr.quotedAmount + Number(o.quotation || 0));
    curr.recordedRevenue = round2(curr.recordedRevenue + Number(o.advancePayment || 0));
    chartMap.set(key, curr);
  }
  for (const pr of dataset.purchaseRequests) {
    const spent = getRecordedPrSpent(pr);
    if (spent <= 0) continue;
    const key = toIsoDate(pr.receivedAt || pr.neededByDate || pr.createdAt);
    if (!inDateRange(key, filters)) continue;
    const curr = chartMap.get(key) || {
      date: key,
      label: key,
      quotedAmount: 0,
      recordedRevenue: 0,
      recordedExpenses: 0,
    };
    curr.recordedExpenses = round2(curr.recordedExpenses + spent);
    chartMap.set(key, curr);
  }
  for (const tx of dataset.stockTransactions.filter((t) => t.type === 'wastage')) {
    const key = toIsoDate(tx.createdAt);
    if (!inDateRange(key, filters)) continue;
    const cost = Number(tx.quantity || 0) * (ingCostMap.get(String(tx.ingredientId)) || 0);
    const curr = chartMap.get(key) || {
      date: key,
      label: key,
      quotedAmount: 0,
      recordedRevenue: 0,
      recordedExpenses: 0,
    };
    curr.recordedExpenses = round2(curr.recordedExpenses + cost);
    chartMap.set(key, curr);
  }

  const revenueChart = Array.from(chartMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  const orderStatusChart = ORDER_STATUSES.map((status) => ({
    status,
    label: status,
    count: filteredOrders.filter((o) => o.orderStatus === status).length,
  }));

  const allAlerts = computeOperationalAlerts(dataset, enrichedInventory);
  const roleScopedAlerts = allAlerts.filter((a) => {
    if (a.category === 'inventory') return canInventory;
    if (a.category === 'procurement') return canProcurement;
    if (a.category === 'tasks') return canTasks;
    if (a.category === 'calendar') return canOrders || role === 'kitchen_staff';
    return false;
  });

  const metrics = {
    upcomingEventsCount: canOrders || role === 'kitchen_staff' ? upcomingEvents.length : null,
    totalOrders: canOrders ? filteredOrders.length : null,
    pendingOrders: canOrders
      ? filteredOrders.filter((o) => ['Enquiry', 'Quotation'].includes(o.orderStatus)).length
      : null,
    completedOrders: canOrders
      ? filteredOrders.filter((o) => o.orderStatus === 'Completed').length
      : null,
    cancelledOrders: canOrders
      ? filteredOrders.filter((o) => o.orderStatus === 'Cancelled').length
      : null,
    lowStockCount: canInventory ? lowStockAlerts.length : null,
    pendingTasksCount: canTasks ? pendingTasks.length : null,
    recordedRevenue: canOrders ? financials.recordedRevenue : null,
    outstandingPayments: canOrders ? financials.outstandingPayments : null,
    quotedAmount: canOrders ? financials.quotedAmount : null,
  };

  return {
    isDemo: Boolean(dataset.isDemo),
    role,
    metrics,
    financials: canOrders ? financials : null,
    recentOrders: canOrders
      ? filteredOrders.slice(0, 8).map((o) => ({
          id: o.id,
          orderNumber: o.orderNumber,
          customerName: o.customerName,
          eventType: o.eventType,
          eventDate: o.eventDate,
          eventTime: o.eventTime,
          guestCount: o.guestCount,
          quotation: o.quotation,
          advancePayment: o.advancePayment,
          balanceDue: round2(Math.max(0, Number(o.quotation || 0) - Number(o.advancePayment || 0))),
          paymentStatus: o.paymentStatus,
          orderStatus: o.orderStatus,
        }))
      : [],
    upcomingEvents: canOrders || role === 'kitchen_staff' ? upcomingEvents.slice(0, 8) : [],
    todaysTasks: canTasks ? todaysTasks : [],
    lowStockAlerts: canInventory ? lowStockAlerts : [],
    operationalAlerts: roleScopedAlerts,
    revenueChart: canOrders ? revenueChart : [],
    orderStatusChart: canOrders ? orderStatusChart : [],
  };
}

export async function getDailyReport(businessId, filters = {}) {
  const dataset = await loadDataset(businessId);
  const targetDate = filters.date || filters.startDate || new Date().toISOString().slice(0, 10);
  const dateFilter = { startDate: targetDate, endDate: targetDate, ...filters };
  if (!filters.startDate && !filters.endDate) {
    dateFilter.startDate = targetDate;
    dateFilter.endDate = targetDate;
  }

  const orders = filterOrders(dataset.orders, dateFilter);
  const events = dataset.events.filter((e) => inDateRange(e.eventDate, dateFilter));
  const tasks = dataset.staffTasks.filter((t) => inDateRange(toIsoDate(t.dueDate), dateFilter));
  const stockMovements = dataset.stockTransactions.filter((t) =>
    inDateRange(toIsoDate(t.createdAt), dateFilter)
  );
  const financials = computeFinancialMetrics(dataset, orders, dateFilter);
  const overallFinancials = summarizeOrderFinancials(dataset.orders);

  return {
    isDemo: Boolean(dataset.isDemo),
    reportType: 'daily',
    date: targetDate,
    counts: {
      orders: orders.length,
      events: events.length,
      tasksDue: tasks.length,
      tasksCompleted: tasks.filter((t) => t.status === 'Completed').length,
      stockMovements: stockMovements.length,
    },
    financials,
    dateScopedFinancials: financials,
    overallFinancials,
    orders,
    events,
    tasks,
    stockMovements,
  };
}

export async function getWeeklyReport(businessId, filters = {}) {
  const dataset = await loadDataset(businessId);
  const filteredOrders = filterOrders(dataset.orders, filters);
  const financials = computeFinancialMetrics(dataset, filteredOrders, filters);
  const ingCostMap = new Map(dataset.ingredients.map((i) => [String(i.id), Number(i.unitCost || 0)]));

  const dayMap = new Map();
  const ensureDay = (dateKey) => {
    if (!dayMap.has(dateKey)) {
      dayMap.set(dateKey, {
        date: dateKey,
        ordersCount: 0,
        eventsCount: 0,
        quotedAmount: 0,
        recordedRevenue: 0,
        recordedExpenses: 0,
        tasksCompleted: 0,
      });
    }
    return dayMap.get(dateKey);
  };

  for (const o of filteredOrders) {
    const row = ensureDay(o.eventDate);
    row.ordersCount += 1;
    if (o.orderStatus !== 'Cancelled') {
      row.quotedAmount = round2(row.quotedAmount + Number(o.quotation || 0));
      row.recordedRevenue = round2(row.recordedRevenue + Number(o.advancePayment || 0));
    }
  }
  for (const evt of dataset.events.filter((e) => inDateRange(e.eventDate, filters))) {
    ensureDay(evt.eventDate).eventsCount += 1;
  }
  for (const pr of dataset.purchaseRequests) {
    const spent = getRecordedPrSpent(pr);
    const d = toIsoDate(pr.receivedAt || pr.neededByDate || pr.createdAt);
    if (spent > 0 && inDateRange(d, filters)) {
      ensureDay(d).recordedExpenses = round2(ensureDay(d).recordedExpenses + spent);
    }
  }
  for (const tx of dataset.stockTransactions.filter((t) => t.type === 'wastage')) {
    const d = toIsoDate(tx.createdAt);
    if (inDateRange(d, filters)) {
      const cost = Number(tx.quantity || 0) * (ingCostMap.get(String(tx.ingredientId)) || 0);
      ensureDay(d).recordedExpenses = round2(ensureDay(d).recordedExpenses + cost);
    }
  }
  for (const t of dataset.staffTasks.filter((task) => task.status === 'Completed')) {
    const d = toIsoDate(t.completedAt || t.dueDate);
    if (inDateRange(d, filters)) {
      ensureDay(d).tasksCompleted += 1;
    }
  }

  const days = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  return {
    isDemo: Boolean(dataset.isDemo),
    reportType: 'weekly',
    filters,
    financials,
    days,
  };
}

export async function getMonthlyReport(businessId, filters = {}) {
  const dataset = await loadDataset(businessId);
  const filteredOrders = filterOrders(dataset.orders, filters);
  const financials = computeFinancialMetrics(dataset, filteredOrders, filters);
  const ingCostMap = new Map(dataset.ingredients.map((i) => [String(i.id), Number(i.unitCost || 0)]));

  const monthMap = new Map();
  const ensureMonth = (monthKey) => {
    if (!monthMap.has(monthKey)) {
      monthMap.set(monthKey, {
        month: monthKey,
        ordersCount: 0,
        completedOrders: 0,
        cancelledOrders: 0,
        quotedAmount: 0,
        recordedRevenue: 0,
        outstandingPayments: 0,
        recordedExpenses: 0,
      });
    }
    return monthMap.get(monthKey);
  };

  for (const o of filteredOrders) {
    const monthKey = (o.eventDate || toIsoDate(o.createdAt)).slice(0, 7) || 'unknown';
    const row = ensureMonth(monthKey);
    row.ordersCount += 1;
    if (o.orderStatus === 'Completed') row.completedOrders += 1;
    if (o.orderStatus === 'Cancelled') row.cancelledOrders += 1;
    if (o.orderStatus !== 'Cancelled') {
      row.quotedAmount = round2(row.quotedAmount + Number(o.quotation || 0));
      row.recordedRevenue = round2(row.recordedRevenue + Number(o.advancePayment || 0));
      row.outstandingPayments = round2(
        row.outstandingPayments + Math.max(0, Number(o.quotation || 0) - Number(o.advancePayment || 0))
      );
    }
  }

  for (const pr of dataset.purchaseRequests) {
    const spent = getRecordedPrSpent(pr);
    const d = toIsoDate(pr.receivedAt || pr.neededByDate || pr.createdAt);
    if (spent > 0 && inDateRange(d, filters)) {
      const m = d.slice(0, 7);
      ensureMonth(m).recordedExpenses = round2(ensureMonth(m).recordedExpenses + spent);
    }
  }

  for (const tx of dataset.stockTransactions.filter((t) => t.type === 'wastage')) {
    const d = toIsoDate(tx.createdAt);
    if (inDateRange(d, filters)) {
      const m = d.slice(0, 7);
      const cost = Number(tx.quantity || 0) * (ingCostMap.get(String(tx.ingredientId)) || 0);
      ensureMonth(m).recordedExpenses = round2(ensureMonth(m).recordedExpenses + cost);
    }
  }

  const months = Array.from(monthMap.values()).sort((a, b) => a.month.localeCompare(b.month));
  return {
    isDemo: Boolean(dataset.isDemo),
    reportType: 'monthly',
    filters,
    financials,
    months,
  };
}

export async function getEventCostReport(businessId, filters = {}) {
  const dataset = await loadDataset(businessId);
  const filteredOrders = filterOrders(dataset.orders, filters);
  const ingCostMap = new Map(dataset.ingredients.map((i) => [String(i.id), Number(i.unitCost || 0)]));

  const rows = filteredOrders.map((order) => {
    const isCancelled = order.orderStatus === 'Cancelled';
    const quotedAmount = isCancelled ? 0 : round2(order.quotation);
    const recordedRevenue = isCancelled ? 0 : round2(order.advancePayment);
    const outstandingPayment = isCancelled
      ? 0
      : round2(Math.max(0, Number(order.quotation || 0) - Number(order.advancePayment || 0)));

    const est = computeEstimatedOrderRecipeCost(
      order,
      dataset.menuItems,
      dataset.recipes,
      dataset.ingredients
    );

    const orderTx = dataset.stockTransactions.filter(
      (t) =>
        String(t.relatedOrderId) === String(order.id) &&
        ['deduction', 'wastage'].includes(t.type)
    );
    const actualRecordedExpenses = round2(
      orderTx.reduce(
        (s, t) => s + Number(t.quantity || 0) * (ingCostMap.get(String(t.ingredientId)) || 0),
        0
      )
    );

    const estimatedProfit =
      !isCancelled && est.estimatedCost !== null ? round2(quotedAmount - est.estimatedCost) : null;
    const actualProfitAvailable = !isCancelled && recordedRevenue > 0 && actualRecordedExpenses > 0;
    const actualProfit = actualProfitAvailable
      ? round2(recordedRevenue - actualRecordedExpenses)
      : null;

    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      eventType: order.eventType,
      eventDate: order.eventDate,
      guestCount: order.guestCount,
      orderStatus: order.orderStatus,
      paymentStatus: order.paymentStatus,
      quotedAmount,
      recordedRevenue,
      outstandingPayment,
      estimatedExpenses: est.estimatedCost,
      estimatedExpensesBasis: est.reason,
      actualRecordedExpenses,
      estimatedProfit,
      actualProfit,
      actualProfitAvailable,
    };
  });

  return {
    isDemo: Boolean(dataset.isDemo),
    reportType: 'event-costs',
    filters,
    financials: computeFinancialMetrics(dataset, filteredOrders, filters),
    rows,
  };
}

export async function getIngredientUsageReport(businessId, filters = {}) {
  const dataset = await loadDataset(businessId);
  const enriched = enrichIngredients(dataset.ingredients, dataset.stockReservations);
  const ingMap = new Map(enriched.map((i) => [String(i.id), i]));
  const filteredTx = dataset.stockTransactions.filter((t) =>
    inDateRange(toIsoDate(t.createdAt), filters)
  );

  const usageMap = new Map();
  for (const ing of enriched) {
    usageMap.set(String(ing.id), {
      ingredientId: ing.id,
      name: ing.name,
      category: ing.category,
      unit: ing.unit,
      unitCost: ing.unitCost,
      currentStock: ing.currentStock,
      availableStock: ing.availableStock,
      consumedQuantity: 0,
      receivedQuantity: 0,
      wastageQuantity: 0,
      estimatedUsageCost: 0,
    });
  }

  for (const tx of filteredTx) {
    const key = String(tx.ingredientId);
    const ing = ingMap.get(key);
    const row = usageMap.get(key) || {
      ingredientId: tx.ingredientId,
      name: tx.ingredientName,
      category: ing?.category || 'Uncategorized',
      unit: tx.unit,
      unitCost: ing?.unitCost || 0,
      currentStock: ing?.currentStock || 0,
      availableStock: ing?.availableStock || 0,
      consumedQuantity: 0,
      receivedQuantity: 0,
      wastageQuantity: 0,
      estimatedUsageCost: 0,
    };

    const qty = Number(tx.quantity || 0);
    if (tx.type === 'deduction') {
      row.consumedQuantity = round3(row.consumedQuantity + qty);
      row.estimatedUsageCost = round2(row.estimatedUsageCost + qty * Number(row.unitCost || 0));
    } else if (tx.type === 'goods_received' || tx.type === 'addition') {
      row.receivedQuantity = round3(row.receivedQuantity + qty);
    } else if (tx.type === 'wastage') {
      row.wastageQuantity = round3(row.wastageQuantity + qty);
    }
    usageMap.set(key, row);
  }

  return {
    isDemo: Boolean(dataset.isDemo),
    reportType: 'ingredient-usage',
    filters,
    rows: Array.from(usageMap.values()).sort((a, b) => b.consumedQuantity - a.consumedQuantity),
  };
}

export async function getWastageReport(businessId, filters = {}) {
  const dataset = await loadDataset(businessId);
  const ingMap = new Map(dataset.ingredients.map((i) => [String(i.id), i]));
  const wastageTx = dataset.stockTransactions.filter(
    (t) => t.type === 'wastage' && inDateRange(toIsoDate(t.createdAt), filters)
  );

  let totalWastageValue = 0;
  const byIngredientMap = new Map();
  const entries = wastageTx.map((tx) => {
    const ing = ingMap.get(String(tx.ingredientId));
    const unitCost = Number(ing?.unitCost || 0);
    const costImpact = round2(Number(tx.quantity || 0) * unitCost);
    totalWastageValue = round2(totalWastageValue + costImpact);

    const aggKey = String(tx.ingredientId);
    const agg = byIngredientMap.get(aggKey) || {
      ingredientId: tx.ingredientId,
      name: tx.ingredientName,
      unit: tx.unit,
      totalQuantity: 0,
      totalCostImpact: 0,
      incidentsCount: 0,
    };
    agg.totalQuantity = round3(agg.totalQuantity + Number(tx.quantity || 0));
    agg.totalCostImpact = round2(agg.totalCostImpact + costImpact);
    agg.incidentsCount += 1;
    byIngredientMap.set(aggKey, agg);

    return {
      id: tx.id,
      ingredientId: tx.ingredientId,
      ingredientName: tx.ingredientName,
      quantity: tx.quantity,
      unit: tx.unit,
      costImpact,
      reason: tx.reason,
      performedByName: tx.performedByName || 'System',
      createdAt: tx.createdAt,
    };
  });

  return {
    isDemo: Boolean(dataset.isDemo),
    reportType: 'wastage',
    filters,
    totalIncidents: entries.length,
    totalWastageValue,
    byIngredient: Array.from(byIngredientMap.values()),
    entries,
  };
}

export async function getProcurementSpendingReport(businessId, filters = {}) {
  const dataset = await loadDataset(businessId);
  const filteredPrs = dataset.purchaseRequests.filter((pr) =>
    inDateRange(toIsoDate(pr.receivedAt || pr.neededByDate || pr.createdAt), filters)
  );

  let totalEstimatedPipeline = 0;
  let totalActualReceivedSpend = 0;
  const bySupplierMap = new Map();
  const byStatusMap = new Map();

  for (const pr of filteredPrs) {
    const actualSpent = getRecordedPrSpent(pr);
    const estCost = Number(pr.estimatedCost || 0);
    if (pr.approvalStatus !== 'Cancelled' && pr.approvalStatus !== 'Rejected') {
      totalEstimatedPipeline = round2(totalEstimatedPipeline + estCost);
    }
    totalActualReceivedSpend = round2(totalActualReceivedSpend + actualSpent);

    const supKey = String(pr.supplierId);
    const sup = bySupplierMap.get(supKey) || {
      supplierId: pr.supplierId,
      supplierName: pr.supplierName,
      requestsCount: 0,
      estimatedSpend: 0,
      actualRecordedSpend: 0,
    };
    sup.requestsCount += 1;
    if (pr.approvalStatus !== 'Cancelled' && pr.approvalStatus !== 'Rejected') {
      sup.estimatedSpend = round2(sup.estimatedSpend + estCost);
    }
    sup.actualRecordedSpend = round2(sup.actualRecordedSpend + actualSpent);
    bySupplierMap.set(supKey, sup);

    const st = pr.approvalStatus;
    const stEntry = byStatusMap.get(st) || { status: st, count: 0, estimatedCost: 0 };
    stEntry.count += 1;
    stEntry.estimatedCost = round2(stEntry.estimatedCost + estCost);
    byStatusMap.set(st, stEntry);
  }

  return {
    isDemo: Boolean(dataset.isDemo),
    reportType: 'procurement-spending',
    filters,
    totalRequests: filteredPrs.length,
    totalEstimatedPipeline,
    totalActualReceivedSpend,
    bySupplier: Array.from(bySupplierMap.values()).sort(
      (a, b) => b.actualRecordedSpend - a.actualRecordedSpend
    ),
    byStatus: Array.from(byStatusMap.values()),
    requests: filteredPrs.map((pr) => ({
      id: pr.id,
      requestNumber: pr.requestNumber,
      supplierName: pr.supplierName,
      neededByDate: pr.neededByDate,
      approvalStatus: pr.approvalStatus,
      estimatedCost: pr.estimatedCost,
      actualRecordedSpend: getRecordedPrSpent(pr),
    })),
  };
}

export async function getTaskCompletionReport(businessId, user, filters = {}) {
  const dataset = await loadDataset(businessId);
  const scopedTasks = dataset.staffTasks
    .filter((t) => (user.role === 'kitchen_staff' ? String(t.assignedTo) === String(user.id) : true))
    .filter((t) => inDateRange(toIsoDate(t.dueDate), filters));

  const now = Date.now();
  const total = scopedTasks.length;
  const completed = scopedTasks.filter((t) => t.status === 'Completed').length;
  const inProgress = scopedTasks.filter((t) => t.status === 'In Progress').length;
  const pending = scopedTasks.filter((t) => t.status === 'Pending').length;
  const blocked = scopedTasks.filter((t) => t.status === 'Blocked').length;
  const overdue = scopedTasks.filter(
    (t) => t.status !== 'Completed' && new Date(t.dueDate).getTime() < now
  ).length;
  const completionRate = total > 0 ? Math.round((completed / total) * 100) : 0;

  const byStaffMap = new Map();
  for (const t of scopedTasks) {
    const key = t.assignedToName || 'Unassigned';
    const row = byStaffMap.get(key) || {
      assignee: key,
      total: 0,
      completed: 0,
      pending: 0,
      overdue: 0,
    };
    row.total += 1;
    if (t.status === 'Completed') row.completed += 1;
    else {
      row.pending += 1;
      if (new Date(t.dueDate).getTime() < now) row.overdue += 1;
    }
    byStaffMap.set(key, row);
  }

  return {
    isDemo: Boolean(dataset.isDemo),
    reportType: 'task-completion',
    filters,
    summary: { total, completed, inProgress, pending, blocked, overdue, completionRate },
    byAssignee: Array.from(byStaffMap.values()),
    tasks: scopedTasks,
  };
}

export async function getPaymentStatusReport(businessId, filters = {}) {
  const dataset = await loadDataset(businessId);
  const filteredOrders = filterOrders(dataset.orders, filters);
  const financials = computeFinancialMetrics(dataset, filteredOrders, filters);

  const byPaymentStatus = ['paid', 'partial', 'unpaid'].map((status) => {
    const group = filteredOrders.filter(
      (o) => o.orderStatus !== 'Cancelled' && o.paymentStatus === status
    );
    return {
      paymentStatus: status,
      count: group.length,
      quotedAmount: round2(group.reduce((s, o) => s + Number(o.quotation || 0), 0)),
      recordedRevenue: round2(group.reduce((s, o) => s + Number(o.advancePayment || 0), 0)),
      outstandingPayments: round2(
        group.reduce(
          (s, o) => s + Math.max(0, Number(o.quotation || 0) - Number(o.advancePayment || 0)),
          0
        )
      ),
    };
  });

  return {
    isDemo: Boolean(dataset.isDemo),
    reportType: 'payments',
    filters,
    financials,
    byPaymentStatus,
    orders: filteredOrders.map((o) => ({
      id: o.id,
      orderNumber: o.orderNumber,
      customerName: o.customerName,
      eventType: o.eventType,
      eventDate: o.eventDate,
      orderStatus: o.orderStatus,
      paymentStatus: o.paymentStatus,
      quotedAmount: o.orderStatus === 'Cancelled' ? 0 : round2(o.quotation),
      recordedRevenue: o.orderStatus === 'Cancelled' ? 0 : round2(o.advancePayment),
      outstandingPayment:
        o.orderStatus === 'Cancelled'
          ? 0
          : round2(Math.max(0, Number(o.quotation || 0) - Number(o.advancePayment || 0))),
    })),
  };
}

// CSV Helpers & Exports
function csvCell(value) {
  let str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

export async function exportOrdersCsv(businessId, filters = {}) {
  const dataset = await loadDataset(businessId);
  const orders = filterOrders(dataset.orders, filters);
  const headers = [
    'Order Number',
    'Customer',
    'Phone',
    'Event Type',
    'Event Date',
    'Event Time',
    'Venue',
    'Guests',
    'Meal Type',
    'Order Status',
    'Payment Status',
    'Quoted Amount (INR)',
    'Recorded Revenue (INR)',
    'Outstanding Payment (INR)',
    ...(dataset.isDemo ? ['Mode'] : []),
  ];
  const lines = [
    headers.map(csvCell).join(','),
    ...orders.map((o) => {
      const isCancelled = o.orderStatus === 'Cancelled';
      const quoted = isCancelled ? 0 : round2(o.quotation);
      const recorded = isCancelled ? 0 : round2(o.advancePayment);
      const balance = isCancelled ? 0 : round2(Math.max(0, quoted - recorded));
      return [
        o.orderNumber,
        o.customerName,
        o.phone,
        o.eventType,
        o.eventDate,
        o.eventTime,
        o.venue,
        o.guestCount,
        o.mealType,
        o.orderStatus,
        o.paymentStatus,
        quoted,
        recorded,
        balance,
        ...(dataset.isDemo ? ['DEMO'] : []),
      ]
        .map(csvCell)
        .join(',');
    }),
  ];
  return lines.join('\n');
}

export async function exportInventoryCsv(businessId) {
  const dataset = await loadDataset(businessId);
  const enriched = enrichIngredients(dataset.ingredients, dataset.stockReservations);
  const headers = [
    'Ingredient Name',
    'Category',
    'Current Stock',
    'Reserved Stock',
    'Available Stock',
    'Minimum Stock',
    'Unit',
    'Unit Cost (INR)',
    'Stock Value (INR)',
    'Low Stock',
    'Supplier',
    ...(dataset.isDemo ? ['Mode'] : []),
  ];
  const lines = [
    headers.map(csvCell).join(','),
    ...enriched.map((i) =>
      [
        i.name,
        i.category,
        i.currentStock,
        i.reservedStock,
        i.availableStock,
        i.minimumStock,
        i.unit,
        i.unitCost,
        i.stockValue,
        i.isLowStock ? 'YES' : 'NO',
        i.supplierName || '',
        ...(dataset.isDemo ? ['DEMO'] : []),
      ]
        .map(csvCell)
        .join(',')
    ),
  ];
  return lines.join('\n');
}

function escapeHtml(text = '') {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function getPrintableEventReport(businessId, orderId = null, filters = {}) {
  const dataset = await loadDataset(businessId);
  let targetOrders;
  if (orderId) {
    assertValidUuid(orderId, 'Order ID');
    const found = dataset.orders.find((o) => String(o.id) === String(orderId));
    if (!found) throw new AppError('Order not found', 404, 'NOT_FOUND');
    targetOrders = [found];
  } else {
    targetOrders = filterOrders(dataset.orders, filters);
  }

  const eventsData = targetOrders.map((o) => {
    const est = computeEstimatedOrderRecipeCost(
      o,
      dataset.menuItems,
      dataset.recipes,
      dataset.ingredients
    );
    const linkedTasks = dataset.staffTasks.filter((t) => String(t.orderId) === String(o.id));
    const isCancelled = o.orderStatus === 'Cancelled';
    return {
      orderId: o.id,
      orderNumber: o.orderNumber,
      customerName: o.customerName,
      phone: o.phone,
      eventType: o.eventType,
      eventDate: o.eventDate,
      eventTime: o.eventTime,
      venue: o.venue,
      guestCount: o.guestCount,
      mealType: o.mealType,
      orderStatus: o.orderStatus,
      paymentStatus: o.paymentStatus,
      selectedMenu: o.selectedMenu || [],
      quotedAmount: isCancelled ? 0 : round2(o.quotation),
      recordedRevenue: isCancelled ? 0 : round2(o.advancePayment),
      outstandingPayment: isCancelled
        ? 0
        : round2(Math.max(0, Number(o.quotation || 0) - Number(o.advancePayment || 0))),
      estimatedExpenses: est.estimatedCost,
      estimatedExpensesBasis: est.reason,
      tasksCount: linkedTasks.length,
      completedTasksCount: linkedTasks.filter((t) => t.status === 'Completed').length,
      tasks: linkedTasks.map((t) => ({
        title: t.title,
        assignedToName: t.assignedToName || 'Unassigned',
        status: t.status,
        priority: t.priority,
      })),
    };
  });

  const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>CaterFlow Printable Event Report</title>
<style>body{font-family:Arial,sans-serif;margin:24px;color:#111}h1,h2{margin-bottom:6px}table{width:100%;border-collapse:collapse;margin-top:12px}th,td{border:1px solid #ddd;padding:8px;text-align:left;font-size:13px}th{background:#f5f5f5}.badge{display:inline-block;padding:2px 8px;border:1px solid #d97706;color:#92400e;font-size:12px;border-radius:4px}</style>
</head>
<body>
<h1>${escapeHtml(dataset.business?.name || 'CaterFlow AI')} — Printable Event Report ${dataset.isDemo ? '<span class="badge">DEMO MODE</span>' : ''}</h1>
<p>Generated: ${new Date().toISOString()}</p>
<table>
<thead><tr><th>Order</th><th>Customer</th><th>Event</th><th>Date</th><th>Guests</th><th>Status</th><th>Quoted (INR)</th><th>Recorded (INR)</th><th>Outstanding (INR)</th><th>Est. Recipe Cost (INR)</th></tr></thead>
<tbody>
${eventsData
  .map(
    (e) =>
      `<tr><td>${escapeHtml(e.orderNumber)}</td><td>${escapeHtml(e.customerName)}</td><td>${escapeHtml(e.eventType)} (${escapeHtml(e.venue)})</td><td>${escapeHtml(e.eventDate)}</td><td>${e.guestCount}</td><td>${escapeHtml(e.orderStatus)}</td><td>${e.quotedAmount}</td><td>${e.recordedRevenue}</td><td>${e.outstandingPayment}</td><td>${e.estimatedExpenses ?? 'N/A'}</td></tr>`
  )
  .join('')}
</tbody>
</table>
</body></html>`;

  return {
    isDemo: Boolean(dataset.isDemo),
    business: {
      name: dataset.business?.name || 'CaterFlow Catering',
      branchCity: dataset.business?.branchCity || '',
      phone: dataset.business?.phone || '',
      gstin: dataset.business?.gstin || '',
    },
    events: eventsData,
    html,
  };
}

export async function getPrintablePurchaseRequest(businessId, prId) {
  assertValidUuid(prId, 'Purchase Request ID');
  const dataset = await loadDataset(businessId);
  const pr = dataset.purchaseRequests.find((p) => String(p.id) === String(prId));
  if (!pr) {
    throw new AppError('Purchase request not found', 404, 'NOT_FOUND');
  }
  const actualRecordedSpend = getRecordedPrSpent(pr);

  const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>${escapeHtml(pr.requestNumber)} Print View</title>
<style>body{font-family:Arial,sans-serif;margin:24px;color:#111}table{width:100%;border-collapse:collapse;margin-top:14px}th,td{border:1px solid #ddd;padding:8px;text-align:left;font-size:13px}th{background:#f5f5f5}.badge{display:inline-block;padding:2px 8px;border:1px solid #d97706;color:#92400e;font-size:12px;border-radius:4px}</style>
</head>
<body>
<h1>Purchase Request: ${escapeHtml(pr.requestNumber)} ${dataset.isDemo ? '<span class="badge">DEMO MODE</span>' : ''}</h1>
<p><strong>Business:</strong> ${escapeHtml(dataset.business?.name || 'CaterFlow Catering')} | <strong>Supplier:</strong> ${escapeHtml(pr.supplierName)}</p>
<p><strong>Status:</strong> ${escapeHtml(pr.approvalStatus)} | <strong>Needed By:</strong> ${escapeHtml(pr.neededByDate)} | <strong>Estimated Cost:</strong> INR ${round2(pr.estimatedCost)} | <strong>Recorded Received Spend:</strong> INR ${actualRecordedSpend}</p>
<table>
<thead><tr><th>Ingredient</th><th>Requested Qty</th><th>Received Qty</th><th>Unit</th><th>Unit Cost (INR)</th><th>Line Est. (INR)</th></tr></thead>
<tbody>
${(pr.items || [])
  .map(
    (it) =>
      `<tr><td>${escapeHtml(it.name)}</td><td>${it.quantity}</td><td>${it.receivedQuantity || 0}</td><td>${escapeHtml(it.unit)}</td><td>${it.unitCost}</td><td>${round2(Number(it.quantity) * Number(it.unitCost))}</td></tr>`
  )
  .join('')}
</tbody>
</table>
</body></html>`;

  return {
    isDemo: Boolean(dataset.isDemo),
    business: {
      name: dataset.business?.name || 'CaterFlow Catering',
      branchCity: dataset.business?.branchCity || '',
      address: dataset.business?.address || '',
      phone: dataset.business?.phone || '',
      gstin: dataset.business?.gstin || '',
    },
    purchaseRequest: {
      ...pr,
      actualRecordedSpend,
    },
    html,
  };
}
