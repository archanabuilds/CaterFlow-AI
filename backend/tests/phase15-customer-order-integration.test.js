import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { getDemoState, resetDemoState } from '../src/demo/demoRepository.js';
import { publicOrderSubmitLimiter, publicOrderTrackLimiter } from '../src/routes/publicRoutes.js';
import { startTestPostgres } from './pgTestHarness.js';
import {
  buildAuthHeader,
  createSupabaseAuthMock,
  extractAuthCredential,
} from './supabaseTestMock.js';

const FORBIDDEN_CUSTOMER_LEAK_KEYS = new Set([
  'trackingToken',
  'idempotencyKey',
  'createdBy',
  'overriddenBy',
  'staffTasks',
  'stockReservations',
  'unitCost',
  'unitCostSnapshot',
  'recipeSnapshot',
  'ingredients',
  'gstin',
]);

function assertNoSensitiveLeaks(value, pathLabel = 'root') {
  if (Array.isArray(value)) {
    value.forEach((v, idx) => assertNoSensitiveLeaks(v, `${pathLabel}[${idx}]`));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, val] of Object.entries(value)) {
      assert.equal(
        FORBIDDEN_CUSTOMER_LEAK_KEYS.has(key),
        false,
        `Sensitive key "${key}" leaked on public tracking response at ${pathLabel}`
      );
      assertNoSensitiveLeaks(val, `${pathLabel}.${key}`);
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
  const rateLimitHeader = res.headers.get('x-ratelimit-limit');
  const json = await res.json();
  return { status: res.status, json, setCookie, rateLimitHeader };
}

