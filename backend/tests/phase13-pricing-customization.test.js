import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { resetDemoState } from '../src/demo/demoRepository.js';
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

test('Phase 13 Demo Mode: Add, remove, replace, validation rules, tampered price protection, and historical snapshot freeze', async () => {
  const savedDemo = process.env.DEMO_MODE;
  process.env.DEMO_MODE = 'true';
  resetDemoState();

  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  try {
    // 1. Load packages & Standard Veg customization options
    const pkgList = await apiFetch(baseUrl, '/public/packages');
    assert.equal(pkgList.status, 200);
    const stdVeg = pkgList.json.data.packages.find((p) => p.name === 'Standard Veg');
    const stdNonVeg = pkgList.json.data.packages.find((p) => p.name === 'Standard Non-Veg');
    assert.ok(stdVeg && stdNonVeg);

    const custRes = await apiFetch(baseUrl, `/public/packages/${stdVeg.id}/customization`);
    assert.equal(custRes.status, 200);
    const cust = custRes.json.data;
    assert.equal(cust.package.basePricePerPlate, 380);
    assert.equal(cust.baselineQuote.breakdown.finalPricePerPlate, 380);
    assert.equal(cust.baselineQuote.breakdown.guestCount, 100);
    assert.equal(cust.baselineQuote.breakdown.subtotal, 38000);

    // Find optional item (Nannari Rose Cooler, removalCredit = 20),
    // mandatory item (Gutti Vankaya Kura),
    // replacement/addition veg dish (Pootharekulu = 45 override on Standard Veg),
    // Paneer Butter Masala (= 55 override on Standard Veg)
    const cooler = cust.defaultItems.find((d) => /Nannari/i.test(d.name));
    const mandatoryVankaya = cust.defaultItems.find((d) => d.isMandatory === true);
    const pootharekulu = cust.availableAdditions.find((a) => /Pootharekulu/i.test(a.name));
    const paneer = cust.availableAdditions.find((a) => /Paneer Butter Masala/i.test(a.name));
    const filterCoffeeOnStd = cust.availableAdditions.find((a) => /Filter Coffee/i.test(a.name));
    assert.ok(cooler && !cooler.isMandatory && cooler.removalCreditPerPlate === 20);
    assert.ok(mandatoryVankaya);
    assert.ok(pootharekulu && pootharekulu.effectivePricePerPlate === 45);
    assert.ok(paneer && paneer.effectivePricePerPlate === 55);
    // Filter Coffee is configured only for Premium / Custom packages, not Standard Veg!
    assert.equal(filterCoffeeOnStd, undefined);

    const ineligibleErr = await apiFetch(baseUrl, '/public/pricing/calculate', {
      method: 'POST',
      body: {
        packageId: stdVeg.id,
        guestCount: 100,
        addedMenuItemIds: ['66666666-6666-4666-8666-666666666611'],
      },
    });
    assert.equal(ineligibleErr.status, 400);
    assert.match(ineligibleErr.json.message, /not eligible/i);

    // 2. Remove optional dish (-20) + Add Pootharekulu (+45) + Replace Ice Cream (-25)? No, let's test separate & combined
    // Remove Nannari Rose Cooler (-20/plate) + Add Paneer Butter Masala (+55/plate) for 120 guests
    // Expected per plate = 380 - 20 + 55 = 415; subtotal = 415 * 120 = 49,800
    const calcAddRemove = await apiFetch(baseUrl, '/public/pricing/calculate', {
      method: 'POST',
      body: {
        packageId: stdVeg.id,
        guestCount: 120,
        removedDefaultItemIds: [cooler.menuItemId],
        addedMenuItemIds: [paneer.menuItemId],
        replacements: [],
        // Tampered malicious client totals must be completely ignored!
        basePricePerPlate: 1,
        finalPricePerPlate: 1,
        subtotal: 1,
        discountAmount: 99999,
      },
    });
    assert.equal(calcAddRemove.status, 200);
    const b1 = calcAddRemove.json.data.quote.breakdown;
    assert.equal(b1.basePricePerPlate, 380);
    assert.equal(b1.addedItemsChargePerPlate, 55);
    assert.equal(b1.removedItemsCreditPerPlate, 20);
    assert.equal(b1.finalPricePerPlate, 415);
    assert.equal(b1.guestCount, 120);
    assert.equal(b1.subtotal, 49800);
    assert.equal(b1.discountAmount, 1494); // 3% Demo Bulk Tier (100-249 guests)
    assert.equal(b1.finalEstimatedAmount, 48306);

    // 3. Replace Ice Cream (25 credit) with Bellam Pootharekulu (45 on Standard Veg) -> +20 net replacement difference
    const iceCream = cust.defaultItems.find((d) => /Ice Cream/i.test(d.name));
    assert.ok(iceCream && iceCream.removalCreditPerPlate === 25);
    const calcReplace = await apiFetch(baseUrl, '/public/pricing/validate', {
      method: 'POST',
      body: {
        packageId: stdVeg.id,
        guestCount: 100,
        replacements: [
          { removeMenuItemId: iceCream.menuItemId, addMenuItemId: pootharekulu.menuItemId },
        ],
      },
    });
    assert.equal(calcReplace.status, 200);
    assert.equal(calcReplace.json.data.valid, true);
    assert.equal(calcReplace.json.data.quote.breakdown.replacementNetPerPlate, 20);
    assert.equal(calcReplace.json.data.quote.breakdown.finalPricePerPlate, 400);
    assert.equal(calcReplace.json.data.quote.breakdown.subtotal, 40000);

    // 4. Veg package rejects Non-Veg dish
    const kodiVepuduId = '66666666-6666-4666-8666-666666666607'; // Kodi Vepudu (Non-Veg)
    const nonVegOnVegErr = await apiFetch(baseUrl, '/public/pricing/calculate', {
      method: 'POST',
      body: {
        packageId: stdVeg.id,
        guestCount: 100,
        addedMenuItemIds: [kodiVepuduId],
      },
    });
    assert.equal(nonVegOnVegErr.status, 400);
    assert.match(nonVegOnVegErr.json.message, /Non-Veg/i);

    // Non-Veg package accepts both Non-Veg & Veg dishes
    const vegOnNonVegOk = await apiFetch(baseUrl, '/public/pricing/calculate', {
      method: 'POST',
      body: {
        packageId: stdNonVeg.id,
        guestCount: 100,
        addedMenuItemIds: [paneer.menuItemId],
      },
    });
    assert.equal(vegOnNonVegOk.status, 200);
    assert.equal(vegOnNonVegOk.json.data.quote.breakdown.addedItemsChargePerPlate, 60); // Standard Non-Veg override = 60

    // 5. Mandatory dish removal rejected
    const mandatoryErr = await apiFetch(baseUrl, '/public/pricing/validate', {
      method: 'POST',
      body: {
        packageId: stdVeg.id,
        guestCount: 100,
        removedDefaultItemIds: [mandatoryVankaya.menuItemId],
      },
    });
    assert.equal(mandatoryErr.status, 400);
    assert.match(mandatoryErr.json.message, /Mandatory/i);

    // 6. Unavailable / hidden dish rejected
    const hiddenInternalId = '66666666-6666-4666-8666-666666666612';
    const hiddenErr = await apiFetch(baseUrl, '/public/pricing/calculate', {
      method: 'POST',
      body: {
        packageId: stdVeg.id,
        guestCount: 100,
        addedMenuItemIds: [hiddenInternalId],
      },
    });
    assert.equal(hiddenErr.status, 400);
    assert.match(hiddenErr.json.message, /unavailable/i);

    // 7. Invalid / unknown dish ID rejected
    const invalidErr = await apiFetch(baseUrl, '/public/pricing/calculate', {
      method: 'POST',
      body: {
        packageId: stdVeg.id,
        guestCount: 100,
        addedMenuItemIds: ['00000000-0000-4000-8000-000000000999'],
      },
    });
    assert.equal(invalidErr.status, 400);

    // 8. Duplicate addition rejected + below minimumGuestCount rejected
    const dupErr = await apiFetch(baseUrl, '/public/pricing/calculate', {
      method: 'POST',
      body: {
        packageId: stdVeg.id,
        guestCount: 100,
        addedMenuItemIds: [paneer.menuItemId, paneer.menuItemId],
      },
    });
    assert.equal(dupErr.status, 400);
    assert.match(dupErr.json.message, /Duplicate/i);

    const minGuestsErr = await apiFetch(baseUrl, '/public/pricing/calculate', {
      method: 'POST',
      body: {
        packageId: stdVeg.id,
        guestCount: 20, // Standard Veg min is 100
      },
    });
    assert.equal(minGuestsErr.status, 400);
    assert.match(minGuestsErr.json.message, /Minimum guest count/i);

    // 9. Save quotation snapshot + admin mutates package base price later -> saved quote must remain untouched!
    const saveQuote = await apiFetch(baseUrl, '/public/quotations', {
      method: 'POST',
      body: {
        packageId: stdVeg.id,
        guestCount: 120,
        removedDefaultItemIds: [cooler.menuItemId],
        addedMenuItemIds: [paneer.menuItemId],
        customerName: 'Vikramaditya Rao',
        phone: '+91 98480 55443',
        eventType: 'Engagement',
        basePricePerPlate: 10, // Tampered price check on save
        quotation: 10,
      },
    });
    assert.equal(saveQuote.status, 201);
    const savedNumber = saveQuote.json.data.orderNumber;
    assert.equal(saveQuote.json.data.originalSubtotal, 49800);
    assert.equal(saveQuote.json.data.discountAmount, 1494);
    assert.equal(saveQuote.json.data.quotation, 48306);
    assert.equal(saveQuote.json.data.pricingSnapshot.breakdown.finalPricePerPlate, 415);

    // Owner updates Standard Veg price from 380 to 900
    const loginRes = await apiFetch(baseUrl, '/auth/demo-login', {
      method: 'POST',
      body: { email: 'demo@caterflow.local', role: 'owner' },
    });
    const ownerCookie = loginRes.setCookie.split(';')[0];
    const pkgUpdate = await apiFetch(baseUrl, `/packages/${stdVeg.id}`, {
      method: 'PUT',
      cookie: ownerCookie,
      body: { basePricePerPlate: 900 },
    });
    assert.equal(pkgUpdate.status, 200);

    // Retrieve saved quotation receipt -> must STILL show frozen ₹380 base / ₹415 per plate / ₹49,800 subtotal / ₹48,306 total!
    const historicalReceipt = await apiFetch(baseUrl, `/public/quotations/${savedNumber}`);
    assert.equal(historicalReceipt.status, 200);
    assert.equal(historicalReceipt.json.data.quotation, 48306);
    assert.equal(historicalReceipt.json.data.pricingSnapshot.breakdown.basePricePerPlate, 380);
    assert.equal(historicalReceipt.json.data.pricingSnapshot.breakdown.finalPricePerPlate, 415);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    resetDemoState();
    if (savedDemo === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = savedDemo;
  }
});

test('Phase 13 PostgreSQL (DEMO_MODE=false): Custom pricing engine, validation, quotation & order snapshots persist cleanly', async () => {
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
    // Register owner & business
    const reg = await apiFetch(baseUrl, '/auth/register', {
      method: 'POST',
      body: {
        name: 'Kavitha Nair',
        email: 'kavitha@malabarcatering.test',
        password: 'StrongPassword#123',
        businessName: 'Malabar Culinary Co.',
        branchCity: 'Kochi',
      },
    });
    assert.equal(reg.status, 201);
    const ownerCookie = extractAuthCredential(reg);

    // Create dishes: mandatory Veg dish, optional Veg dish, Veg extra with package override, Unavailable dish, Non-Veg dish
    const vegRice = await apiFetch(baseUrl, '/menu', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Ghee Rice Sadya',
        category: 'Rice & Biryani',
        pricePerServing: 120,
        priceAdjustmentPerPlate: 30,
        isVegetarian: true,
        isAvailable: true,
        isCustomerVisible: true,
      },
    });
    const vegPayasam = await apiFetch(baseUrl, '/menu', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Ada Pradhaman',
        category: 'Desserts',
        pricePerServing: 70,
        priceAdjustmentPerPlate: 40,
        isVegetarian: true,
        isAvailable: true,
        isCustomerVisible: true,
      },
    });
    const specialDessert = await apiFetch(baseUrl, '/menu', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Saffron Rasmalai',
        category: 'Desserts',
        pricePerServing: 90,
        priceAdjustmentPerPlate: 50,
        isVegetarian: true,
        isAvailable: true,
        isCustomerVisible: true,
        packagePriceOverrides: { 'Veg Banquet': 30, 'Non-Veg Feast': 45 },
      },
    });
    const chickenRoast = await apiFetch(baseUrl, '/menu', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Kerala Chicken Roast',
        category: 'Starters',
        pricePerServing: 180,
        priceAdjustmentPerPlate: 80,
        isVegetarian: false,
        isAvailable: true,
        isCustomerVisible: true,
      },
    });
    const seasonalUnavailable = await apiFetch(baseUrl, '/menu', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Mango Halwa (Seasonal)',
        category: 'Desserts',
        pricePerServing: 80,
        priceAdjustmentPerPlate: 35,
        isVegetarian: true,
        isAvailable: false,
        isCustomerVisible: true,
      },
    });

    // Create Veg package with base=250, minGuests=50, Ada Pradhaman optional credit=20, Ghee Rice mandatory
    const pkgRes = await apiFetch(baseUrl, '/packages', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Veg Banquet',
        foodCategory: 'Veg Banquet',
        dietaryType: 'veg',
        basePricePerPlate: 250,
        minimumGuestCount: 50,
        minSelectableItems: 1,
        maxSelectableItems: 5,
        items: [
          {
            menuItemId: vegRice.json.data.id,
            isDefault: true,
            isMandatory: true,
            removalCreditPerPlate: 0,
            replaceableGroup: 'rice',
          },
          {
            menuItemId: vegPayasam.json.data.id,
            isDefault: true,
            isMandatory: false,
            removalCreditPerPlate: 20,
            replaceableGroup: 'Desserts',
          },
        ],
      },
    });
    assert.equal(pkgRes.status, 201);
    const pkgId = pkgRes.json.data.id;

    // Calculation matches prompt example math:
    // Base 250 - remove Ada Pradhaman (20 credit) + add Saffron Rasmalai (30 override for Veg Banquet) = 260/plate * 80 guests = 20,800!
    const calcRes = await apiFetch(baseUrl, '/public/pricing/calculate', {
      method: 'POST',
      body: {
        packageId: pkgId,
        guestCount: 80,
        removedDefaultItemIds: [vegPayasam.json.data.id],
        addedMenuItemIds: [specialDessert.json.data.id],
      },
    });
    assert.equal(calcRes.status, 200);
    assert.equal(calcRes.json.data.quote.breakdown.basePricePerPlate, 250);
    assert.equal(calcRes.json.data.quote.breakdown.removedItemsCreditPerPlate, 20);
    assert.equal(calcRes.json.data.quote.breakdown.addedItemsChargePerPlate, 30);
    assert.equal(calcRes.json.data.quote.breakdown.finalPricePerPlate, 260);
    assert.equal(calcRes.json.data.quote.breakdown.subtotal, 20800);

    // Reject unavailable item & Non-Veg item in Veg package
    const unavailRes = await apiFetch(baseUrl, '/public/pricing/calculate', {
      method: 'POST',
      body: {
        packageId: pkgId,
        guestCount: 80,
        addedMenuItemIds: [seasonalUnavailable.json.data.id],
      },
    });
    assert.equal(unavailRes.status, 400);
    assert.match(unavailRes.json.message, /unavailable/i);

    const nonVegErr = await apiFetch(baseUrl, '/public/pricing/calculate', {
      method: 'POST',
      body: {
        packageId: pkgId,
        guestCount: 80,
        addedMenuItemIds: [chickenRoast.json.data.id],
      },
    });
    assert.equal(nonVegErr.status, 400);
    assert.match(nonVegErr.json.message, /Non-Veg/i);

    // Create order through authenticated admin POST /api/orders with tampered quotation (1) ->
    // PostgreSQL order uses authoritative pricing service & freezes quotation at 20,800 + saves pricingSnapshot!
    const orderCreate = await apiFetch(baseUrl, '/orders', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        customerName: 'Nikhil Menon',
        phone: '+91 98950 11223',
        eventType: 'Naming Ceremony',
        eventDate: '2026-12-22',
        eventTime: '12:30',
        venue: 'Marine Drive Hall',
        guestCount: 80,
        mealType: 'Lunch',
        packageId: pkgId,
        menuCustomization: {
          removedDefaultItemIds: [vegPayasam.json.data.id],
          addedMenuItemIds: [specialDessert.json.data.id],
          replacements: [],
        },
        quotation: 1, // tampered quotation ignored!
        advancePayment: 5000,
        orderStatus: 'Confirmed',
      },
    });
    assert.equal(orderCreate.status, 201);
    const createdOrder = orderCreate.json.data;
    assert.equal(createdOrder.quotation, 20800);
    assert.equal(createdOrder.packageId, pkgId);
    assert.equal(createdOrder.packageName, 'Veg Banquet');
    assert.equal(createdOrder.pricingSnapshot.breakdown.finalPricePerPlate, 260);
    assert.equal(createdOrder.pricingSnapshot.breakdown.subtotal, 20800);

    // Mutate package base price later from 250 to 999
    const mutatePkg = await apiFetch(baseUrl, `/packages/${pkgId}`, {
      method: 'PUT',
      cookie: ownerCookie,
      body: { basePricePerPlate: 999 },
    });
    assert.equal(mutatePkg.status, 200);

    // Re-fetch created order -> historical snapshot and quotation remain preserved at 20,800!
    const orderReload = await apiFetch(baseUrl, `/orders/${createdOrder.id}`, {
      cookie: ownerCookie,
    });
    assert.equal(orderReload.status, 200);
    assert.equal(orderReload.json.data.quotation, 20800);
    assert.equal(orderReload.json.data.pricingSnapshot.breakdown.basePricePerPlate, 250);
    assert.equal(orderReload.json.data.pricingSnapshot.breakdown.finalPricePerPlate, 260);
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
