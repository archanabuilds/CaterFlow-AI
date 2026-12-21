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

const FORBIDDEN_INTERNAL_KEYS = new Set([
  'recipeId',
  'recipe',
  'estimatedBatchCost',
  'unitCost',
  'unitCostSnapshot',
  'ingredients',
  'supplier',
  'supplierId',
  'staff',
  'gstin',
  'passwordHash',
]);

function assertNoInternalKeys(value, pathLabel = 'root') {
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoInternalKeys(item, `${pathLabel}[${idx}]`));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, val] of Object.entries(value)) {
      assert.equal(
        FORBIDDEN_INTERNAL_KEYS.has(key),
        false,
        `Forbidden internal key "${key}" leaked in public response at ${pathLabel}`
      );
      assertNoInternalKeys(val, `${pathLabel}.${key}`);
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

test('Phase 12 Customer Portal & Packages work in DEMO_MODE=true without database leaks', async () => {
  const savedDemo = process.env.DEMO_MODE;
  process.env.DEMO_MODE = 'true';
  resetDemoState();

  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  try {
    // 1. Public business info, packages, categories, catalogue without authentication
    const bizRes = await apiFetch(baseUrl, '/public/business');
    assert.equal(bizRes.status, 200);
    assert.equal(bizRes.json.data.isDemo, true);
    assert.ok(bizRes.json.data.business.name);
    assertNoInternalKeys(bizRes.json.data, 'demo.business');

    const pkgRes = await apiFetch(baseUrl, '/public/packages');
    assert.equal(pkgRes.status, 200);
    assert.equal(pkgRes.json.data.isDemo, true);
    assert.ok(pkgRes.json.data.packages.length >= 4);
    assertNoInternalKeys(pkgRes.json.data, 'demo.packages');

    // Ensure inactive demo package is excluded from public packages
    assert.equal(
      pkgRes.json.data.packages.some((p) => p.isActive === false),
      false
    );

    const catRes = await apiFetch(baseUrl, '/public/catalogue');
    assert.equal(catRes.status, 200);
    assert.ok(Array.isArray(catRes.json.data.categories));
    assert.ok(Array.isArray(catRes.json.data.grouped));
    assert.ok(catRes.json.data.items.length >= 10);
    assertNoInternalKeys(catRes.json.data, 'demo.catalogue');

    // Hidden demo item must NOT appear in public catalogue
    assert.equal(
      catRes.json.data.items.some((i) => /Chef Tasting Test/i.test(i.name)),
      false
    );

    // Veg dietary filter only returns vegetarian dishes
    const vegOnlyRes = await apiFetch(baseUrl, '/public/catalogue?dietary=veg');
    assert.equal(vegOnlyRes.status, 200);
    assert.ok(vegOnlyRes.json.data.items.length > 0);
    assert.ok(vegOnlyRes.json.data.items.every((i) => i.isVegetarian === true));

    // 2. Protected admin routes require auth
    const unauthPkg = await apiFetch(baseUrl, '/packages');
    assert.equal(unauthPkg.status, 401);

    // 3. Demo owner login & manage packages + visibility + categories
    const loginRes = await apiFetch(baseUrl, '/auth/demo-login', {
      method: 'POST',
      body: { email: 'demo@caterflow.local', role: 'owner' },
    });
    assert.equal(loginRes.status, 200);
    const ownerCookie = loginRes.setCookie.split(';')[0];

    const firstDishId = catRes.json.data.items[0].id;
    const newPkgRes = await apiFetch(baseUrl, '/packages', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Jain Royal Satvik Feast',
        foodCategory: 'Custom Package',
        dietaryType: 'veg',
        basePricePerPlate: 620,
        minimumGuestCount: 75,
        description: 'Pure Jain feast with zero onion & garlic.',
        items: [{ menuItemId: firstDishId, isDefault: true, additionalPricePerPlate: 0 }],
      },
    });
    assert.equal(newPkgRes.status, 201);
    const createdPkgId = newPkgRes.json.data.id;

    // Newly created package appears immediately on /public/packages
    const afterCreatePublic = await apiFetch(baseUrl, '/public/packages');
    assert.equal(
      afterCreatePublic.json.data.packages.some((p) => p.id === createdPkgId),
      true
    );

    // Deactivate package -> disappears immediately from public storefront
    const deactivateRes = await apiFetch(baseUrl, `/packages/${createdPkgId}/status`, {
      method: 'PATCH',
      cookie: ownerCookie,
      body: { isActive: false },
    });
    assert.equal(deactivateRes.status, 200);
    const afterDeactivatePublic = await apiFetch(baseUrl, '/public/packages');
    assert.equal(
      afterDeactivatePublic.json.data.packages.some((p) => p.id === createdPkgId),
      false
    );

    // Hide a dish -> disappears from /public/catalogue
    const hideDishRes = await apiFetch(baseUrl, `/menu/${firstDishId}/visibility`, {
      method: 'PATCH',
      cookie: ownerCookie,
      body: { isCustomerVisible: false },
    });
    assert.equal(hideDishRes.status, 200);
    const afterHideCat = await apiFetch(baseUrl, '/public/catalogue');
    assert.equal(
      afterHideCat.json.data.items.some((i) => i.id === firstDishId),
      false
    );

    // Custom category update -> exposed cleanly on /public/categories
    const catUpdateRes = await apiFetch(baseUrl, '/menu/categories', {
      method: 'PUT',
      cookie: ownerCookie,
      body: { categories: ['Welcome Drinks', 'Chaat Live Counters', 'Desserts'] },
    });
    assert.equal(catUpdateRes.status, 200);
    assert.ok(catUpdateRes.json.data.categories.includes('Chaat Live Counters'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    resetDemoState();
    if (savedDemo === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = savedDemo;
  }
});

test('Phase 12 Customer Portal & Packages persist cleanly in PostgreSQL (DEMO_MODE=false)', async () => {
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
    // Register owner + business in clean Postgres DB
    const regRes = await apiFetch(baseUrl, '/auth/register', {
      method: 'POST',
      body: {
        name: 'Asha Mehta',
        email: 'asha@saffronevents.test',
        password: 'StrongPassword#123',
        businessName: 'Saffron Heritage Caterers',
        branchCity: 'Jaipur',
      },
    });
    assert.equal(regRes.status, 201);
    const ownerCookie = extractAuthCredential(regRes);

    // Create kitchen_staff account to verify RBAC restrictions
    const staffRes = await apiFetch(baseUrl, '/business/staff', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Kitchen Cook',
        email: 'cook@saffronevents.test',
        password: 'CookPassword#123',
        role: 'kitchen_staff',
      },
    });
    assert.equal(staffRes.status, 201);
    const staffLogin = await apiFetch(baseUrl, '/auth/login', {
      method: 'POST',
      body: { email: 'cook@saffronevents.test', password: 'CookPassword#123' },
    });
    const staffCookie = extractAuthCredential(staffLogin);

    // Kitchen staff cannot create catering packages (403)
    const forbiddenPkg = await apiFetch(baseUrl, '/packages', {
      method: 'POST',
      cookie: staffCookie,
      body: {
        name: 'Unauthorized Pkg',
        foodCategory: 'Standard Veg',
        dietaryType: 'veg',
        basePricePerPlate: 300,
        minimumGuestCount: 25,
      },
    });
    assert.equal(forbiddenPkg.status, 403);

    // Owner creates visible + hidden menu dishes
    const visibleDish = await apiFetch(baseUrl, '/menu', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Dal Baati Churma Platter',
        category: 'Main Course',
        pricePerServing: 220,
        priceAdjustmentPerPlate: 45,
        isVegetarian: true,
        isCustomerVisible: true,
        imageUrl: '/images/food/curry.svg',
        eligiblePackageCategories: ['Premium Veg'],
      },
    });
    assert.equal(visibleDish.status, 201);

    const hiddenDish = await apiFetch(baseUrl, '/menu', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Internal Prep Test',
        category: 'Main Course',
        pricePerServing: 50,
        isVegetarian: true,
        isCustomerVisible: false,
      },
    });
    assert.equal(hiddenDish.status, 201);

    // Owner creates active package + links visible dish
    const pkgCreate = await apiFetch(baseUrl, '/packages', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Premium Veg',
        foodCategory: 'Premium Veg',
        dietaryType: 'veg',
        basePricePerPlate: 680,
        minimumGuestCount: 100,
        imageUrl: '/images/food/veg-feast.svg',
        description: 'Royal Rajasthani vegetarian feast.',
        items: [
          {
            menuItemId: visibleDish.json.data.id,
            isDefault: true,
            additionalPricePerPlate: 0,
          },
        ],
      },
    });
    assert.equal(pkgCreate.status, 201);
    const createdPkgId = pkgCreate.json.data.id;

    // Public endpoints reflect persisted DB data with isDemo: false
    const pubPackages = await apiFetch(baseUrl, '/public/packages');
    assert.equal(pubPackages.status, 200);
    assert.equal(pubPackages.json.data.isDemo, false);
    assert.equal(pubPackages.json.data.business.name, 'Saffron Heritage Caterers');
    assert.equal(pubPackages.json.data.packages.length, 1);
    assert.equal(pubPackages.json.data.packages[0].basePricePerPlate, 680);
    assert.equal(pubPackages.json.data.packages[0].defaultItemsCount, 1);
    assertNoInternalKeys(pubPackages.json.data, 'pg.public.packages');

    const pubCatalogue = await apiFetch(baseUrl, '/public/catalogue');
    assert.equal(pubCatalogue.status, 200);
    assert.equal(pubCatalogue.json.data.items.length, 1);
    assert.equal(pubCatalogue.json.data.items[0].name, 'Dal Baati Churma Platter');
    assertNoInternalKeys(pubCatalogue.json.data, 'pg.public.catalogue');

    // Public package detail returns package + eligible items
    const pubPkgDetail = await apiFetch(baseUrl, `/public/packages/${createdPkgId}`);
    assert.equal(pubPkgDetail.status, 200);
    assert.equal(pubPkgDetail.json.data.package.defaultItems[0].name, 'Dal Baati Churma Platter');
    assertNoInternalKeys(pubPkgDetail.json.data, 'pg.public.package.detail');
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
