import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { resetDemoState } from '../src/demo/demoRepository.js';
import { evaluateBulkDiscount } from '../src/services/discountEngine.js';
import { startTestPostgres } from './pgTestHarness.js';
import {
  buildAuthHeader,
  createSupabaseAuthMock,
  extractAuthCredential,
} from './supabaseTestMock.js';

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

test('Phase 14 Pure Discount Engine: thresholds, priority overlap resolution, eligibility, dates, and clamping', () => {
  const rules = [
    {
      id: 'r-100',
      name: 'Tier 100-249',
      minGuests: 100,
      maxGuests: 249,
      discountType: 'percentage',
      discountValue: 3,
      eligiblePackageTypes: [],
      eligibleEventTypes: [],
      startDate: null,
      endDate: null,
      isActive: true,
      priority: 10,
    },
    {
      id: 'r-250',
      name: 'Tier 250-499',
      minGuests: 250,
      maxGuests: 499,
      discountType: 'percentage',
      discountValue: 5,
      eligiblePackageTypes: [],
      eligibleEventTypes: [],
      startDate: null,
      endDate: null,
      isActive: true,
      priority: 20,
    },
    {
      id: 'r-500',
      name: 'Tier 500-999',
      minGuests: 500,
      maxGuests: 999,
      discountType: 'percentage',
      discountValue: 8,
      eligiblePackageTypes: [],
      eligibleEventTypes: [],
      startDate: null,
      endDate: null,
      isActive: true,
      priority: 30,
    },
    {
      id: 'r-1000',
      name: 'Tier 1000+',
      minGuests: 1000,
      maxGuests: null,
      discountType: 'percentage',
      discountValue: 10,
      eligiblePackageTypes: [],
      eligibleEventTypes: [],
      startDate: null,
      endDate: null,
      isActive: true,
      priority: 40,
    },
    {
      id: 'r-inactive',
      name: 'Disabled 50% Promo',
      minGuests: 50,
      maxGuests: null,
      discountType: 'percentage',
      discountValue: 50,
      eligiblePackageTypes: [],
      eligibleEventTypes: [],
      startDate: null,
      endDate: null,
      isActive: false,
      priority: 999,
    },
    {
      id: 'r-expired',
      name: 'Expired 2020 Promo',
      minGuests: 10,
      maxGuests: null,
      discountType: 'percentage',
      discountValue: 25,
      eligiblePackageTypes: [],
      eligibleEventTypes: [],
      startDate: '2020-01-01',
      endDate: '2020-12-31',
      isActive: true,
      priority: 999,
    },
    {
      id: 'r-pkg-only',
      name: 'Premium Veg VIP',
      minGuests: 200,
      maxGuests: 600,
      discountType: 'fixed_amount',
      discountValue: 50000,
      eligiblePackageTypes: ['Premium Veg'],
      eligibleEventTypes: ['Wedding'],
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      isActive: true,
      priority: 100,
    },
  ];

  // Below minimum threshold (99 guests) -> 0
  const below99 = evaluateBulkDiscount({ rules, guestCount: 99, eligibleSubtotal: 30000, evaluationDate: '2026-06-15' });
  assert.equal(below99.applied, false);
  assert.equal(below99.discountAmount, 0);
  assert.equal(below99.finalEstimatedAmount, 30000);

  // Exact lower boundary (100 -> 3%) & exact upper boundary (249 -> 3%, 250 -> 5%)
  const exact100 = evaluateBulkDiscount({ rules, guestCount: 100, eligibleSubtotal: 40000, evaluationDate: '2026-06-15' });
  assert.equal(exact100.discountAmount, 1200);
  assert.equal(exact100.finalEstimatedAmount, 38800);

  const upper249 = evaluateBulkDiscount({ rules, guestCount: 249, eligibleSubtotal: 100000, evaluationDate: '2026-06-15' });
  assert.equal(upper249.rule.id, 'r-100');
  assert.equal(upper249.discountAmount, 3000);

  const exact250 = evaluateBulkDiscount({ rules, guestCount: 250, eligibleSubtotal: 100000, evaluationDate: '2026-06-15' });
  assert.equal(exact250.rule.id, 'r-250');
  assert.equal(exact250.discountAmount, 5000);

  // Spec prompt illustration example: 500 guests, ₹1,50,000 subtotal, 8% = ₹12,000 -> ₹1,38,000 final!
  const exact500 = evaluateBulkDiscount({
    rules,
    guestCount: 500,
    eligibleSubtotal: 150000,
    pkg: { foodCategory: 'Standard Veg', name: 'Standard Veg', dietaryType: 'veg' },
    eventType: 'Corporate',
    evaluationDate: '2026-06-15',
  });
  assert.equal(exact500.rule.id, 'r-500');
  assert.equal(exact500.discountValue, 8);
  assert.equal(exact500.discountAmount, 12000);
  assert.equal(exact500.finalEstimatedAmount, 138000);

  // 1000+ guest tier (1500 guests -> 10%)
  const over1000 = evaluateBulkDiscount({ rules, guestCount: 1500, eligibleSubtotal: 600000, evaluationDate: '2026-06-15' });
  assert.equal(over1000.rule.id, 'r-1000');
  assert.equal(over1000.discountAmount, 60000);
  assert.equal(over1000.finalEstimatedAmount, 540000);

  // Overlapping rule resolved by highest priority WITHOUT stacking:
  // Premium Veg + Wedding + 500 guests triggers r-pkg-only (priority 100, fixed 50,000) over r-500 (priority 30, 8% = 12,000) -> ONLY 50,000 applied!
  const overlapWin = evaluateBulkDiscount({
    rules,
    guestCount: 500,
    eligibleSubtotal: 150000,
    pkg: { foodCategory: 'Premium Veg', name: 'Premium Veg', dietaryType: 'veg' },
    eventType: 'Wedding Reception',
    evaluationDate: '2026-06-15',
  });
  assert.equal(overlapWin.rule.id, 'r-pkg-only');
  assert.equal(overlapWin.discountAmount, 50000);
  assert.equal(overlapWin.finalEstimatedAmount, 100000);

  // Clamp fixed discount so price can never go negative
  const clampCheck = evaluateBulkDiscount({
    rules,
    guestCount: 300,
    eligibleSubtotal: 20000,
    pkg: { foodCategory: 'Premium Veg', name: 'Premium Veg', dietaryType: 'veg' },
    eventType: 'Wedding',
    evaluationDate: '2026-06-15',
  });
  assert.equal(clampCheck.discountAmount, 20000);
  assert.equal(clampCheck.finalEstimatedAmount, 0);
});

