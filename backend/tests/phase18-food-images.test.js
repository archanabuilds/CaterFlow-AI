import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { getDemoState, resetDemoState } from '../src/demo/demoRepository.js';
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

test('Real Food Photographs Demo Mode: zero .svg placeholders, distinct dishes/ingredients, & admin update/remove propagation', async () => {
  const savedDemo = process.env.DEMO_MODE;
  process.env.DEMO_MODE = 'true';
  resetDemoState();

  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  try {
    const state = getDemoState();
    for (const pkg of state.cateringPackages) {
      assert.ok(pkg.imageUrl.startsWith('https://'), `Package ${pkg.name} must use real HTTPS imageUrl`);
      assert.equal(pkg.imageUrl.endsWith('.svg'), false);
    }
    for (const item of state.menuItems) {
      assert.ok(item.imageUrl.startsWith('https://'), `MenuItem ${item.name} must use real HTTPS imageUrl`);
      assert.equal(item.imageUrl.endsWith('.svg'), false);
    }
    for (const rec of state.recipes) {
      assert.ok(rec.imageUrl.startsWith('https://'), `Recipe ${rec.name} must use real HTTPS imageUrl`);
    }
    for (const ing of state.ingredients) {
      assert.ok(ing.imageUrl.startsWith('https://'), `Ingredient ${ing.name} must use real HTTPS imageUrl`);
    }

    // Categories include coverImageUrl from dishes
    const catsRes = await apiFetch(baseUrl, '/public/categories');
    assert.equal(catsRes.status, 200);
    assert.ok(catsRes.json.data.categories.some((c) => c.coverImageUrl?.startsWith('https://')));

    // Login Demo Owner and verify admin image update & removal reflect in customer portal
    const login = await apiFetch(baseUrl, '/auth/demo-login', {
      method: 'POST',
      body: { role: 'owner' },
    });
    assert.equal(login.status, 200);
    const cookie = login.setCookie.split(';')[0];

    // Reject javascript: XSS image URL
    const badMenu = await apiFetch(baseUrl, '/menu/66666666-6666-4666-8666-666666666608', {
      method: 'PUT',
      cookie,
      body: { imageUrl: 'javascript:alert(1)' },
    });
    assert.equal(badMenu.status, 400);

    // Update menu item image URL and confirm public catalogue updates immediately
    const customUrl = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ae/Ras_Malai_2.JPG/960px-Ras_Malai_2.JPG';
    const updMenu = await apiFetch(baseUrl, '/menu/66666666-6666-4666-8666-666666666608', {
      method: 'PUT',
      cookie,
      body: { imageUrl: customUrl },
    });
    assert.equal(updMenu.status, 200);

    const pubMenu = await apiFetch(baseUrl, '/public/catalogue');
    const updatedDish = pubMenu.json.data.items.find((i) => i.id === '66666666-6666-4666-8666-666666666608');
    assert.equal(updatedDish.imageUrl, customUrl);

    // Remove image URL -> reflects as empty '' so UI fallback renders cleanly
    const remMenu = await apiFetch(baseUrl, '/menu/66666666-6666-4666-8666-666666666608', {
      method: 'PUT',
      cookie,
      body: { imageUrl: '' },
    });
    assert.equal(remMenu.status, 200);
    const pubMenuAfterRemove = await apiFetch(baseUrl, '/public/catalogue');
    const clearedDish = pubMenuAfterRemove.json.data.items.find((i) => i.id === '66666666-6666-4666-8666-666666666608');
    assert.equal(clearedDish.imageUrl, '');

    // Update Recipe & Ingredient imageUrl in Demo Mode
    const updRec = await apiFetch(baseUrl, '/recipes/77777777-7777-4777-8777-777777777701', {
      method: 'PUT',
      cookie,
      body: { imageUrl: customUrl },
    });
    assert.equal(updRec.status, 200);
    assert.equal(updRec.json.data.imageUrl, customUrl);

    const updIng = await apiFetch(baseUrl, '/inventory/55555555-5555-4555-8555-555555555504', {
      method: 'PUT',
      cookie,
      body: { imageUrl: '' },
    });
    assert.equal(updIng.status, 200);
    assert.equal(updIng.json.data.imageUrl, '');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (savedDemo === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = savedDemo;
    resetDemoState();
  }
});

test('Real Food Photographs PostgreSQL (DEMO_MODE=false): MenuItem, Package, Recipe, and Ingredient imageUrl persistence', async () => {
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
    const reg = await apiFetch(baseUrl, '/auth/register', {
      method: 'POST',
      body: {
        name: 'Kiran Chef',
        email: 'kiran.img@kitchen.test',
        password: 'StrongPassword#123',
        businessName: 'Heritage Banquets',
        branchCity: 'Vijayawada',
      },
    });
    assert.equal(reg.status, 201);
    const cookie = extractAuthCredential(reg);

    const onionImg = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/8/8f/Red_onions_11.jpg/960px-Red_onions_11.jpg';
    const biryaniImg = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/5/5a/%22Hyderabadi_Dum_Biryani%22.jpg/960px-%22Hyderabadi_Dum_Biryani%22.jpg';
    const feastImg = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/7/7c/Hyderabadi_Chicken_Biryani.jpg/960px-Hyderabadi_Chicken_Biryani.jpg';

    const ing = await apiFetch(baseUrl, '/inventory', {
      method: 'POST',
      cookie,
      body: {
        name: 'Red Onions',
        category: 'Produce',
        currentStock: 50,
        unit: 'kg',
        minimumStock: 10,
        unitCost: 40,
        imageUrl: onionImg,
      },
    });
    assert.equal(ing.status, 201);
    assert.equal(ing.json.data.imageUrl, onionImg);

    const dish = await apiFetch(baseUrl, '/menu', {
      method: 'POST',
      cookie,
      body: {
        name: 'Chicken Dum Biryani',
        category: 'Rice & Biryani',
        pricePerServing: 240,
        isVegetarian: false,
        imageUrl: biryaniImg,
      },
    });
    assert.equal(dish.status, 201);
    assert.equal(dish.json.data.imageUrl, biryaniImg);

    const rec = await apiFetch(baseUrl, '/recipes', {
      method: 'POST',
      cookie,
      body: {
        name: 'Chicken Dum Biryani',
        menuItemId: dish.json.data.id,
        category: 'Main Course',
        baseYield: 100,
        prepInstructions: 'Marinate chicken and layer with parboiled rice.',
        imageUrl: biryaniImg,
        ingredients: [{ ingredientId: ing.json.data.id, name: 'Red Onions', quantity: 5, unit: 'kg' }],
      },
    });
    assert.equal(rec.status, 201);
    assert.equal(rec.json.data.imageUrl, biryaniImg);

    const pkg = await apiFetch(baseUrl, '/packages', {
      method: 'POST',
      cookie,
      body: {
        name: 'Royal Non-Veg Package',
        foodCategory: 'Standard Non-Veg',
        dietaryType: 'non_veg',
        basePricePerPlate: 500,
        minimumGuestCount: 50,
        imageUrl: feastImg,
        items: [{ menuItemId: dish.json.data.id, isDefault: true, isMandatory: true }],
      },
    });
    assert.equal(pkg.status, 201);
    assert.equal(pkg.json.data.imageUrl, feastImg);

    // Public endpoints reflect saved real photographs
    const pubPkgs = await apiFetch(baseUrl, '/public/packages');
    assert.equal(pubPkgs.status, 200);
    assert.equal(pubPkgs.json.data.packages[0].imageUrl, feastImg);
    assert.equal(pubPkgs.json.data.packages[0].defaultItems[0].imageUrl, biryaniImg);

    // Admin clears package photo -> public portal reflects '' cleanly
    const clrPkg = await apiFetch(baseUrl, `/packages/${pkg.json.data.id}`, {
      method: 'PUT',
      cookie,
      body: { imageUrl: '' },
    });
    assert.equal(clrPkg.status, 200);
    const pubPkgs2 = await apiFetch(baseUrl, '/public/packages');
    assert.equal(pubPkgs2.json.data.packages[0].imageUrl, '');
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
