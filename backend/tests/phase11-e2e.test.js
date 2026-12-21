import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase, prisma } from '../src/config/db.js';
import { DEMO_CREDENTIALS } from '../src/demo/demoData.js';
import { resetDemoState } from '../src/demo/demoRepository.js';
import { createRateLimiter } from '../src/middleware/rateLimit.js';
import { resetGroqClientFactory, setGroqClientFactory } from '../src/services/groqService.js';
import { snapshotApprovedRecipesOnSelectedMenu } from '../src/utils/recipeSnapshot.js';
import { convertQuantity } from '../src/utils/units.js';
import { startTestPostgres } from './pgTestHarness.js';
import {
  buildAuthHeader,
  createSupabaseAuthMock,
  extractAuthCredential,
} from './supabaseTestMock.js';

async function apiFetch(baseUrl, route, { method = 'GET', cookie = '', body = undefined, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...buildAuthHeader(cookie),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const setCookie = res.headers.get('set-cookie') || '';
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, headers: res.headers, data, setCookie };
}

test('Phase 11 Unit: compatible unit conversions, incompatible rejection, and recipe snapshot helper', () => {
  assert.equal(convertQuantity(500, 'g', 'kg'), 0.5);
  assert.equal(convertQuantity(2.5, 'L', 'ml'), 2500);
  assert.equal(convertQuantity(12, 'pcs', 'pieces'), 12);
  assert.throws(() => convertQuantity(1, 'kg', 'L'), /Incompatible units/i);

  const snapshotted = snapshotApprovedRecipesOnSelectedMenu(
    [{ menuItemId: 'm1', name: 'Veg Biryani', servingFactor: 1 }],
    [{ id: 'm1', name: 'Veg Biryani', recipeId: 'r1' }],
    [
      {
        id: 'r1',
        name: 'Veg Biryani',
        baseYield: 100,
        approvalStatus: 'approved',
        ingredients: [{ ingredientId: 'i1', name: 'Rice', quantity: 10, unit: 'kg', unitCostSnapshot: 100 }],
      },
    ]
  );
  assert.equal(snapshotted[0].recipeSnapshot.baseYield, 100);
  assert.equal(snapshotted[0].recipeSnapshot.ingredients[0].quantity, 10);

  const unapproved = snapshotApprovedRecipesOnSelectedMenu(
    [{ menuItemId: 'm2', name: 'Draft Curry', servingFactor: 1 }],
    [{ id: 'm2', name: 'Draft Curry', recipeId: 'r2' }],
    [{ id: 'r2', name: 'Draft Curry', baseYield: 50, approvalStatus: 'pending_approval', ingredients: [] }]
  );
  assert.equal(unapproved[0].recipeSnapshot, undefined);
});