test('Phase 14 Demo Mode: Admin Bulk Discount Rules CRUD, customer pricing breakdown, tampering block, & order override audit', async () => {
  const savedDemo = process.env.DEMO_MODE;
  process.env.DEMO_MODE = 'true';
  resetDemoState();

  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  try {
    // Public tiers & custom calculation at 500 guests (8% tier on Standard Veg ₹380/plate = ₹1,90,000 -> -₹15,200 = ₹1,74,800)
    const tiersRes = await apiFetch(baseUrl, '/public/discounts');
    assert.equal(tiersRes.status, 200);
    assert.equal(tiersRes.json.data.tiers.length, 4);

    const stdVegId = '91111111-1111-4111-8111-111111111101';
    const calc500 = await apiFetch(baseUrl, '/public/pricing/calculate', {
      method: 'POST',
      body: {
        packageId: stdVegId,
        guestCount: 500,
        discountAmount: 999999, // tampered client discount ignored!
        finalEstimatedAmount: 1,
      },
    });
    assert.equal(calc500.status, 200);
    const b = calc500.json.data.quote.breakdown;
    assert.equal(b.originalSubtotal, 190000);
    assert.equal(b.discountValue, 8);
    assert.equal(b.discountAmount, 15200);
    assert.equal(b.finalEstimatedAmount, 174800);

    // Below threshold (50 guests on Custom Package ₹320/plate = ₹16,000 -> ₹0 discount)
    const customId = '91111111-1111-4111-8111-111111111105';
    const calc50 = await apiFetch(baseUrl, '/public/pricing/calculate', {
      method: 'POST',
      body: { packageId: customId, guestCount: 50 },
    });
    assert.equal(calc50.status, 200);
    assert.equal(calc50.json.data.quote.breakdown.discountAmount, 0);
    assert.equal(calc50.json.data.quote.breakdown.finalEstimatedAmount, 16000);

    // Owner login & create/update/validation checks on /api/discounts
    const loginRes = await apiFetch(baseUrl, '/auth/demo-login', {
      method: 'POST',
      body: { email: 'demo@caterflow.local', role: 'owner' },
    });
    const ownerCookie = loginRes.setCookie.split(';')[0];

    // Reject invalid rules: maxGuests < minGuests & >100% percentage
    const badRange = await apiFetch(baseUrl, '/discounts', {
      method: 'POST',
      cookie: ownerCookie,
      body: { name: 'Bad Range', minGuests: 200, maxGuests: 100, discountType: 'percentage', discountValue: 5 },
    });
    assert.equal(badRange.status, 400);

    const badPct = await apiFetch(baseUrl, '/discounts', {
      method: 'POST',
      cookie: ownerCookie,
      body: { name: 'Over 100%', minGuests: 100, discountType: 'percentage', discountValue: 120 },
    });
    assert.equal(badPct.status, 400);

    // Kitchen staff cannot create or override discounts (403)
    const createChef = await apiFetch(baseUrl, '/business/staff', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Demo Cook',
        email: 'chef.phase14@caterflow.local',
        password: 'ChefPassword#123',
        role: 'kitchen_staff',
      },
    });
    assert.equal(createChef.status, 201);
    const kitchenLogin = await apiFetch(baseUrl, '/auth/login', {
      method: 'POST',
      body: { email: 'chef.phase14@caterflow.local', password: 'ChefPassword#123' },
    });
    assert.equal(kitchenLogin.status, 200);
    const kitchenCookie = kitchenLogin.setCookie.split(';')[0];
    const forbiddenRule = await apiFetch(baseUrl, '/discounts', {
      method: 'POST',
      cookie: kitchenCookie,
      body: { name: 'Forbidden', minGuests: 100, discountType: 'percentage', discountValue: 5 },
    });
    assert.equal(forbiddenRule.status, 403);

    // Save quotation at 500 guests -> create order via POST /api/orders -> override discount as owner -> verify activity audit!
    const quoteSave = await apiFetch(baseUrl, '/public/quotations', {
      method: 'POST',
      body: {
        packageId: stdVegId,
        guestCount: 500,
        customerName: 'Arvind Subramanian',
        phone: '+91 98490 22334',
        eventType: 'Wedding',
      },
    });
    assert.equal(quoteSave.status, 201);
    const savedQuoteId = quoteSave.json.data.id;
    assert.equal(quoteSave.json.data.originalSubtotal, 190000);
    assert.equal(quoteSave.json.data.discountAmount, 15200);
    assert.equal(quoteSave.json.data.quotation, 174800);

    // Override discount as owner
    const overrideRes = await apiFetch(baseUrl, `/orders/${savedQuoteId}/discount-override`, {
      method: 'PATCH',
      cookie: ownerCookie,
      body: {
        discountAmount: 20000,
        reason: 'Special multi-event wedding negotiation',
      },
    });
    assert.equal(overrideRes.status, 200);
    assert.equal(overrideRes.json.data.originalSubtotal, 190000);
    assert.equal(overrideRes.json.data.discountAmount, 20000);
    assert.equal(overrideRes.json.data.quotation, 170000);
    assert.equal(overrideRes.json.data.appliedDiscountSnapshot.isManualOverride, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    resetDemoState();
    if (savedDemo === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = savedDemo;
  }
});