test('Phase 15 Demo Mode: Full customer-to-admin submission, idempotency, tracking security, & enquiry lifecycle', async () => {
  const savedDemo = process.env.DEMO_MODE;
  process.env.DEMO_MODE = 'true';
  resetDemoState();
  publicOrderSubmitLimiter.reset();
  publicOrderTrackLimiter.reset();

  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  try {
    // 1. Customer explores Standard Veg customization & pricing (150 guests -> 3% Demo tier)
    const stdVegId = '91111111-1111-4111-8111-111111111101';
    const custOpts = await apiFetch(baseUrl, `/public/packages/${stdVegId}/customization`);
    assert.equal(custOpts.status, 200);
    const cooler = custOpts.json.data.defaultItems.find((d) => /Nannari/i.test(d.name));
    const paneer = custOpts.json.data.availableAdditions.find((a) => /Paneer Butter Masala/i.test(a.name));
    assert.ok(cooler && paneer);

    // Price calc: (380 - 20 + 55) = 415/plate * 150 = 62,250 subtotal; 3% discount = 1,868 (Math.round(6225000*3/100)/100 = 1867.5)
    // Exact paise: 6225000 * 3 / 100 = 186750 paise = ₹1,867.5 -> 62250 - 1867.5 = 60,382.5
    const quotePreview = await apiFetch(baseUrl, '/public/pricing/calculate', {
      method: 'POST',
      body: {
        packageId: stdVegId,
        guestCount: 150,
        removedDefaultItemIds: [cooler.menuItemId],
        addedMenuItemIds: [paneer.menuItemId],
      },
    });
    assert.equal(quotePreview.status, 200);
    const expectedTotal = quotePreview.json.data.quote.breakdown.finalEstimatedAmount;
    assert.equal(quotePreview.json.data.quote.breakdown.originalSubtotal, 62250);
    assert.equal(quotePreview.json.data.quote.breakdown.discountAmount, 1867.5);
    assert.equal(expectedTotal, 60382.5);

    // 2. Invalid input validation test (missing/bad eventDate)
    const badSubmit = await apiFetch(baseUrl, '/public/orders', {
      method: 'POST',
      body: {
        packageId: stdVegId,
        guestCount: 150,
        customerName: 'Divya Bharathi',
        phone: '+91 98480 44332',
        eventType: 'Engagement',
        eventDate: 'invalid-date',
        venue: 'Kakinada Beach Lawn',
      },
    });
    assert.equal(badSubmit.status, 400);

    // 3. Submit order with tampered client quotation/status/source + idempotencyKey
    const idemKey = 'idem-phase15-divya-order-1';
    const submitPayload = {
      packageId: stdVegId,
      guestCount: 150,
      removedDefaultItemIds: [cooler.menuItemId],
      addedMenuItemIds: [paneer.menuItemId],
      customerName: 'Divya Bharathi',
      phone: '+91 98480 44332',
      email: 'divya@example.com',
      eventType: 'Engagement',
      eventDate: '2026-12-28',
      eventTime: '18:30',
      mealType: 'Dinner',
      venue: 'Kakinada Beach Lawn',
      specialInstructions: 'Separate Jain sweets tray',
      idempotencyKey: idemKey,
      // Attempt tampering!
      quotation: 10,
      discountAmount: 50000,
      orderStatus: 'Confirmed',
      orderSource: 'ADMIN',
      advancePayment: 500,
    };

    const submitRes = await apiFetch(baseUrl, '/public/orders', {
      method: 'POST',
      body: submitPayload,
    });
    assert.equal(submitRes.status, 201);
    assert.ok(submitRes.rateLimitHeader);
    const created = submitRes.json.data;
    assert.equal(created.deduplicated, false);
    assert.equal(created.orderSource, 'CUSTOMER_PORTAL');
    assert.equal(created.orderStatus, 'Enquiry');
    assert.equal(created.enquiryStatus, 'pending_review');
    assert.equal(created.quotation, 60382.5);
    assert.equal(created.originalSubtotal, 62250);
    assert.equal(created.discountAmount, 1867.5);
    assert.equal(created.advancePayment, 0);
    assert.ok(created.orderNumber.startsWith('ORD-'));
    assert.ok(created.trackingToken && created.trackingToken.length >= 20);
    assert.equal(created.notificationDelivery.emailConfigured, false);

    // 4. Duplicate submit retry with same idempotencyKey -> returns deduplicated existing order without creating a second!
    const dupSubmit = await apiFetch(baseUrl, '/public/orders', {
      method: 'POST',
      body: submitPayload,
    });
    assert.equal(dupSubmit.status, 200);
    assert.equal(dupSubmit.json.data.deduplicated, true);
    assert.equal(dupSubmit.json.data.id, created.id);
    assert.equal(dupSubmit.json.data.orderNumber, created.orderNumber);

    // 5. Security on public tracking: without token/phone rejected (401); wrong phone rejected (403)
    const noVerifyTrack = await apiFetch(
      baseUrl,
      `/public/orders/track?orderNumber=${encodeURIComponent(created.orderNumber)}`
    );
    assert.equal(noVerifyTrack.status, 401);

    const wrongPhoneTrack = await apiFetch(
      baseUrl,
      `/public/orders/track?orderNumber=${encodeURIComponent(created.orderNumber)}&phone=9999900000`
    );
    assert.equal(wrongPhoneTrack.status, 403);

    // 6. Unauthorized role check on admin enquiry action (kitchen_staff -> 403)
    const ownerLogin = await apiFetch(baseUrl, '/auth/demo-login', {
      method: 'POST',
      body: { email: 'demo@caterflow.local', role: 'owner' },
    });
    const ownerCookie = ownerLogin.setCookie.split(';')[0];

    await apiFetch(baseUrl, '/business/staff', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Chef Test',
        email: 'chef.p15@caterflow.local',
        password: 'ChefPassword#123',
        role: 'kitchen_staff',
      },
    });
    const chefLogin = await apiFetch(baseUrl, '/auth/login', {
      method: 'POST',
      body: { email: 'chef.p15@caterflow.local', password: 'ChefPassword#123' },
    });
    const chefCookie = chefLogin.setCookie.split(';')[0];

    const forbiddenAction = await apiFetch(baseUrl, `/orders/${created.id}/enquiry-action`, {
      method: 'PATCH',
      cookie: chefCookie,
      body: { action: 'accept_enquiry' },
    });
    assert.equal(forbiddenAction.status, 403);

    // 7. Admin sees submitted order ONCE inside existing /api/orders with orderSource === 'CUSTOMER_PORTAL'
    const adminOrdersRes = await apiFetch(baseUrl, '/orders', { cookie: ownerCookie });
    assert.equal(adminOrdersRes.status, 200);
    const matching = adminOrdersRes.json.data.filter((o) => o.orderNumber === created.orderNumber);
    assert.equal(matching.length, 1);
    assert.equal(matching[0].orderSource, 'CUSTOMER_PORTAL');

    // 8. Admin accepts enquiry -> sends updated formal quotation -> confirms order
    const acceptRes = await apiFetch(baseUrl, `/orders/${created.id}/enquiry-action`, {
      method: 'PATCH',
      cookie: ownerCookie,
      body: { action: 'accept_enquiry' },
    });
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.json.data.enquiryStatus, 'accepted');

    const sendQuoteRes = await apiFetch(baseUrl, `/orders/${created.id}/enquiry-action`, {
      method: 'PATCH',
      cookie: ownerCookie,
      body: {
        action: 'send_quotation',
        proposedQuotation: 59000,
        customerMessage: 'Goodwill loyalty price finalized for 150 guests.',
      },
    });
    assert.equal(sendQuoteRes.status, 200);
    assert.equal(sendQuoteRes.json.data.orderStatus, 'Quotation');
    assert.equal(sendQuoteRes.json.data.enquiryStatus, 'quotation_sent');
    assert.equal(sendQuoteRes.json.data.quotation, 59000);

    const confirmRes = await apiFetch(baseUrl, `/orders/${created.id}/status`, {
      method: 'PATCH',
      cookie: ownerCookie,
      body: { orderStatus: 'Confirmed' },
    });
    assert.equal(confirmRes.status, 200);

    // 9. Customer tracks order using secure token -> sees updated Confirmed status, formal quote 59000, and customerUpdates timeline with NO sensitive leaks!
    const trackedRes = await apiFetch(
      baseUrl,
      `/public/orders/track?orderNumber=${encodeURIComponent(created.orderNumber)}&token=${encodeURIComponent(
        created.trackingToken
      )}`
    );
    assert.equal(trackedRes.status, 200);
    const receipt = trackedRes.json.data;
    assert.equal(receipt.orderStatus, 'Confirmed');
    assert.equal(receipt.quotation, 59000);
    assert.ok(receipt.customerUpdates.length >= 4);
    assertNoSensitiveLeaks(receipt, 'demo.track');

    // Verify activity audit trail recorded quotation edit + submission
    const actLogs = getDemoState().activityLogs.filter((l) => l.entityId === created.id);
    assert.ok(actLogs.some((l) => l.action === 'order.submitted_customer_portal'));
    assert.ok(actLogs.some((l) => l.action === 'order.quotation_edited_and_sent'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    resetDemoState();
    publicOrderSubmitLimiter.reset();
    publicOrderTrackLimiter.reset();
    if (savedDemo === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = savedDemo;
  }
});