test('Phase 11 Security: rate limiting, CORS, security headers, production demo block, and database-unavailable resilience', async () => {
  const savedNodeEnv = process.env.NODE_ENV;
  const savedDemo = process.env.DEMO_MODE;
  const savedFrontendUrl = process.env.FRONTEND_URL;

  process.env.FRONTEND_URL = 'http://localhost:5173';

  // 1. Test rate limiting, CORS & security headers
  const strictLimiter = createRateLimiter({ windowMs: 60000, max: 4, keyPrefix: 'test-burst' });
  const app = createApp({ apiLimiter: strictLimiter, authLimiter: null });
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  try {
    // Disallowed origin does not receive ACAO
    const badCors = await apiFetch(baseUrl, '/health', {
      headers: { Origin: 'https://evil-attacker.example' },
    });
    assert.equal(badCors.status, 200);
    assert.equal(badCors.headers.get('access-control-allow-origin'), null);
    assert.equal(badCors.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(badCors.headers.get('x-frame-options'), 'DENY');
    assert.equal(badCors.headers.get('x-powered-by'), null);

    // Allowed origin receives ACAO
    const goodCors = await apiFetch(baseUrl, '/health', {
      headers: { Origin: 'http://localhost:5173' },
    });
    assert.equal(goodCors.headers.get('access-control-allow-origin'), 'http://localhost:5173');

    // 3rd & 4th requests pass; 5th triggers 429 RATE_LIMIT_EXCEEDED
    assert.equal((await apiFetch(baseUrl, '/health')).status, 200);
    assert.equal((await apiFetch(baseUrl, '/health')).status, 200);
    const req5 = await apiFetch(baseUrl, '/health');
    assert.equal(req5.status, 429);
    assert.equal(req5.data.code, 'RATE_LIMIT_EXCEEDED');
    assert.ok(Number(req5.headers.get('retry-after')) >= 1);

    // 2. Production blocks demo mode even if DEMO_MODE=true is set
    strictLimiter.reset();
    process.env.NODE_ENV = 'production';
    process.env.DEMO_MODE = 'true';

    const cfgProd = await apiFetch(baseUrl, '/auth/demo-config');
    assert.equal(cfgProd.status, 200);
    assert.equal(cfgProd.data.data.enabled, false);

    const demoEndpointProd = await apiFetch(baseUrl, '/auth/demo-login', { method: 'POST', body: {} });
    assert.equal(demoEndpointProd.status, 403);
    assert.equal(demoEndpointProd.data.code, 'DEMO_MODE_DISABLED');

    const loginDemoEmailProd = await apiFetch(baseUrl, '/auth/login', {
      method: 'POST',
      body: { email: DEMO_CREDENTIALS.email, password: DEMO_CREDENTIALS.password },
    });
    assert.equal(loginDemoEmailProd.status, 403);
    assert.equal(loginDemoEmailProd.data.code, 'DEMO_MODE_DISABLED');

    // 3. Real mode with disconnected DB returns 503 cleanly on DB routes
    strictLimiter.reset();
    process.env.DEMO_MODE = 'false';
    await disconnectDatabase();
    const dbDown = await apiFetch(baseUrl, '/orders');
    assert.equal(dbDown.status, 503);
    assert.equal(dbDown.data.code, 'DATABASE_UNAVAILABLE');

    // 4. DEMO_MODE=true works with disconnected DB + full logout
    strictLimiter.reset();
    process.env.NODE_ENV = 'development';
    process.env.DEMO_MODE = 'true';
    resetDemoState();
    const demoOk = await apiFetch(baseUrl, '/auth/demo-login', { method: 'POST', body: {} });
    assert.equal(demoOk.status, 200);
    const cookie = extractAuthCredential(demoOk);
    assert.equal((await apiFetch(baseUrl, '/reports/dashboard', { cookie })).status, 200);
    const logoutRes = await apiFetch(baseUrl, '/auth/logout', { method: 'POST', cookie, body: {} });
    assert.equal(logoutRes.status, 200);
    assert.ok(logoutRes.setCookie.includes('caterflow_token=;'));
    assert.equal((await apiFetch(baseUrl, '/auth/me')).status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedNodeEnv;
    if (savedDemo === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = savedDemo;
    if (savedFrontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = savedFrontendUrl;
  }
});

test('Phase 11 End-to-End 20-step catering workflow, concurrent stock CAS safety, historical recipe preservation & failure handling (PostgreSQL)', async () => {
  const savedDemo = process.env.DEMO_MODE;
  const savedDb = process.env.DATABASE_URL;
  const savedDirect = process.env.DIRECT_URL;
  const savedGroqKey = process.env.GROQ_API_KEY;
  const savedSignup = process.env.ALLOW_OWNER_SIGNUP;

  process.env.DEMO_MODE = 'false';
  process.env.ALLOW_OWNER_SIGNUP = 'true';
  process.env.GROQ_API_KEY = 'gsk_phase11_e2e_key';
  const supabaseMock = createSupabaseAuthMock().install();

  const pgHarness = await startTestPostgres();
  process.env.DATABASE_URL = pgHarness.databaseUrl;
  process.env.DIRECT_URL = pgHarness.databaseUrl;
  await connectDatabase();

  const app = createApp();
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  try {
    // 1. Owner registers & logs in via Supabase Auth (no local passwordHash stored)
    const regOwner = await apiFetch(baseUrl, '/auth/register', {
      method: 'POST',
      body: {
        businessName: 'Heritage Banquet & Catering',
        name: 'Vikram Owner',
        email: 'vikram@p11.test',
        password: 'StrongPassword@123',
      },
    });
    assert.equal(regOwner.status, 201);
    assert.equal(regOwner.data.data.user.passwordHash, undefined);
    const ownerCookie = extractAuthCredential(regOwner);

    const dbUser = await prisma.user.findUnique({ where: { id: regOwner.data.data.user.id } });
    assert.equal(dbUser.passwordHash, null);
    assert.ok(dbUser.supabaseUserId);

    // 2. Owner configures business information
    const bizRes = await apiFetch(baseUrl, '/business', {
      method: 'PUT',
      cookie: ownerCookie,
      body: { branchCity: 'Vijayawada, AP', dailyCapacityGuests: 3000 },
    });
    assert.equal(bizRes.status, 200);
    assert.equal(bizRes.data.data.dailyCapacityGuests, 3000);

    // 3. Owner creates Manager, Inventory Staff, and Kitchen Staff
    const staffDefs = [
      { name: 'Meera Manager', email: 'meera@p11.test', role: 'manager' },
      { name: 'Raju Stores', email: 'raju@p11.test', role: 'inventory_staff' },
      { name: 'Chef Anand', email: 'anand@p11.test', role: 'kitchen_staff' },
    ];
    const staffIds = {};
    const cookies = { owner: ownerCookie };
    for (const s of staffDefs) {
      const created = await apiFetch(baseUrl, '/business/staff', {
        method: 'POST',
        cookie: ownerCookie,
        body: { ...s, password: 'Password@123' },
      });
      assert.equal(created.status, 201);
      staffIds[s.role] = created.data.data.id;
      const login = await apiFetch(baseUrl, '/auth/login', {
        method: 'POST',
        body: { email: s.email, password: 'Password@123' },
      });
      cookies[s.role] = extractAuthCredential(login);
    }

    // 4-5. Owner creates menu item & approved recipe (10 kg Rice per 100 guests)
    const supRes = await apiFetch(baseUrl, '/suppliers', {
      method: 'POST',
      cookie: cookies.inventory_staff,
      body: { name: 'Krishna Agro', category: 'Grains', phone: '9848011223' },
    });
    const supplierId = supRes.data.data.id;

    // 6. Inventory staff adds ingredient (10 kg initial stock) & tests concurrent CAS adjustments
    const ingRes = await apiFetch(baseUrl, '/inventory', {
      method: 'POST',
      cookie: cookies.inventory_staff,
      body: {
        name: 'Royal Basmati Rice',
        category: 'Grains',
        currentStock: 10,
        unit: 'kg',
        minimumStock: 20,
        unitCost: 100,
        preferredSupplierId: supplierId,
      },
    });
    assert.equal(ingRes.status, 201);
    const riceId = ingRes.data.data.id;

    // Concurrent stock changes (5 parallel +2 kg additions -> exact +10 kg without lost updates)
    const concurrentResults = await Promise.all(
      Array.from({ length: 5 }).map((_, i) =>
        apiFetch(baseUrl, `/inventory/${riceId}/adjust`, {
          method: 'POST',
          cookie: cookies.inventory_staff,
          body: { type: 'addition', quantity: 2, unit: 'kg', reason: `Concurrent batch ${i}` },
        })
      )
    );
    assert.ok(concurrentResults.every((r) => r.status === 200));
    const afterConcurrent = await prisma.ingredient.findUnique({ where: { id: riceId } });
    assert.equal(afterConcurrent.currentStock, 20); // 10 + (5 * 2) = 20

    // Deduct 10 kg back to 10 kg so we test shortage accurately
    await apiFetch(baseUrl, `/inventory/${riceId}/adjust`, {
      method: 'POST',
      cookie: cookies.inventory_staff,
      body: { type: 'deduction', quantity: 10, unit: 'kg', reason: 'Reset baseline to 10 kg' },
    });

    const menuRes = await apiFetch(baseUrl, '/menu', {
      method: 'POST',
      cookie: ownerCookie,
      body: { name: 'Shahi Biryani', category: 'Main Course', pricePerServing: 400, servingRuleRatio: 1 },
    });
    const menuId = menuRes.data.data.id;

    const recipeRes = await apiFetch(baseUrl, '/recipes', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Shahi Biryani',
        menuItemId: menuId,
        baseYield: 100,
        prepInstructions: 'Cook layered basmati biryani.',
        ingredients: [{ ingredientId: riceId, name: 'Royal Basmati Rice', quantity: 10, unit: 'kg', unitCostSnapshot: 100 }],
      },
    });
    const recipeId = recipeRes.data.data.id;
    await apiFetch(baseUrl, `/recipes/${recipeId}/approval`, {
      method: 'PATCH',
      cookie: ownerCookie,
      body: { approvalStatus: 'approved' },
    });

    // 7-10. Manager creates order (300 guests -> needs 30 kg, only 10 kg in stock -> 20 kg shortage)
    const orderRes = await apiFetch(baseUrl, '/orders', {
      method: 'POST',
      cookie: cookies.manager,
      body: {
        customerName: 'Grand Wedding Host',
        phone: '9988001122',
        eventType: 'Wedding',
        eventDate: '2026-12-31',
        eventTime: '12:00',
        venue: 'Grand Pavilion',
        guestCount: 300,
        mealType: 'Lunch',
        selectedMenu: [{ menuItemId: menuId, name: 'Shahi Biryani', servingFactor: 1 }],
        orderStatus: 'Quotation',
        quotation: 120000,
        advancePayment: 30000,
      },
    });
    assert.equal(orderRes.status, 201);
    const orderId = orderRes.data.data.id;

    const calcBeforeConfirm = await apiFetch(baseUrl, `/orders/${orderId}/calculate-ingredients`, {
      method: 'POST',
      cookie: cookies.manager,
      body: {},
    });
    assert.equal(calcBeforeConfirm.data.data.ingredients[0].requiredQuantity, 30);

    const checkRes = await apiFetch(baseUrl, `/inventory/check-order/${orderId}`, {
      method: 'POST',
      cookie: cookies.manager,
      body: {},
    });
    assert.equal(checkRes.data.data.insufficientItems[0].shortfall, 20);

    // 11. Groq agent prepares Draft Purchase Request for 20 kg shortage
    let groqTurn = 0;
    setGroqClientFactory(() => ({
      chat: {
        completions: {
          async create({ model }) {
            groqTurn += 1;
            if (groqTurn === 1) {
              return {
                model,
                choices: [{
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [{
                      id: 'e2e_pr',
                      type: 'function',
                      function: {
                        name: 'create_purchase_request',
                        arguments: JSON.stringify({
                          neededByDate: '2026-12-30',
                          relatedOrderId: orderId,
                          items: [{ ingredientId: riceId, quantity: 20, unit: 'kg' }],
                          confirmed: true,
                        }),
                      },
                    }],
                  },
                }],
              };
            }
            if (groqTurn === 2) {
              return {
                model,
                choices: [{
                  message: { role: 'assistant', content: 'Draft PR queued for Owner approval.' },
                }],
              };
            }
            if (groqTurn === 3) {
              return {
                model,
                choices: [{
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [{ id: 'e2e_sum', type: 'function', function: { name: 'generate_daily_report', arguments: '{}' } }],
                  },
                }],
              };
            }
            return {
              model,
              choices: [{ message: { role: 'assistant', content: 'Operational summary generated from live database.' } }],
            };
          },
        },
      },
    }));

    const agentPrChat = await apiFetch(baseUrl, '/agent/chat', {
      method: 'POST',
      cookie: cookies.manager,
      body: { message: 'Prepare purchase request for order shortage.' },
    });
    assert.equal(agentPrChat.status, 200);
    const prApprovalId = agentPrChat.data.data.tools[0].result.approvalRequestId;
    const prId = agentPrChat.data.data.tools[0].result.purchaseRequestId;

    // 12. Owner approves PR via Approval Card (and retry fails cleanly with 400 INVALID_STATE)
    const approvePr = await apiFetch(baseUrl, `/agent/approvals/${prApprovalId}/decision`, {
      method: 'POST',
      cookie: ownerCookie,
      body: { decision: 'approved' },
    });
    assert.equal(approvePr.status, 200);

    const retryApproval = await apiFetch(baseUrl, `/agent/approvals/${prApprovalId}/decision`, {
      method: 'POST',
      cookie: ownerCookie,
      body: { decision: 'rejected' },
    });
    assert.equal(retryApproval.status, 400);

    // 13. Mark PR Ordered, Inventory staff records partial receipt (10 kg) then remaining (10 kg)
    await apiFetch(baseUrl, `/purchases/${prId}/order`, { method: 'PATCH', cookie: cookies.inventory_staff, body: {} });
    const rec1 = await apiFetch(baseUrl, `/purchases/${prId}/receive`, {
      method: 'POST',
      cookie: cookies.inventory_staff,
      body: { items: [{ ingredientId: riceId, receivedQuantity: 10 }], idempotencyKey: 'grn-1' },
    });
    assert.equal(rec1.data.data.approvalStatus, 'Partially Received');
    const rec2 = await apiFetch(baseUrl, `/purchases/${prId}/receive`, {
      method: 'POST',
      cookie: cookies.inventory_staff,
      body: { items: [{ ingredientId: riceId, receivedQuantity: 10 }], idempotencyKey: 'grn-2' },
    });
    assert.equal(rec2.data.data.approvalStatus, 'Received');
    assert.equal((await prisma.ingredient.findUnique({ where: { id: riceId } })).currentStock, 30);

    // Confirm Order -> locks historical recipe snapshot on Order.selectedMenu & reserves 30 kg!
    const confirmOrder = await apiFetch(baseUrl, `/orders/${orderId}/status`, {
      method: 'PATCH',
      cookie: cookies.manager,
      body: { orderStatus: 'Confirmed' },
    });
    assert.equal(confirmOrder.status, 200);

    // Recipe changes AFTER Confirmed order creation (10 kg -> 25 kg per 100)
    const editRecipeRes = await apiFetch(baseUrl, `/recipes/${recipeId}`, {
      method: 'PUT',
      cookie: ownerCookie,
      body: {
        ingredients: [{ ingredientId: riceId, name: 'Royal Basmati Rice', quantity: 25, unit: 'kg', unitCostSnapshot: 100 }],
      },
    });
    assert.equal(editRecipeRes.status, 200);

    // Historical confirmed order MUST still calculate 30 kg from snapshot, NOT 75 kg!
    const historicalCalc = await apiFetch(baseUrl, `/orders/${orderId}/calculate-ingredients`, {
      method: 'POST',
      cookie: cookies.manager,
      body: {},
    });
    assert.equal(historicalCalc.data.data.ingredients[0].requiredQuantity, 30);

    // 14-15. Manager creates task, Chef updates status -> Completed
    const taskRes = await apiFetch(baseUrl, '/tasks', {
      method: 'POST',
      cookie: cookies.manager,
      body: {
        title: 'Prepare Biryani Masala',
        dueDate: '2026-12-31T08:00:00.000Z',
        assignedTo: staffIds.kitchen_staff,
        orderId,
        priority: 'high',
      },
    });
    const taskId = taskRes.data.data.id;
    await apiFetch(baseUrl, `/tasks/${taskId}/status`, {
      method: 'PATCH',
      cookie: cookies.kitchen_staff,
      body: { status: 'In Progress' },
    });
    const doneTask = await apiFetch(baseUrl, `/tasks/${taskId}/status`, {
      method: 'PATCH',
      cookie: cookies.kitchen_staff,
      body: { status: 'Completed' },
    });
    assert.equal(doneTask.data.data.status, 'Completed');

    // 16. Event appears in calendar
    const calRes = await apiFetch(baseUrl, '/events', { cookie: cookies.manager });
    assert.equal(calRes.status, 200);
    assert.ok(calRes.data.data.events.some((e) => e.orderId === orderId));

    // 17-18. Complete order -> Preparing deducts 30 kg -> Ready -> Completed + full payment recorded
    await apiFetch(baseUrl, `/orders/${orderId}/status`, { method: 'PATCH', cookie: cookies.manager, body: { orderStatus: 'Preparing' } });
    assert.equal((await prisma.ingredient.findUnique({ where: { id: riceId } })).currentStock, 0);
    await apiFetch(baseUrl, `/orders/${orderId}/status`, { method: 'PATCH', cookie: cookies.manager, body: { orderStatus: 'Ready' } });
    await apiFetch(baseUrl, `/orders/${orderId}/status`, { method: 'PATCH', cookie: cookies.manager, body: { orderStatus: 'Completed' } });
    await apiFetch(baseUrl, `/orders/${orderId}/payment`, {
      method: 'PATCH',
      cookie: cookies.manager,
      body: { advancePayment: 120000, paymentStatus: 'paid' },
    });

    // 19. Dashboard, reports & CSV export reflect exact completed state & recorded revenue/expenses
    const dashRes = await apiFetch(baseUrl, '/reports/dashboard', { cookie: ownerCookie });
    assert.equal(dashRes.data.data.metrics.completedOrders, 1);
    assert.equal(dashRes.data.data.metrics.recordedRevenue, 120000);
    assert.equal(dashRes.data.data.metrics.outstandingPayments, 0);
    assert.equal(dashRes.data.data.financials.actualRecordedExpenses, 2000); // 20 kg * 100 INR received PR
    assert.equal(dashRes.data.data.financials.actualProfit, 118000);
    assert.equal(dashRes.data.data.financials.estimatedExpenses, 3000); // preserved 30kg * 100 INR historical snapshot!

    // 20. Conversation user-isolation verified (Owner cannot hijack Manager's conversationId) + Groq operational summary
    const crossUserConv = await apiFetch(baseUrl, '/agent/chat', {
      method: 'POST',
      cookie: ownerCookie,
      body: { conversationId: agentPrChat.data.data.conversationId, message: 'Check' },
    });
    assert.equal(crossUserConv.status, 404);

    const summaryChat = await apiFetch(baseUrl, '/agent/chat', {
      method: 'POST',
      cookie: ownerCookie,
      body: { message: 'Generate operational summary.' },
    });
    assert.equal(summaryChat.status, 200);
    assert.equal(summaryChat.data.data.executionSummary.succeeded, 1);
  } finally {
    supabaseMock.uninstall();
    resetGroqClientFactory();
    await new Promise((resolve) => server.close(resolve));
    await disconnectDatabase();
    await pgHarness.stop();
    if (savedDemo === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = savedDemo;
    if (savedDb === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = savedDb;
    if (savedDirect === undefined) delete process.env.DIRECT_URL;
    else process.env.DIRECT_URL = savedDirect;
    if (savedGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = savedGroqKey;
    if (savedSignup === undefined) delete process.env.ALLOW_OWNER_SIGNUP;
    else process.env.ALLOW_OWNER_SIGNUP = savedSignup;
  }
});
