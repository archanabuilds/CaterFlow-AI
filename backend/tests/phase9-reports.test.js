import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { DEMO_CREDENTIALS } from '../src/demo/demoData.js';
import { resetDemoState } from '../src/demo/demoRepository.js';
import { startTestPostgres } from './pgTestHarness.js';
import {
  buildAuthHeader,
  createSupabaseAuthMock,
  extractAuthCredential,
} from './supabaseTestMock.js';

async function rawFetch(baseUrl, route, { method = 'GET', cookie = '', body = undefined } = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...buildAuthHeader(cookie),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const setCookie = res.headers.get('set-cookie') || '';
  const contentType = res.headers.get('content-type') || '';
  const text = await res.text();
  let data = null;
  if (contentType.includes('application/json') && text) {
    data = JSON.parse(text);
  }
  return { status: res.status, headers: res.headers, contentType, text, data, setCookie };
}

test('Phase 9 (DEMO_MODE=true): dashboard metrics, 9 reports, filters, CSV/print exports, RBAC, and live updates', async () => {
  const savedDemo = process.env.DEMO_MODE;
  const savedNodeEnv = process.env.NODE_ENV;

  process.env.NODE_ENV = 'development';
  process.env.DEMO_MODE = 'true';
  resetDemoState();

  const app = createApp();
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  try {
    // 1. Login as demo owner
    const loginRes = await rawFetch(baseUrl, '/auth/demo-login', { method: 'POST', body: {} });
    assert.equal(loginRes.status, 200);
    const ownerCookie = extractAuthCredential(loginRes);
    assert.ok(ownerCookie);

    // 2. Dashboard returns all 8 metrics + 7 sections + financial distinction
    const dashRes = await rawFetch(baseUrl, '/reports/dashboard', { cookie: ownerCookie });
    assert.equal(dashRes.status, 200);
    const dash = dashRes.data.data;
    assert.equal(dash.isDemo, true);
    assert.equal(typeof dash.metrics.upcomingEventsCount, 'number');
    assert.equal(typeof dash.metrics.totalOrders, 'number');
    assert.equal(typeof dash.metrics.pendingOrders, 'number');
    assert.equal(typeof dash.metrics.completedOrders, 'number');
    assert.equal(typeof dash.metrics.lowStockCount, 'number');
    assert.equal(typeof dash.metrics.pendingTasksCount, 'number');
    assert.equal(typeof dash.metrics.recordedRevenue, 'number');
    assert.equal(typeof dash.metrics.outstandingPayments, 'number');
    assert.ok(Array.isArray(dash.recentOrders));
    assert.ok(Array.isArray(dash.upcomingEvents));
    assert.ok(Array.isArray(dash.todaysTasks));
    assert.ok(Array.isArray(dash.lowStockAlerts));
    assert.ok(Array.isArray(dash.operationalAlerts));
    assert.ok(Array.isArray(dash.revenueChart));
    assert.ok(Array.isArray(dash.orderStatusChart));

    // Completed orders must never include Cancelled
    const completedStatusEntry = dash.orderStatusChart.find((x) => x.status === 'Completed');
    assert.equal(dash.metrics.completedOrders, completedStatusEntry.count);

    // Quoted amount vs recorded revenue vs outstanding consistency
    assert.ok(dash.financials.quotedAmount >= dash.financials.recordedRevenue);
    assert.equal(dash.financials.estimatedExpensesIsEstimate, true);
    assert.equal(dash.financials.estimatedProfitIsEstimate, true);

    // 3. Invalid filter range rejected with 400
    const badRange = await rawFetch(
      baseUrl,
      '/reports/dashboard?startDate=2026-12-20&endDate=2026-12-01',
      { cookie: ownerCookie }
    );
    assert.equal(badRange.status, 400);

    // 4. All 9 report endpoints respond cleanly
    const reportPaths = [
      '/reports/daily',
      '/reports/weekly',
      '/reports/monthly',
      '/reports/event-costs',
      '/reports/ingredient-usage',
      '/reports/wastage',
      '/reports/procurement-spending',
      '/reports/task-completion',
      '/reports/payments',
    ];
    for (const p of reportPaths) {
      const r = await rawFetch(baseUrl, p, { cookie: ownerCookie });
      assert.equal(r.status, 200, `Expected 200 for ${p}`);
      assert.equal(r.data.data.isDemo, true);
    }

    // 5. CSV Exports
    const ordersCsv = await rawFetch(baseUrl, '/reports/export/orders.csv', { cookie: ownerCookie });
    assert.equal(ordersCsv.status, 200);
    assert.ok(ordersCsv.contentType.includes('text/csv'));
    assert.ok(ordersCsv.text.includes('Order Number'));
    assert.ok(ordersCsv.text.includes('DEMO'));

    const invCsv = await rawFetch(baseUrl, '/reports/export/inventory.csv', { cookie: ownerCookie });
    assert.equal(invCsv.status, 200);
    assert.ok(invCsv.contentType.includes('text/csv'));
    assert.ok(invCsv.text.includes('Ingredient Name'));

    // 6. Printable Event & PR views
    const printEvents = await rawFetch(baseUrl, '/reports/printable/events?format=html', {
      cookie: ownerCookie,
    });
    assert.equal(printEvents.status, 200);
    assert.ok(printEvents.contentType.includes('text/html'));
    assert.ok(printEvents.text.includes('Printable Event Report'));
    assert.ok(printEvents.text.includes('DEMO MODE'));

    const prsRes = await rawFetch(baseUrl, '/purchases', { cookie: ownerCookie });
    const firstPrId = prsRes.data.data[0].id;
    const printPr = await rawFetch(baseUrl, `/reports/printable/purchases/${firstPrId}?format=html`, {
      cookie: ownerCookie,
    });
    assert.equal(printPr.status, 200);
    assert.ok(printPr.text.includes(prsRes.data.data[0].requestNumber));

    // 7. Live data consistency on mutations (create order, record wastage, cancel order)
    const beforeTotal = dash.metrics.totalOrders;
    const beforeRevenue = dash.metrics.recordedRevenue;
    const createOrderRes = await rawFetch(baseUrl, '/orders', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        customerName: 'Phase 9 Test Host',
        phone: '+91 90000 12345',
        eventType: 'Corporate',
        eventDate: '2026-12-28',
        eventTime: '19:00',
        venue: 'Convention Center',
        guestCount: 150,
        mealType: 'Dinner',
        selectedMenu: [],
        quotation: 80000,
        advancePayment: 20000,
      },
    });
    assert.equal(createOrderRes.status, 201);

    const dashAfterOrder = await rawFetch(baseUrl, '/reports/dashboard', { cookie: ownerCookie });
    assert.equal(dashAfterOrder.data.data.metrics.totalOrders, beforeTotal + 1);
    assert.equal(dashAfterOrder.data.data.metrics.recordedRevenue, beforeRevenue + 20000);

    // Filter by Corporate matches newly created order cleanly
    const corpOnly = await rawFetch(baseUrl, '/reports/dashboard?eventType=Corporate', {
      cookie: ownerCookie,
    });
    assert.ok(corpOnly.data.data.recentOrders.some((o) => o.customerName === 'Phase 9 Test Host'));

    // Create a kitchen staff member and verify dashboard/report RBAC
    const createChef = await rawFetch(baseUrl, '/business/staff', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Demo Line Cook',
        email: 'linecook@caterflow.local',
        password: 'Password@123',
        role: 'kitchen_staff',
      },
    });
    assert.equal(createChef.status, 201);
    const chefLogin = await rawFetch(baseUrl, '/auth/login', {
      method: 'POST',
      body: { email: 'linecook@caterflow.local', password: 'Password@123' },
    });
    assert.equal(chefLogin.status, 200);
    const chefCookie = extractAuthCredential(chefLogin);

    const chefDash = await rawFetch(baseUrl, '/reports/dashboard', { cookie: chefCookie });
    assert.equal(chefDash.status, 200);
    assert.equal(chefDash.data.data.metrics.recordedRevenue, null);
    assert.equal(chefDash.data.data.financials, null);

    // Kitchen staff blocked from financial reports & CSV exports
    assert.equal((await rawFetch(baseUrl, '/reports/monthly', { cookie: chefCookie })).status, 403);
    assert.equal((await rawFetch(baseUrl, '/reports/payments', { cookie: chefCookie })).status, 403);
    assert.equal((await rawFetch(baseUrl, '/reports/export/orders.csv', { cookie: chefCookie })).status, 403);
    assert.equal((await rawFetch(baseUrl, '/reports/export/inventory.csv', { cookie: chefCookie })).status, 403);
    // Kitchen staff CAN view scoped task completion report
    assert.equal((await rawFetch(baseUrl, '/reports/task-completion', { cookie: chefCookie })).status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (savedDemo === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = savedDemo;
    if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedNodeEnv;
  }
});

