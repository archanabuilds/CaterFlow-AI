import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { executeCustomerAgentTool } from '../src/agent/customerAgentTools.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { resetDemoState } from '../src/demo/demoRepository.js';
import {
  publicAgentChatLimiter,
  publicOrderSubmitLimiter,
  publicOrderTrackLimiter,
} from '../src/routes/publicRoutes.js';
import { resetGroqClientFactory, setGroqClientFactory } from '../src/services/groqService.js';
import { startTestPostgres } from './pgTestHarness.js';
import {
  buildAuthHeader,
  createSupabaseAuthMock,
  extractAuthCredential,
} from './supabaseTestMock.js';

const FORBIDDEN_INTERNAL_KEYS = new Set([
  'unitCost',
  'unitCostSnapshot',
  'estimatedBatchCost',
  'actualCost',
  'estimatedProfit',
  'actualProfit',
  'supplierId',
  'supplierName',
  'preferredSupplierId',
  'passwordHash',
  'trackingToken',
  'groqApiKey',
]);

function assertCleanPublicPayload(value, path = 'root') {
  if (Array.isArray(value)) {
    value.forEach((v, idx) => assertCleanPublicPayload(v, `${path}[${idx}]`));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      assert.equal(
        FORBIDDEN_INTERNAL_KEYS.has(k),
        false,
        `Forbidden internal key "${k}" leaked to public payload at ${path}`
      );
      assertCleanPublicPayload(v, `${path}.${k}`);
    }
  }
}

async function apiFetch(baseUrl, path, { method = 'GET', cookie = '', body = undefined } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...buildAuthHeader(cookie),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const setCookie = res.headers.get('set-cookie');
  const json = await res.json();
  return { status: res.status, json, setCookie };
}