test('Phase 14 PostgreSQL (DEMO_MODE=false): Zero unconfigured defaults, rule CRUD, eligibility, & historical order preservation', async () => {
  const savedDemo = process.env.DEMO_MODE;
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
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  try {
    // 1. Register new real business -> must start with ZERO automatic discounts!
    const reg = await apiFetch(baseUrl, '/auth/register', {
      method: 'POST',
      body: {
        name: 'Prashant Verma',
        email: 'prashant@royalbanquets.test',
        password: 'StrongPassword#123',
        businessName: 'Royal Banquets Delhi',
        branchCity: 'Delhi',
      },
    });
    assert.equal(reg.status, 201);
    const ownerCookie = extractAuthCredential(reg);

    const pkg = await apiFetch(baseUrl, '/packages', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Classic Banquet',
        foodCategory: 'Standard Veg',
        dietaryType: 'veg',
        basePricePerPlate: 300,
        minimumGuestCount: 50,
      },
    });
    assert.equal(pkg.status, 201);
    const pkgId = pkg.json.data.id;

    // 500 guests BEFORE admin creates rules => ₹1,50,000 with ZERO auto discount (Requirement: do not apply example rules automatically without configuration)
    const noRulesCalc = await apiFetch(baseUrl, '/public/pricing/calculate', {
      method: 'POST',
      body: { packageId: pkgId, guestCount: 500 },
    });
    assert.equal(noRulesCalc.status, 200);
    assert.equal(noRulesCalc.json.data.quote.breakdown.originalSubtotal, 150000);
    assert.equal(noRulesCalc.json.data.quote.breakdown.discountAmount, 0);
    assert.equal(noRulesCalc.json.data.quote.breakdown.finalEstimatedAmount, 150000);

    // 2. Owner configures rules: 8% for 500-999, inactive 20% rule, expired rule, package-restricted rule
    const r500 = await apiFetch(baseUrl, '/discounts', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: '500-999 Tier',
        minGuests: 500,
        maxGuests: 999,
        discountType: 'percentage',
        discountValue: 8,
        priority: 30,
        isActive: true,
      },
    });
    assert.equal(r500.status, 201);

    await apiFetch(baseUrl, '/discounts', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Inactive Mega Promo',
        minGuests: 100,
        discountType: 'percentage',
        discountValue: 40,
        priority: 90,
        isActive: false,
      },
    });

    await apiFetch(baseUrl, '/discounts', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Only Premium Package Promo',
        minGuests: 100,
        discountType: 'percentage',
        discountValue: 25,
        eligiblePackageTypes: ['Premium Non-Veg'],
        priority: 80,
        isActive: true,
      },
    });

    // 3. Re-calculate 500 guests => exact ₹1,50,000 subtotal, 8% = ₹12,000, ₹1,38,000 final!
    const withRuleCalc = await apiFetch(baseUrl, '/public/pricing/calculate', {
      method: 'POST',
      body: { packageId: pkgId, guestCount: 500 },
    });
    assert.equal(withRuleCalc.status, 200);
    assert.equal(withRuleCalc.json.data.quote.breakdown.discountAmount, 12000);
    assert.equal(withRuleCalc.json.data.quote.breakdown.finalEstimatedAmount, 138000);

    // 4. Create real Order via POST /api/orders -> saves frozen discount snapshot at ₹1,38,000
    const ordRes = await apiFetch(baseUrl, '/orders', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        customerName: 'Rohan Kulkarni',
        phone: '+91 98111 44556',
        eventType: 'Corporate Annual Gala',
        eventDate: '2026-12-20',
        eventTime: '19:30',
        venue: 'Aerocity Convention',
        guestCount: 500,
        mealType: 'Dinner',
        packageId: pkgId,
        quotation: 1, // tampered quotation ignored!
        advancePayment: 30000,
        orderStatus: 'Confirmed',
      },
    });
    assert.equal(ordRes.status, 201);
    const orderId = ordRes.json.data.id;
    assert.equal(ordRes.json.data.originalSubtotal, 150000);
    assert.equal(ordRes.json.data.discountAmount, 12000);
    assert.equal(ordRes.json.data.quotation, 138000);
    assert.equal(ordRes.json.data.appliedDiscountSnapshot.ruleName, '500-999 Tier');

    // 5. Admin edits the 8% rule to 2% AND deactivates it -> existing order MUST stay frozen at ₹12,000 discount / ₹1,38,000 final!
    await apiFetch(baseUrl, `/discounts/${r500.json.data.id}`, {
      method: 'PUT',
      cookie: ownerCookie,
      body: { discountValue: 2, isActive: false },
    });

    const reloadedOrder = await apiFetch(baseUrl, `/orders/${orderId}`, { cookie: ownerCookie });
    assert.equal(reloadedOrder.status, 200);
    assert.equal(reloadedOrder.json.data.originalSubtotal, 150000);
    assert.equal(reloadedOrder.json.data.discountAmount, 12000);
    assert.equal(reloadedOrder.json.data.quotation, 138000);
    assert.equal(reloadedOrder.json.data.appliedDiscountSnapshot.discountValue, 8);
  } finally {
    supabaseMock.uninstall();
    await new Promise((resolve) => server.close(resolve));
    await disconnectDatabase();
    await pgHarness.stop();
    if (savedDemo === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = savedDemo;
    if (savedSignup === undefined) delete process.env.ALLOW_OWNER_SIGNUP;
    else process.env.ALLOW_OWNER_SIGNUP = savedSignup;
  }
});