test('Phase 9 (PostgreSQL DEMO_MODE=false): financial distinction, approved-recipe-only estimation, RBAC & tenant isolation', async () => {
  const savedDemo = process.env.DEMO_MODE;
  const savedDb = process.env.DATABASE_URL;
  const savedDirect = process.env.DIRECT_URL;
  const savedSignup = process.env.ALLOW_OWNER_SIGNUP;

  process.env.DEMO_MODE = 'false';
  process.env.ALLOW_OWNER_SIGNUP = 'true';
  const supabaseMock = createSupabaseAuthMock().install();

  const pgHarness = await startTestPostgres();
  process.env.DATABASE_URL = pgHarness.databaseUrl;
  process.env.DIRECT_URL = pgHarness.databaseUrl;
  await connectDatabase();

  const app = createApp();
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  try {
    // Register Business A & Business B
    const regA = await rawFetch(baseUrl, '/auth/register', {
      method: 'POST',
      body: {
        businessName: 'PG Alpha Catering',
        name: 'Alpha Owner',
        email: 'alpha@phase9.test',
        password: 'Password@123',
      },
    });
    assert.equal(regA.status, 201);
    const cookieA = extractAuthCredential(regA);

    const regB = await rawFetch(baseUrl, '/auth/register', {
      method: 'POST',
      body: {
        businessName: 'PG Beta Catering',
        name: 'Beta Owner',
        email: 'beta@phase9.test',
        password: 'Password@123',
      },
    });
    assert.equal(regB.status, 201);
    const cookieB = extractAuthCredential(regB);

    // Create inventory staff in Business A
    const invStaffReg = await rawFetch(baseUrl, '/business/staff', {
      method: 'POST',
      cookie: cookieA,
      body: {
        name: 'Store Keeper',
        email: 'store@phase9.test',
        password: 'Password@123',
        role: 'inventory_staff',
      },
    });
    assert.equal(invStaffReg.status, 201);
    const invLogin = await rawFetch(baseUrl, '/auth/login', {
      method: 'POST',
      body: { email: 'store@phase9.test', password: 'Password@123' },
    });
    const invCookie = extractAuthCredential(invLogin);

    // Seed ingredient, supplier, menu item, UNAPPROVED recipe first
    const ingRes = await rawFetch(baseUrl, '/inventory', {
      method: 'POST',
      cookie: cookieA,
      body: {
        name: 'Basmati Rice',
        category: 'Grains',
        currentStock: 100,
        unit: 'kg',
        minimumStock: 20,
        unitCost: 120,
      },
    });
    assert.equal(ingRes.status, 201);
    const riceId = ingRes.data.data.id;

    const supRes = await rawFetch(baseUrl, '/suppliers', {
      method: 'POST',
      cookie: cookieA,
      body: { name: 'Godavari Wholesale', category: 'Grains', phone: '9876543210' },
    });
    assert.equal(supRes.status, 201);
    const supId = supRes.data.data.id;

    const menuRes = await rawFetch(baseUrl, '/menu', {
      method: 'POST',
      cookie: cookieA,
      body: { name: 'Veg Biryani', category: 'Main Course', servingRuleRatio: 1 },
    });
    assert.equal(menuRes.status, 201);
    const menuId = menuRes.data.data.id;

    const recipeRes = await rawFetch(baseUrl, '/recipes', {
      method: 'POST',
      cookie: cookieA,
      body: {
        name: 'Veg Biryani',
        menuItemId: menuId,
        baseYield: 100,
        prepInstructions: 'Wash, soak, layer and steam dum biryani for 45 minutes.',
        ingredients: [{ ingredientId: riceId, name: 'Basmati Rice', quantity: 10, unit: 'kg', unitCostSnapshot: 120 }],
      },
    });
    assert.equal(recipeRes.status, 201);
    const recipeId = recipeRes.data.data.id;

    // Create confirmed order (Quotation = 50000, advancePayment = 15000) -> NO recorded expenses yet!
    const orderRes = await rawFetch(baseUrl, '/orders', {
      method: 'POST',
      cookie: cookieA,
      body: {
        customerName: 'Kiran Rao',
        phone: '9988776655',
        eventType: 'Wedding',
        eventDate: '2026-12-24',
        eventTime: '12:00',
        venue: 'River Bay Lawn',
        guestCount: 200,
        mealType: 'Lunch',
        selectedMenu: [{ menuItemId: menuId, name: 'Veg Biryani', servingFactor: 1 }],
        orderStatus: 'Confirmed',
        quotation: 50000,
        advancePayment: 15000,
      },
    });
    assert.equal(orderRes.status, 201);
    const orderId = orderRes.data.data.id;

    // Check Event Cost Report while recipe is UNAPPROVED & no actual expenses recorded
    const unapprovedCost = await rawFetch(baseUrl, '/reports/event-costs', { cookie: cookieA });
    assert.equal(unapprovedCost.status, 200);
    assert.equal(unapprovedCost.data.data.financials.quotedAmount, 50000);
    assert.equal(unapprovedCost.data.data.financials.recordedRevenue, 15000);
    assert.equal(unapprovedCost.data.data.financials.outstandingPayments, 35000);
    // Unapproved recipe MUST NOT produce estimated expenses
    assert.equal(unapprovedCost.data.data.financials.estimatedExpenses, null);
    // Actual profit MUST NOT substitute estimates when actual expenses == 0
    assert.equal(unapprovedCost.data.data.financials.actualProfitAvailable, false);
    assert.equal(unapprovedCost.data.data.financials.actualProfit, null);

    // Approve the recipe -> now 200 guests / 100 baseYield * 10kg * 120 INR = 2400 estimated cost!
    const approveRecipe = await rawFetch(baseUrl, `/recipes/${recipeId}/approval`, {
      method: 'PATCH',
      cookie: cookieA,
      body: { approvalStatus: 'approved' },
    });
    assert.equal(approveRecipe.status, 200);

    const approvedCost = await rawFetch(baseUrl, '/reports/event-costs', { cookie: cookieA });
    assert.equal(approvedCost.data.data.financials.estimatedExpenses, 2400);
    assert.equal(approvedCost.data.data.financials.estimatedExpensesIsEstimate, true);
    assert.equal(approvedCost.data.data.financials.estimatedProfit, 47600);
    assert.equal(approvedCost.data.data.financials.actualProfit, null);

    // Record wastage + create & approve & receive PR so actual expenses > 0
    const wasteRes = await rawFetch(baseUrl, `/inventory/${riceId}/adjust`, {
      method: 'POST',
      cookie: invCookie,
      body: { type: 'wastage', quantity: 5, unit: 'kg', reason: 'Spillage during prep' },
    });
    assert.equal(wasteRes.status, 200);

    const prRes = await rawFetch(baseUrl, '/purchases', {
      method: 'POST',
      cookie: invCookie,
      body: {
        supplierId: supId,
        neededByDate: '2026-12-22',
        status: 'Pending Approval',
        items: [{ ingredientId: riceId, quantity: 10, unit: 'kg', unitCost: 120 }],
      },
    });
    assert.equal(prRes.status, 201);
    const prId = prRes.data.data.id;

    // Now actualRecordedExpenses = 5 * 120 = 600 (wastage), so actualProfit becomes available (15000 - 600 = 14400)
    const dashAfterWaste = await rawFetch(baseUrl, '/reports/dashboard', { cookie: cookieA });
    assert.equal(dashAfterWaste.data.data.financials.actualRecordedExpenses, 600);
    assert.equal(dashAfterWaste.data.data.financials.actualProfitAvailable, true);
    assert.equal(dashAfterWaste.data.data.financials.actualProfit, 14400);

    // Cancel a second order -> Cancelled orders excluded from completedOrders & billing
    const cancelledOrderRes = await rawFetch(baseUrl, '/orders', {
      method: 'POST',
      cookie: cookieA,
      body: {
        customerName: 'Cancelled Host',
        phone: '9000090000',
        eventType: 'Birthday',
        eventDate: '2026-12-25',
        eventTime: '18:00',
        venue: 'Hall B',
        guestCount: 50,
        mealType: 'Snacks / High Tea',
        selectedMenu: [],
        quotation: 20000,
        advancePayment: 0,
      },
    });
    const cancelId = cancelledOrderRes.data.data.id;
    const cancelRes = await rawFetch(baseUrl, `/orders/${cancelId}/cancel`, {
      method: 'POST',
      cookie: cookieA,
      body: { reason: 'Postponed' },
    });
    assert.equal(cancelRes.status, 200);
    const dashAfterCancel = await rawFetch(baseUrl, '/reports/dashboard', { cookie: cookieA });
    assert.equal(dashAfterCancel.data.data.metrics.cancelledOrders, 1);
    assert.equal(dashAfterCancel.data.data.metrics.completedOrders, 0);
    assert.equal(dashAfterCancel.data.data.financials.quotedAmount, 50000);

    // Inventory staff RBAC: allowed inventory export + printable PR, denied financial reports
    assert.equal((await rawFetch(baseUrl, '/reports/export/inventory.csv', { cookie: invCookie })).status, 200);
    assert.equal((await rawFetch(baseUrl, `/reports/printable/purchases/${prId}`, { cookie: invCookie })).status, 200);
    assert.equal((await rawFetch(baseUrl, '/reports/payments', { cookie: invCookie })).status, 403);
    assert.equal((await rawFetch(baseUrl, '/reports/export/orders.csv', { cookie: invCookie })).status, 403);

    // Cross-tenant isolation: Business B cannot view Business A metrics or printable IDs
    const dashB = await rawFetch(baseUrl, '/reports/dashboard', { cookie: cookieB });
    assert.equal(dashB.status, 200);
    assert.equal(dashB.data.data.metrics.totalOrders, 0);
    assert.equal(dashB.data.data.metrics.recordedRevenue, 0);
    assert.equal((await rawFetch(baseUrl, `/reports/printable/events/${orderId}`, { cookie: cookieB })).status, 404);
    assert.equal((await rawFetch(baseUrl, `/reports/printable/purchases/${prId}`, { cookie: cookieB })).status, 404);
  } finally {
    supabaseMock.uninstall();
    await new Promise((resolve) => server.close(resolve));
    await disconnectDatabase();
    await pgHarness.stop();
    if (savedDemo === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = savedDemo;
    if (savedDb === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = savedDb;
    if (savedDirect === undefined) delete process.env.DIRECT_URL;
    else process.env.DIRECT_URL = savedDirect;
    if (savedSignup === undefined) delete process.env.ALLOW_OWNER_SIGNUP;
    else process.env.ALLOW_OWNER_SIGNUP = savedSignup;
  }
});