test('Phase 15 PostgreSQL (DEMO_MODE=false): Customer portal submission -> idempotency -> admin review -> quotation -> tracking persistence', async () => {
  const savedDemo = process.env.DEMO_MODE;
  const savedSignup = process.env.ALLOW_OWNER_SIGNUP;
  process.env.DEMO_MODE = 'false';
  process.env.ALLOW_OWNER_SIGNUP = 'true';
  const supabaseMock = createSupabaseAuthMock().install();
  publicOrderSubmitLimiter.reset();
  publicOrderTrackLimiter.reset();

  const pgHarness = await startTestPostgres();
  process.env.DATABASE_URL = pgHarness.databaseUrl;
  process.env.DIRECT_URL = pgHarness.databaseUrl;
  await connectDatabase();

  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  try {
    // 1. Register business, dishes, package, and bulk discount rule (100+ -> 5%)
    const reg = await apiFetch(baseUrl, '/auth/register', {
      method: 'POST',
      body: {
        name: 'Vikram Menon',
        email: 'vikram@coastalfeast.test',
        password: 'StrongPassword#123',
        businessName: 'Coastal Feast Caterers',
        branchCity: 'Visakhapatnam',
      },
    });
    assert.equal(reg.status, 201);
    const ownerCookie = extractAuthCredential(reg);

    const dish = await apiFetch(baseUrl, '/menu', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Coastal Veg Thali',
        category: 'Main Course',
        pricePerServing: 200,
        priceAdjustmentPerPlate: 0,
        isVegetarian: true,
        isAvailable: true,
        isCustomerVisible: true,
      },
    });
    const extraSweet = await apiFetch(baseUrl, '/menu', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Bobbatlu',
        category: 'Desserts',
        pricePerServing: 50,
        priceAdjustmentPerPlate: 40,
        isVegetarian: true,
        isAvailable: true,
        isCustomerVisible: true,
      },
    });
    const pkg = await apiFetch(baseUrl, '/packages', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Coastal Pure Veg',
        foodCategory: 'Standard Veg',
        dietaryType: 'veg',
        basePricePerPlate: 300,
        minimumGuestCount: 50,
        items: [{ menuItemId: dish.json.data.id, isDefault: true, isMandatory: true }],
      },
    });
    await apiFetch(baseUrl, '/discounts', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'PG 100+ 5% Discount',
        minGuests: 100,
        discountType: 'percentage',
        discountValue: 5,
        priority: 10,
        isActive: true,
      },
    });

    // 2. Customer submits order with idempotencyKey at 100 guests + Bobbatlu (+40):
    // 340/plate * 100 = 34,000 subtotal; 5% discount = 1,700 -> final 32,300
    const submitRes = await apiFetch(baseUrl, '/public/orders', {
      method: 'POST',
      body: {
        packageId: pkg.json.data.id,
        guestCount: 100,
        addedMenuItemIds: [extraSweet.json.data.id],
        customerName: 'Lakshmi Narayana',
        phone: '+91 98490 77665',
        email: 'lakshmi@customer.test',
        eventType: 'Gruhapravesam',
        eventDate: '2026-12-30',
        eventTime: '11:30',
        mealType: 'Lunch',
        venue: 'MVP Colony Function Hall',
        specialInstructions: 'Banana leaf service required',
        idempotencyKey: 'pg-idem-lakshmi-001',
        quotation: 5, // tampered!
      },
    });
    assert.equal(submitRes.status, 201);
    const created = submitRes.json.data;
    assert.equal(created.orderSource, 'CUSTOMER_PORTAL');
    assert.equal(created.orderStatus, 'Enquiry');
    assert.equal(created.originalSubtotal, 34000);
    assert.equal(created.discountAmount, 1700);
    assert.equal(created.quotation, 32300);

    // Duplicate retry returns deduplicated=true
    const retryRes = await apiFetch(baseUrl, '/public/orders', {
      method: 'POST',
      body: {
        packageId: pkg.json.data.id,
        guestCount: 100,
        addedMenuItemIds: [extraSweet.json.data.id],
        customerName: 'Lakshmi Narayana',
        phone: '+91 98490 77665',
        email: 'lakshmi@customer.test',
        eventType: 'Gruhapravesam',
        eventDate: '2026-12-30',
        eventTime: '11:30',
        mealType: 'Lunch',
        venue: 'MVP Colony Function Hall',
        idempotencyKey: 'pg-idem-lakshmi-001',
      },
    });
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.json.data.deduplicated, true);
    assert.equal(retryRes.json.data.id, created.id);

    // 3. Admin requests additional info, sends quotation, & confirms order
    const infoRes = await apiFetch(baseUrl, `/orders/${created.id}/enquiry-action`, {
      method: 'PATCH',
      cookie: ownerCookie,
      body: { action: 'request_info', customerMessage: 'Confirm if dining hall has AC power outlet.' },
    });
    assert.equal(infoRes.status, 200);
    assert.equal(infoRes.json.data.enquiryStatus, 'info_requested');

    const quoteRes = await apiFetch(baseUrl, `/orders/${created.id}/enquiry-action`, {
      method: 'PATCH',
      cookie: ownerCookie,
      body: { action: 'send_quotation', proposedQuotation: 32000 },
    });
    assert.equal(quoteRes.status, 200);
    assert.equal(quoteRes.json.data.orderStatus, 'Quotation');
    assert.equal(quoteRes.json.data.quotation, 32000);

    // 4. Customer verifies via registered phone number -> sees Quotation & message!
    const phoneTrack = await apiFetch(
      baseUrl,
      `/public/orders/track?orderNumber=${encodeURIComponent(created.orderNumber)}&phone=${encodeURIComponent(
        '9849077665'
      )}`
    );
    assert.equal(phoneTrack.status, 200);
    assert.equal(phoneTrack.json.data.orderStatus, 'Quotation');
    assert.equal(phoneTrack.json.data.quotation, 32000);
    assert.ok(
      phoneTrack.json.data.customerUpdates.some((u) =>
        u.message.includes('AC power outlet')
      )
    );
    assertNoSensitiveLeaks(phoneTrack.json.data, 'pg.track');
  } finally {
    supabaseMock.uninstall();
    await new Promise((resolve) => server.close(resolve));
    await disconnectDatabase();
    await pgHarness.stop();
    publicOrderSubmitLimiter.reset();
    publicOrderTrackLimiter.reset();
    if (savedDemo === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = savedDemo;
    if (savedSignup === undefined) delete process.env.ALLOW_OWNER_SIGNUP;
    else process.env.ALLOW_OWNER_SIGNUP = savedSignup;
  }
});