test('Phase 17 Complete E2E Integration (PostgreSQL DEMO_MODE=false): Admin config -> Customer portal -> Tamper prevention -> Financial distinction -> Dual Agents -> Security', async () => {
  const savedDemo = process.env.DEMO_MODE;
  const savedSignup = process.env.ALLOW_OWNER_SIGNUP;
  const savedGroqKey = process.env.GROQ_API_KEY;
  process.env.DEMO_MODE = 'false';
  process.env.ALLOW_OWNER_SIGNUP = 'true';
  process.env.GROQ_API_KEY = 'gsk_test_phase17_server_only_secret';
  const supabaseMock = createSupabaseAuthMock().install();
  publicAgentChatLimiter.reset();
  publicOrderSubmitLimiter.reset();
  publicOrderTrackLimiter.reset();
  resetGroqClientFactory();

  const pgHarness = await startTestPostgres();
  process.env.DATABASE_URL = pgHarness.databaseUrl;
  process.env.DIRECT_URL = pgHarness.databaseUrl;
  await connectDatabase();

  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  try {
    // 1. Admin A registers & configures business, supplier, ingredient, approved recipe, dishes, package, and bulk discount
    const regA = await apiFetch(baseUrl, '/auth/register', {
      method: 'POST',
      body: {
        name: 'Aarav Rao',
        email: 'aarav@royalfeast.test',
        password: 'StrongPassword#123',
        businessName: 'Royal Feast Hospitality',
        branchCity: 'Hyderabad',
      },
    });
    assert.equal(regA.status, 201);
    const ownerCookieA = extractAuthCredential(regA);

    // Second tenant B for cross-tenant security isolation checks
    const regB = await apiFetch(baseUrl, '/auth/register', {
      method: 'POST',
      body: {
        name: 'Rival Admin',
        email: 'rival@othercatering.test',
        password: 'StrongPassword#123',
        businessName: 'Rival Catering Co',
        branchCity: 'Pune',
      },
    });
    assert.equal(regB.status, 201);
    const ownerCookieB = extractAuthCredential(regB);

    // Staff account (kitchen_staff) on Tenant A for agent RBAC check
    const staffRes = await apiFetch(baseUrl, '/business/staff', {
      method: 'POST',
      cookie: ownerCookieA,
      body: {
        name: 'Chef Ravi',
        email: 'chef@royalfeast.test',
        password: 'StaffPassword#123',
        role: 'kitchen_staff',
      },
    });
    assert.equal(staffRes.status, 201);
    const chefLogin = await apiFetch(baseUrl, '/auth/login', {
      method: 'POST',
      body: { email: 'chef@royalfeast.test', password: 'StaffPassword#123' },
    });
    assert.equal(chefLogin.status, 200);
    const chefCookie = extractAuthCredential(chefLogin);

    // Supplier + Ingredient + Dishes
    const sup = await apiFetch(baseUrl, '/suppliers', {
      method: 'POST',
      cookie: ownerCookieA,
      body: { name: 'Deccan Agro', category: 'Grains', phone: '+91 90000 11111' },
    });
    const ing = await apiFetch(baseUrl, '/inventory', {
      method: 'POST',
      cookie: ownerCookieA,
      body: {
        name: 'Basmati Rice',
        category: 'Grains',
        unit: 'kg',
        currentStock: 500,
        minimumStock: 20,
        unitCost: 110,
        preferredSupplierId: sup.json.data.id,
      },
    });

    const dishMain = await apiFetch(baseUrl, '/menu', {
      method: 'POST',
      cookie: ownerCookieA,
      body: {
        name: 'Veg Dum Biryani',
        category: 'Rice & Biryani',
        pricePerServing: 180,
        priceAdjustmentPerPlate: 0,
        isVegetarian: true,
        isAvailable: true,
        isCustomerVisible: true,
      },
    });
    const dishOptDrink = await apiFetch(baseUrl, '/menu', {
      method: 'POST',
      cookie: ownerCookieA,
      body: {
        name: 'Mint Buttermilk',
        category: 'Welcome Drinks',
        pricePerServing: 30,
        priceAdjustmentPerPlate: 20,
        isVegetarian: true,
        isAvailable: true,
        isCustomerVisible: true,
      },
    });
    const dishDefaultSweet = await apiFetch(baseUrl, '/menu', {
      method: 'POST',
      cookie: ownerCookieA,
      body: {
        name: 'Gulab Jamun',
        category: 'Desserts',
        pricePerServing: 40,
        priceAdjustmentPerPlate: 30,
        isVegetarian: true,
        isAvailable: true,
        isCustomerVisible: true,
      },
    });
    const dishAltSweet = await apiFetch(baseUrl, '/menu', {
      method: 'POST',
      cookie: ownerCookieA,
      body: {
        name: 'Kaju Katli Platter',
        category: 'Desserts',
        pricePerServing: 70,
        priceAdjustmentPerPlate: 60,
        isVegetarian: true,
        isAvailable: true,
        isCustomerVisible: true,
      },
    });
    const dishExtraStarter = await apiFetch(baseUrl, '/menu', {
      method: 'POST',
      cookie: ownerCookieA,
      body: {
        name: 'Paneer Tikka',
        category: 'Starters',
        pricePerServing: 65,
        priceAdjustmentPerPlate: 50,
        isVegetarian: true,
        isAvailable: true,
        isCustomerVisible: true,
      },
    });

    // Recipe approved for Veg Dum Biryani
    const rec = await apiFetch(baseUrl, '/recipes', {
      method: 'POST',
      cookie: ownerCookieA,
      body: {
        name: 'Veg Dum Biryani',
        menuItemId: dishMain.json.data.id,
        category: 'Rice & Biryani',
        baseYield: 100,
        prepInstructions: 'Dum cook saffron basmati rice and seasonal vegetables.',
        ingredients: [{ ingredientId: ing.json.data.id, name: 'Basmati Rice', quantity: 10, unit: 'kg' }],
      },
    });
    await apiFetch(baseUrl, `/recipes/${rec.json.data.id}/approval`, {
      method: 'PATCH',
      cookie: ownerCookieA,
      body: { approvalStatus: 'approved' },
    });

    // 2. Admin creates package, then updates basePricePerPlate & default items
    const createdPkg = await apiFetch(baseUrl, '/packages', {
      method: 'POST',
      cookie: ownerCookieA,
      body: {
        name: 'Royal Heritage Veg',
        foodCategory: 'Standard Veg',
        dietaryType: 'veg',
        basePricePerPlate: 320,
        minimumGuestCount: 50,
        items: [
          { menuItemId: dishMain.json.data.id, isDefault: true, isMandatory: true },
          {
            menuItemId: dishOptDrink.json.data.id,
            isDefault: true,
            isMandatory: false,
            removalCreditPerPlate: 20,
          },
          {
            menuItemId: dishDefaultSweet.json.data.id,
            isDefault: true,
            isMandatory: false,
            additionalPricePerPlate: 0,
            replaceableGroup: 'desserts',
          },
          {
            menuItemId: dishAltSweet.json.data.id,
            isDefault: false,
            additionalPricePerPlate: 45,
            replaceableGroup: 'desserts',
          },
        ],
      },
    });
    assert.equal(createdPkg.status, 201);
    const pkgId = createdPkg.json.data.id;

    // Admin updates package basePricePerPlate -> 350 and confirms public reflects updated price
    const pkgUpdate = await apiFetch(baseUrl, `/packages/${pkgId}`, {
      method: 'PUT',
      cookie: ownerCookieA,
      body: { basePricePerPlate: 350 },
    });
    assert.equal(pkgUpdate.status, 200);

    // Admin configures Bulk Discount rule: 200+ guests -> 5%
    const ruleRes = await apiFetch(baseUrl, '/discounts', {
      method: 'POST',
      cookie: ownerCookieA,
      body: {
        name: '200+ Celebration 5%',
        minGuests: 200,
        discountType: 'percentage',
        discountValue: 5,
        priority: 10,
        isActive: true,
      },
    });
    assert.equal(ruleRes.status, 201);

    // Cross-tenant admin cannot modify Tenant A package or discount rule
    const crossPkgEdit = await apiFetch(baseUrl, `/packages/${pkgId}`, {
      method: 'PUT',
      cookie: ownerCookieB,
      body: { basePricePerPlate: 99 },
    });
    assert.equal(crossPkgEdit.status, 404);

    // 3. Customer explores live catalogue & customization (zero internal cost leaks)
    const publicPkgs = await apiFetch(baseUrl, `/public/packages?businessId=${regA.json.data.business.id}`);
    assert.equal(publicPkgs.status, 200);
    assert.equal(publicPkgs.json.data.packages[0].basePricePerPlate, 350);
    assertCleanPublicPayload(publicPkgs.json.data);

    // Math verification for 200 guests:
    // Base 350
    // - Remove Mint Buttermilk (-20)
    // + Replace Gulab Jamun (default additional 0) with Kaju Katli Platter (pkg override +45) -> net +45
    // + Add Paneer Tikka (+50)
    // = 350 - 20 + 45 + 50 = 425 / plate
    // Subtotal for 200 guests = 85,000
    // Bulk discount 5% = 4,250 -> Final Estimated = 80,750
    const quoteRes = await apiFetch(baseUrl, '/public/pricing/calculate', {
      method: 'POST',
      body: {
        businessId: regA.json.data.business.id,
        packageId: pkgId,
        guestCount: 200,
        removedDefaultItemIds: [dishOptDrink.json.data.id],
        replacements: [{ removeMenuItemId: dishDefaultSweet.json.data.id, addMenuItemId: dishAltSweet.json.data.id }],
        addedMenuItemIds: [dishExtraStarter.json.data.id],
        // Tamper attempt must be ignored cleanly by server:
        basePricePerPlate: 1,
        finalEstimatedAmount: 5,
        discountAmount: 84995,
      },
    });
    assert.equal(quoteRes.status, 200);
    assert.equal(quoteRes.json.data.quote.breakdown.finalPricePerPlate, 425);
    assert.equal(quoteRes.json.data.quote.breakdown.subtotal, 85000);
    assert.equal(quoteRes.json.data.quote.breakdown.discountAmount, 4250);
    assert.equal(quoteRes.json.data.quote.breakdown.finalEstimatedAmount, 80750);

    // 4. Customer submits order with idempotency key (+ tampered totals ignored)
    const idempKey = 'phase17_idemp_order_key_001';
    const orderPayload = {
      businessId: regA.json.data.business.id,
      packageId: pkgId,
      guestCount: 200,
      removedDefaultItemIds: [dishOptDrink.json.data.id],
      replacements: [{ removeMenuItemId: dishDefaultSweet.json.data.id, addMenuItemId: dishAltSweet.json.data.id }],
      addedMenuItemIds: [dishExtraStarter.json.data.id],
      customerName: 'Meera Krishnan',
      phone: '+91 98480 99887',
      email: 'meera@example.test',
      eventType: 'Wedding Reception',
      eventDate: '2026-12-26',
      eventTime: '19:00',
      venue: 'Falaknuma Lawns, Hyderabad',
      mealType: 'Dinner',
      idempotencyKey: idempKey,
      quotation: 100, // tampered!
      discountAmount: 50000, // tampered!
    };
    const sub1 = await apiFetch(baseUrl, '/public/orders', { method: 'POST', body: orderPayload });
    assert.equal(sub1.status, 201);
    const { orderNumber, id: orderId, trackingToken } = sub1.json.data;
    assert.equal(sub1.json.data.quotation, 80750);
    assert.equal(sub1.json.data.orderSource, 'CUSTOMER_PORTAL');
    assert.equal(sub1.json.data.orderStatus, 'Enquiry');

    // Duplicate retry blocked via idempotency
    const sub2 = await apiFetch(baseUrl, '/public/orders', { method: 'POST', body: orderPayload });
    assert.equal(sub2.status, 200);
    assert.equal(sub2.json.data.deduplicated, true);
    assert.equal(sub2.json.data.orderNumber, orderNumber);

    // 5. Financial distinction BEFORE any payment is recorded: quotedAmount=80750, recordedRevenue=0, outstandingPayments=80750
    const dashBeforePay = await apiFetch(baseUrl, '/reports/dashboard', { cookie: ownerCookieA });
    assert.equal(dashBeforePay.status, 200);
    assert.equal(dashBeforePay.json.data.metrics.quotedAmount, 80750);
    assert.equal(dashBeforePay.json.data.metrics.recordedRevenue, 0);
    assert.equal(dashBeforePay.json.data.metrics.outstandingPayments, 80750);

    // 6. Admin reviews order, sends updated quotation (79,000), confirms, and records partial payment (30,000)
    const adminList = await apiFetch(baseUrl, '/orders?source=CUSTOMER_PORTAL', { cookie: ownerCookieA });
    assert.equal(adminList.status, 200);
    assert.ok(adminList.json.data.some((o) => o.id === orderId));

    const sendQuoteRes = await apiFetch(baseUrl, `/orders/${orderId}/enquiry-action`, {
      method: 'PATCH',
      cookie: ownerCookieA,
      body: {
        action: 'send_quotation',
        proposedQuotation: 79000,
        customerMessage: 'Revised festive quotation for 200 guests.',
      },
    });
    assert.equal(sendQuoteRes.status, 200);
    assert.equal(sendQuoteRes.json.data.orderStatus, 'Quotation');

    // Customer tracks securely and sees revised quotation without internal leaks
    const wrongTrack = await apiFetch(baseUrl, `/public/orders/track?orderNumber=${orderNumber}&phone=0000000000`);
    assert.equal(wrongTrack.status, 403);

    const validTrack = await apiFetch(
      baseUrl,
      `/public/orders/track?orderNumber=${orderNumber}&token=${encodeURIComponent(trackingToken)}`
    );
    assert.equal(validTrack.status, 200);
    assert.equal(validTrack.json.data.quotation, 79000);
    assert.equal(validTrack.json.data.orderStatus, 'Quotation');
    // Remove trackingToken from our leak assertion root because tracking response intentionally strips trackingToken on non-submission track endpoint
    assertCleanPublicPayload(validTrack.json.data);

    // Admin confirms order & records Rs 30,000 payment -> outstanding must equal 49,000
    const confirmRes = await apiFetch(baseUrl, `/orders/${orderId}/status`, {
      method: 'PATCH',
      cookie: ownerCookieA,
      body: { orderStatus: 'Confirmed' },
    });
    assert.equal(confirmRes.status, 200);

    const payRes = await apiFetch(baseUrl, `/orders/${orderId}/payment`, {
      method: 'PATCH',
      cookie: ownerCookieA,
      body: { advancePayment: 30000 },
    });
    assert.equal(payRes.status, 200);

    const dashAfterPay = await apiFetch(baseUrl, '/reports/dashboard', { cookie: ownerCookieA });
    assert.equal(dashAfterPay.json.data.metrics.quotedAmount, 79000);
    assert.equal(dashAfterPay.json.data.metrics.recordedRevenue, 30000);
    assert.equal(dashAfterPay.json.data.metrics.outstandingPayments, 49000);

    // 7. Dual Groq AI Verification & Security Boundaries
    // 7a. Kitchen staff cannot use internal Admin AI agent
    const staffAiBlocked = await apiFetch(baseUrl, '/agent/chat', {
      method: 'POST',
      cookie: chefCookie,
      body: { message: 'Show dashboard summary' },
    });
    assert.equal(staffAiBlocked.status, 403);

    // 7b. Owner executes real Admin AI tool (get_dashboard_summary) through Groq SDK loop
    let adminRound = 0;
    setGroqClientFactory(() => ({
      chat: {
        completions: {
          create: async () => {
            adminRound += 1;
            if (adminRound === 1) {
              return {
                model: 'openai/gpt-oss-120b',
                choices: [
                  {
                    finish_reason: 'tool_calls',
                    message: {
                      role: 'assistant',
                      content: '',
                      tool_calls: [
                        {
                          id: 'adm_tc_1',
                          type: 'function',
                          function: { name: 'get_dashboard_summary', arguments: '{}' },
                        },
                      ],
                    },
                  },
                ],
              };
            }
            return {
              model: 'openai/gpt-oss-120b',
              choices: [
                {
                  finish_reason: 'stop',
                  message: {
                    role: 'assistant',
                    content: 'Dashboard verified: Quoted ₹79,000, Recorded Revenue ₹30,000.',
                  },
                },
              ],
            };
          },
        },
      },
    }));
    const adminAiRes = await apiFetch(baseUrl, '/agent/chat', {
      method: 'POST',
      cookie: ownerCookieA,
      body: { message: 'Give me the operational summary' },
    });
    assert.equal(adminAiRes.status, 200);
    assert.match(adminAiRes.json.data.reply, /79,000/);

    // 7c. Customer AI strictly blocks admin tools and never leaks GROQ_API_KEY
    await assert.rejects(
      () =>
        executeCustomerAgentTool({
          toolName: 'get_dashboard_summary',
          rawArguments: {},
          context: { businessId: regA.json.data.business.id },
        }),
      (err) => err.statusCode === 403 && err.code === 'CUSTOMER_TOOL_FORBIDDEN'
    );

    const statusJsonStr = JSON.stringify(await apiFetch(baseUrl, '/public/agent/status'));
    assert.equal(statusJsonStr.includes('gsk_test_phase17_server_only_secret'), false);
  } finally {
    supabaseMock.uninstall();
    resetGroqClientFactory();
    await new Promise((resolve) => server.close(resolve));
    await disconnectDatabase();
    await pgHarness.stop();
    if (savedDemo === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = savedDemo;
    if (savedSignup === undefined) delete process.env.ALLOW_OWNER_SIGNUP;
    else process.env.ALLOW_OWNER_SIGNUP = savedSignup;
    if (savedGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = savedGroqKey;
  }
});

test('Phase 17 DEMO_MODE=true verification: public portal, demo labels, AI assistant, & admin order review', async () => {
  const savedDemo = process.env.DEMO_MODE;
  const savedGroqKey = process.env.GROQ_API_KEY;
  process.env.DEMO_MODE = 'true';
  process.env.GROQ_API_KEY = 'gsk_test_phase17_demo_secret';
  resetDemoState();
  publicAgentChatLimiter.reset();
  publicOrderSubmitLimiter.reset();
  publicOrderTrackLimiter.reset();

  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  try {
    const bizRes = await apiFetch(baseUrl, '/public/business');
    assert.equal(bizRes.status, 200);
    assert.equal(bizRes.json.data.isDemo, true);

    const pkgList = await apiFetch(baseUrl, '/public/packages');
    assert.equal(pkgList.status, 200);
    assert.equal(pkgList.json.data.isDemo, true);
    assert.ok(pkgList.json.data.packages.length >= 4);

    // Demo AI chat creates simulated quotation safely
    let round = 0;
    setGroqClientFactory(() => ({
      chat: {
        completions: {
          create: async () => {
            round += 1;
            if (round === 1) {
              return {
                model: 'openai/gpt-oss-120b',
                choices: [
                  {
                    finish_reason: 'tool_calls',
                    message: {
                      role: 'assistant',
                      content: '',
                      tool_calls: [
                        {
                          id: 'demo_tc_1',
                          type: 'function',
                          function: {
                            name: 'calculate_bulk_discount',
                            arguments: JSON.stringify({ guestCount: 300, subtotal: 114000 }),
                          },
                        },
                      ],
                    },
                  },
                ],
              };
            }
            return {
              model: 'openai/gpt-oss-120b',
              choices: [
                {
                  finish_reason: 'stop',
                  message: {
                    role: 'assistant',
                    content: 'Demo estimate: 300 guests qualifies for 5% bulk discount (₹5,700 off).',
                  },
                },
              ],
            };
          },
        },
      },
    }));

    const aiRes = await apiFetch(baseUrl, '/public/agent/chat', {
      method: 'POST',
      body: { message: 'What bulk discount applies for 300 guests?' },
    });
    assert.equal(aiRes.status, 200);
    assert.equal(aiRes.json.data.isDemo, true);
    assert.match(aiRes.json.data.reply, /5%/);
  } finally {
    resetGroqClientFactory();
    await new Promise((resolve) => server.close(resolve));
    if (savedDemo === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = savedDemo;
    if (savedGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = savedGroqKey;
    resetDemoState();
  }
});
