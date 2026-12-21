import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase, getDatabaseStatus } from '../src/config/db.js';
import { startTestPostgres } from './pgTestHarness.js';
import {
  buildAuthHeader,
  createSupabaseAuthMock,
  extractAuthCredential,
} from './supabaseTestMock.js';

let pgHarness;
let server;
let baseUrl;
let savedDemoMode;
let savedSupaUrl;
let savedSupaPub;
let savedSupaSec;
let supabaseMock;

before(async () => {
  savedDemoMode = process.env.DEMO_MODE;
  savedSupaUrl = process.env.SUPABASE_URL;
  savedSupaPub = process.env.SUPABASE_PUBLISHABLE_KEY;
  savedSupaSec = process.env.SUPABASE_SECRET_KEY;
  process.env.DEMO_MODE = 'false';
  process.env.ALLOW_OWNER_SIGNUP = 'true';
  supabaseMock = createSupabaseAuthMock().install();
  pgHarness = await startTestPostgres();
  process.env.DATABASE_URL = pgHarness.databaseUrl;
  process.env.DIRECT_URL = pgHarness.databaseUrl;

  const connected = await connectDatabase();
  assert.equal(connected, true);

  const app = createApp();
  server = app.listen(0);
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}/api`;
});

after(async () => {
  supabaseMock?.uninstall();
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await disconnectDatabase();
  if (pgHarness) {
    await pgHarness.stop();
  }
  if (savedDemoMode === undefined) delete process.env.DEMO_MODE;
  else process.env.DEMO_MODE = savedDemoMode;
  if (savedSupaUrl === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = savedSupaUrl;
  if (savedSupaPub === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY;
  else process.env.SUPABASE_PUBLISHABLE_KEY = savedSupaPub;
  if (savedSupaSec === undefined) delete process.env.SUPABASE_SECRET_KEY;
  else process.env.SUPABASE_SECRET_KEY = savedSupaSec;
});

async function apiFetch(path, { method = 'GET', cookie = '', token = '', body = undefined } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...buildAuthHeader(cookie),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const setCookie = res.headers.get('set-cookie') || '';
  const data = await res.json();
  return { status: res.status, data, setCookie };
}

test('PostgreSQL is connected and health endpoint reports connected', async () => {
  assert.equal(getDatabaseStatus(), 'connected');
  const { status, data } = await apiFetch('/health');
  assert.equal(status, 200);
  assert.equal(data.database, 'connected');
});

test('Controlled owner signup enforces OWNER_REGISTRATION_KEY when configured', async () => {
  process.env.OWNER_REGISTRATION_KEY = 'RAJAHMUNDRY-SETUP-2026';

  const denied = await apiFetch('/auth/register', {
    method: 'POST',
    body: {
      businessName: 'Blocked Catering',
      name: 'Stranger',
      email: 'blocked@example.com',
      password: 'password123',
      registrationKey: 'WRONG-KEY',
    },
  });
  assert.equal(denied.status, 403);
  assert.equal(denied.data.code, 'INVALID_REGISTRATION_KEY');

  delete process.env.OWNER_REGISTRATION_KEY;
});

test('All 4 roles, Supabase Auth sessions, staff invitations, cross-tenant blocks, and expired sessions work', async () => {
  // 1. Register Owner A (Business A) via Supabase Auth
  const regOwnerA = await apiFetch('/auth/register', {
    method: 'POST',
    body: {
      businessName: 'Annapurna Catering',
      name: 'Owner A',
      email: 'ownerA@annapurna.in',
      password: 'password123',
      role: 'kitchen_staff', // client-supplied role must be ignored for owner registration
    },
  });
  assert.equal(regOwnerA.status, 201, JSON.stringify(regOwnerA.data));
  assert.equal(regOwnerA.data.data.user.role, 'owner');
  assert.ok(regOwnerA.data.data.user.supabaseUserId);
  assert.ok(regOwnerA.data.data.session?.access_token);
  const ownerACookie = extractAuthCredential(regOwnerA);
  assert.ok(ownerACookie.startsWith('Bearer '));

  // Verify /auth/me works with Bearer Supabase token
  const meOwner = await apiFetch('/auth/me', { cookie: ownerACookie });
  assert.equal(meOwner.status, 200);
  assert.equal(meOwner.data.data.user.email, 'ownera@annapurna.in');

  // Verify /api/auth/config never exposes SUPABASE_SECRET_KEY
  process.env.SUPABASE_URL = 'https://example-ref.supabase.co';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test_key';
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_never_expose';
  const cfgRes = await apiFetch('/auth/config');
  assert.equal(cfgRes.status, 200);
  assert.equal(JSON.stringify(cfgRes.data).includes('sb_secret_never_expose'), false);
  assert.equal(cfgRes.data.data.supabasePublishableKey, 'sb_publishable_test_key');

  // 2. Register Owner B (Business B)
  const regOwnerB = await apiFetch('/auth/register', {
    method: 'POST',
    body: {
      businessName: 'Godavari Spice Catering',
      name: 'Owner B',
      email: 'ownerB@godavari.in',
      password: 'password123',
    },
  });
  assert.equal(regOwnerB.status, 201);
  const ownerBCookie = extractAuthCredential(regOwnerB);

  // 3. Owner A creates Manager & Kitchen Staff directly, and invites Inventory Staff
  const mgrCreate = await apiFetch('/business/staff', {
    method: 'POST',
    cookie: ownerACookie,
    body: {
      name: 'Manager Ravi',
      email: 'manager@annapurna.in',
      password: 'password123',
      role: 'manager',
    },
  });
  assert.equal(mgrCreate.status, 201);

  const kitchenCreate = await apiFetch('/business/staff', {
    method: 'POST',
    cookie: ownerACookie,
    body: {
      name: 'Chef Srinivas',
      email: 'chef@annapurna.in',
      password: 'password123',
      role: 'kitchen_staff',
    },
  });
  assert.equal(kitchenCreate.status, 201);
  const chefId = kitchenCreate.data.data.id;

  const kitchen2Create = await apiFetch('/business/staff', {
    method: 'POST',
    cookie: ownerACookie,
    body: {
      name: 'Cook Lakshmi',
      email: 'lakshmi@annapurna.in',
      password: 'password123',
      role: 'kitchen_staff',
    },
  });
  assert.equal(kitchen2Create.status, 201);
  const lakshmiId = kitchen2Create.data.data.id;

  const inviteRes = await apiFetch('/business/invitations', {
    method: 'POST',
    cookie: ownerACookie,
    body: {
      name: 'Storekeeper Kiran',
      email: 'kiran@annapurna.in',
      role: 'inventory_staff',
    },
  });
  assert.equal(inviteRes.status, 201);
  const inviteToken = inviteRes.data.data.inviteToken;
  assert.ok(inviteToken);

  // Inventory staff accepts invitation -> gets HttpOnly cookie
  const acceptRes = await apiFetch('/auth/accept-invite', {
    method: 'POST',
    body: { token: inviteToken, password: 'password123' },
  });
  assert.equal(acceptRes.status, 201);
  assert.equal(acceptRes.data.data.user.role, 'inventory_staff');
  const invCookie = extractAuthCredential(acceptRes);

  // Login Manager & Kitchen Staff
  const mgrLogin = await apiFetch('/auth/login', {
    method: 'POST',
    body: { email: 'manager@annapurna.in', password: 'password123' },
  });
  const mgrCookie = extractAuthCredential(mgrLogin);

  const chefLogin = await apiFetch('/auth/login', {
    method: 'POST',
    body: { email: 'chef@annapurna.in', password: 'password123' },
  });
  const chefCookie = extractAuthCredential(chefLogin);

  // 4. Test Manager permissions vs Owner-only blocks
  // Manager CAN create orders, recipes, tasks, view reports
  const orderRes = await apiFetch('/orders', {
    method: 'POST',
    cookie: mgrCookie,
    body: {
      customerName: 'Venkata Rao',
      phone: '+91 98481 22340',
      eventType: 'Wedding Reception',
      eventDate: '2026-12-06',
      eventTime: '19:30',
      venue: 'River Bay Hall',
      guestCount: 500,
      mealType: 'Dinner',
      selectedMenu: [{ name: 'Chicken Dum Biryani' }],
      quotation: 250000,
      advancePayment: 100000,
      paymentStatus: 'partial',
      orderStatus: 'Confirmed',
    },
  });
  assert.equal(orderRes.status, 201, JSON.stringify(orderRes.data));

  const recipeRes = await apiFetch('/recipes', {
    method: 'POST',
    cookie: mgrCookie,
    body: {
      name: 'Pulihora',
      baseYield: 100,
      servingUnit: 'plates',
      prepTimeMinutes: 45,
      prepInstructions: 'Cook rice and temper tamarind.',
      ingredients: [{ name: 'Rice', quantity: 12, unit: 'kg', unitCostSnapshot: 62 }],
    },
  });
  assert.equal(recipeRes.status, 201, JSON.stringify(recipeRes.data));

  // Manager CANNOT edit Business Settings or invite/create staff
  const mgrEditBiz = await apiFetch('/business', {
    method: 'PUT',
    cookie: mgrCookie,
    body: { name: 'Hijacked Name' },
  });
  assert.equal(mgrEditBiz.status, 403);

  const mgrCreateStaff = await apiFetch('/business/staff', {
    method: 'POST',
    cookie: mgrCookie,
    body: { name: 'X', email: 'x@a.in', password: 'password123', role: 'kitchen_staff' },
  });
  assert.equal(mgrCreateStaff.status, 403);

  // 5. Test Inventory Staff permissions & unauthorized purchase approval block
  const supRes = await apiFetch('/suppliers', {
    method: 'POST',
    cookie: invCookie,
    body: { name: 'Sri Lakshmi Mart', category: 'Grains', phone: '+91 98482 11220' },
  });
  assert.equal(supRes.status, 201);

  const ingRes = await apiFetch('/inventory', {
    method: 'POST',
    cookie: invCookie,
    body: {
      businessId: regOwnerB.data.data.business.id, // Attempted tenant spoof must be ignored
      name: 'Basmati Rice',
      category: 'Grains',
      currentStock: 20,
      unit: 'kg',
      minimumStock: 30,
      unitCost: 115,
      supplierName: 'Sri Lakshmi Mart',
    },
  });
  assert.equal(ingRes.status, 201);
  assert.equal(ingRes.data.data.businessId, regOwnerA.data.data.business.id);

  // Inventory staff prepares Purchase Request
  const prRes = await apiFetch('/purchases', {
    method: 'POST',
    cookie: invCookie,
    body: {
      supplierId: supRes.data.data.id,
      neededByDate: '2026-12-05',
      items: [{ ingredientId: ingRes.data.data.id, quantity: 50 }],
    },
  });
  assert.equal(prRes.status, 201);

  // Neither Inventory Staff NOR Manager can approve purchases (Owner ONLY!)
  const invApprove = await apiFetch(`/purchases/${prRes.data.data.id}/approval`, {
    method: 'PATCH',
    cookie: invCookie,
    body: { approvalStatus: 'Approved' },
  });
  assert.equal(invApprove.status, 403);

  const mgrApprove = await apiFetch(`/purchases/${prRes.data.data.id}/approval`, {
    method: 'PATCH',
    cookie: mgrCookie,
    body: { approvalStatus: 'Approved' },
  });
  assert.equal(mgrApprove.status, 403);

  // Owner approves -> Inventory Staff records receipt -> stock becomes 70
  const ownerApprove = await apiFetch(`/purchases/${prRes.data.data.id}/approval`, {
    method: 'PATCH',
    cookie: ownerACookie,
    body: { approvalStatus: 'Approved' },
  });
  assert.equal(ownerApprove.status, 200);

  const invReceive = await apiFetch(`/purchases/${prRes.data.data.id}/receive`, {
    method: 'POST',
    cookie: invCookie,
    body: { syncInventory: true },
  });
  assert.equal(invReceive.status, 200);

  // Inventory staff is denied Orders, Reports, Tasks
  assert.equal((await apiFetch('/orders', { cookie: invCookie })).status, 403);
  assert.equal((await apiFetch('/reports/summary', { cookie: invCookie })).status, 403);
  assert.equal((await apiFetch('/tasks', { cookie: invCookie })).status, 403);

  // 6. Test Kitchen Staff permissions & URL/ID tampering prevention
  const chefTask = await apiFetch('/tasks', {
    method: 'POST',
    cookie: mgrCookie,
    body: {
      title: 'Prep Biryani Marinade',
      assignedTo: chefId,
      assignedToName: 'Chef Srinivas',
      priority: 'high',
      deadline: '2026-12-05T10:00:00Z',
    },
  });
  assert.equal(chefTask.status, 201);

  const lakshmiTask = await apiFetch('/tasks', {
    method: 'POST',
    cookie: mgrCookie,
    body: {
      title: 'Prep Pootharekulu Sheets',
      assignedTo: lakshmiId,
      assignedToName: 'Cook Lakshmi',
      priority: 'medium',
      deadline: '2026-12-05T11:00:00Z',
    },
  });
  assert.equal(lakshmiTask.status, 201);

  // Kitchen Staff sees ONLY tasks assigned to them
  const chefList = await apiFetch('/tasks', { cookie: chefCookie });
  assert.equal(chefList.status, 200);
  assert.equal(chefList.data.data.length, 1);
  assert.equal(chefList.data.data[0].id, chefTask.data.data.id);

  // Kitchen Staff CAN update their own task
  const chefUpdateOwn = await apiFetch(`/tasks/${chefTask.data.data.id}/status`, {
    method: 'PATCH',
    cookie: chefCookie,
    body: { status: 'in_progress' },
  });
  assert.equal(chefUpdateOwn.status, 200);

  // Kitchen Staff CANNOT update another staff member's task by swapping the ID in URL!
  const chefTamperTask = await apiFetch(`/tasks/${lakshmiTask.data.data.id}/status`, {
    method: 'PATCH',
    cookie: chefCookie,
    body: { status: 'completed' },
  });
  assert.equal(chefTamperTask.status, 403);

  // Kitchen Staff CAN read recipes & events, CANNOT mutate recipes or access orders/inventory/reports
  assert.equal((await apiFetch('/recipes', { cookie: chefCookie })).status, 200);
  assert.equal((await apiFetch('/events', { cookie: chefCookie })).status, 200);
  assert.equal((await apiFetch('/orders', { cookie: chefCookie })).status, 403);
  assert.equal((await apiFetch('/inventory', { cookie: chefCookie })).status, 403);
  assert.equal((await apiFetch('/reports/summary', { cookie: chefCookie })).status, 403);

  // 7. Cross-business isolation: Owner B CANNOT view or mutate Owner A's order/recipe/inventory by ID
  assert.equal((await apiFetch(`/orders/${orderRes.data.data.id}`, { cookie: ownerBCookie })).status, 404);
  assert.equal((await apiFetch(`/recipes/${recipeRes.data.data.id}`, { cookie: ownerBCookie })).status, 404);
  assert.equal((await apiFetch('/inventory', { cookie: ownerBCookie })).data.data.length, 0);

  // 8. Logout revokes session & Expired token returns 401 TOKEN_EXPIRED
  const logoutRes = await apiFetch('/auth/logout', { method: 'POST', cookie: ownerACookie });
  assert.equal(logoutRes.status, 200);
  const afterLogoutMe = await apiFetch('/auth/me', { cookie: ownerACookie });
  assert.equal(afterLogoutMe.status, 401);

  const expiredToken = supabaseMock.issueExpiredTokenForEmail(regOwnerA.data.data.user.email);
  const expiredRes = await apiFetch('/auth/me', { token: expiredToken });
  assert.equal(expiredRes.status, 401);
  assert.equal(expiredRes.data.code, 'TOKEN_EXPIRED');
});

test('Phase 6: Menu, Recipes approval gate, Order transitions, and Ingredient Calculation Engine', async () => {
  const reg = await apiFetch('/auth/register', {
    method: 'POST',
    body: {
      businessName: 'Phase 6 Kitchen',
      name: 'Chef Owner',
      email: 'phase6@annapurna.in',
      password: 'password123',
    },
  });
  assert.equal(reg.status, 201);
  const cookie = extractAuthCredential(reg);

  // 1. Create two Menu Items and archive/search test
  const dish1 = await apiFetch('/menu', {
    method: 'POST',
    cookie,
    body: {
      name: 'Godavari Chicken Biryani',
      category: 'Main Course',
      pricePerServing: 260,
      servingRuleRatio: 1,
    },
  });
  assert.equal(dish1.status, 201);

  const dish2 = await apiFetch('/menu', {
    method: 'POST',
    cookie,
    body: {
      name: 'Bellam Pootharekulu',
      category: 'Dessert',
      pricePerServing: 60,
      servingRuleRatio: 1,
    },
  });
  assert.equal(dish2.status, 201);

  const dish3 = await apiFetch('/menu', {
    method: 'POST',
    cookie,
    body: { name: 'Seasonal Mango Rasam', category: 'Accompaniment', pricePerServing: 40 },
  });
  assert.equal(dish3.status, 201);
  await apiFetch(`/menu/${dish3.data.data.id}/archive`, {
    method: 'PATCH',
    cookie,
    body: { isArchived: true },
  });

  const searchMenu = await apiFetch('/menu?search=Biryani', { cookie });
  assert.equal(searchMenu.status, 200);
  assert.equal(searchMenu.data.data.length, 1);

  // 2. Add Recipes (initially unapproved 'draft' and 'pending_approval')
  const rec1 = await apiFetch('/recipes', {
    method: 'POST',
    cookie,
    body: {
      menuItemId: dish1.data.data.id,
      name: 'Godavari Chicken Biryani',
      baseYield: 100,
      servingUnit: 'plates',
      prepTimeMinutes: 120,
      allergens: ['Dairy'],
      prepInstructions: 'Layer marinated chicken and 70% cooked basmati rice on dum.',
      approvalStatus: 'draft',
      ingredients: [
        { name: 'Basmati Rice', quantity: 14, unit: 'kg', unitCostSnapshot: 115 },
        { name: 'Cow Ghee', quantity: 1.5, unit: 'kg', unitCostSnapshot: 620 },
      ],
    },
  });
  assert.equal(rec1.status, 201);

  const rec2 = await apiFetch('/recipes', {
    method: 'POST',
    cookie,
    body: {
      menuItemId: dish2.data.data.id,
      name: 'Bellam Pootharekulu',
      baseYield: 100,
      servingUnit: 'pcs',
      prepTimeMinutes: 90,
      allergens: ['Dairy', 'Tree Nuts'],
      prepInstructions: 'Brush rice starch sheets with ghee and fold with jaggery.',
      approvalStatus: 'pending_approval',
      ingredients: [
        { name: 'Cow Ghee', quantity: 500, unit: 'g', unitCostSnapshot: 0.62 },
        { name: 'Powdered Jaggery', quantity: 3, unit: 'kg', unitCostSnapshot: 85 },
      ],
    },
  });
  assert.equal(rec2.status, 201);

  // 3. Create Order in Enquiry status and validate transitions + payments
  const orderRes = await apiFetch('/orders', {
    method: 'POST',
    cookie,
    body: {
      customerName: 'Ramesh Babu',
      phone: '+91 98480 55443',
      eventType: 'Wedding Dinner',
      eventDate: '2026-12-14',
      eventTime: '19:30',
      venue: 'Godavari Convention, Rajahmundry',
      guestCount: 250,
      mealType: 'Dinner',
      selectedMenu: [
        { menuItemId: dish1.data.data.id, name: 'Godavari Chicken Biryani', servingFactor: 1 },
        { menuItemId: dish2.data.data.id, name: 'Bellam Pootharekulu', servingFactor: 1 },
      ],
      quotation: 80000,
      advancePayment: 0,
      orderStatus: 'Enquiry',
    },
  });
  assert.equal(orderRes.status, 201);
  const orderId = orderRes.data.data.id;

  // Invalid transition Enquiry -> Completed must fail
  const invalidTransition = await apiFetch(`/orders/${orderId}/status`, {
    method: 'PATCH',
    cookie,
    body: { orderStatus: 'Completed' },
  });
  assert.equal(invalidTransition.status, 400);
  assert.equal(invalidTransition.data.code, 'INVALID_STATUS_TRANSITION');

  // Valid transitions Enquiry -> Quotation -> Confirmed
  assert.equal(
    (
      await apiFetch(`/orders/${orderId}/status`, {
        method: 'PATCH',
        cookie,
        body: { orderStatus: 'Quotation' },
      })
    ).status,
    200
  );
  assert.equal(
    (
      await apiFetch(`/orders/${orderId}/status`, {
        method: 'PATCH',
        cookie,
        body: { orderStatus: 'Confirmed' },
      })
    ).status,
    200
  );

  // Payment update computes partial -> paid
  const payRes = await apiFetch(`/orders/${orderId}/payment`, {
    method: 'PATCH',
    cookie,
    body: { advancePayment: 40000 },
  });
  assert.equal(payRes.status, 200);
  assert.equal(payRes.data.data.paymentStatus, 'partial');

  // 4. Calculation fails cleanly when recipes are not approved
  const unapprovedCalc = await apiFetch(`/orders/${orderId}/calculate-ingredients`, {
    method: 'POST',
    cookie,
    body: {},
  });
  assert.equal(unapprovedCalc.status, 422);
  assert.equal(unapprovedCalc.data.code, 'RECIPE_INPUT_REQUIRED');
  assert.equal(unapprovedCalc.data.details.unapprovedRecipes.length, 2);

  // 5. Approve both recipes and run deterministic calculation for 250 guests (2.5x scale)
  await apiFetch(`/recipes/${rec1.data.data.id}/approval`, {
    method: 'PATCH',
    cookie,
    body: { approvalStatus: 'approved' },
  });
  await apiFetch(`/recipes/${rec2.data.data.id}/approval`, {
    method: 'PATCH',
    cookie,
    body: { approvalStatus: 'approved' },
  });

  const calcRes = await apiFetch(`/orders/${orderId}/calculate-ingredients`, {
    method: 'POST',
    cookie,
    body: {},
  });
  assert.equal(calcRes.status, 200, JSON.stringify(calcRes.data));
  const ingredients = calcRes.data.data.ingredients;

  // Cow Ghee: (1.5 kg * 2.5 = 3.75 kg) + (500 g * 2.5 = 1250 g = 1.25 kg) => 5 kg!
  const ghee = ingredients.find((i) => i.name === 'Cow Ghee');
  assert.equal(ghee.requiredQuantity, 5);
  assert.equal(ghee.unit, 'kg');

  // Basmati Rice: 14 kg * 2.5 => 35 kg
  const rice = ingredients.find((i) => i.name === 'Basmati Rice');
  assert.equal(rice.requiredQuantity, 35);
  assert.equal(rice.unit, 'kg');

  // Powdered Jaggery: 3 kg * 2.5 => 7.5 kg
  const jaggery = ingredients.find((i) => i.name === 'Powdered Jaggery');
  assert.equal(jaggery.requiredQuantity, 7.5);
  assert.equal(jaggery.unit, 'kg');
});

test('Phase 7: Order requirements -> inventory check -> shortage -> PR -> approval -> partial & full goods receipt -> updated inventory', async () => {
  const reg = await apiFetch('/auth/register', {
    method: 'POST',
    body: {
      businessName: 'Phase 7 Automation',
      name: 'Owner P7',
      email: 'phase7@annapurna.in',
      password: 'password123',
    },
  });
  assert.equal(reg.status, 201);
  const cookie = extractAuthCredential(reg);

  // Setup supplier and ingredients
  const sup = await apiFetch('/suppliers', {
    method: 'POST',
    cookie,
    body: { name: 'Godavari Wholesale', category: 'Grains & Dairy', phone: '+91 98480 99887' },
  });
  assert.equal(sup.status, 201);

  const riceIng = await apiFetch('/inventory', {
    method: 'POST',
    cookie,
    body: {
      name: 'Basmati Rice',
      category: 'Grains & Rice',
      currentStock: 10,
      unit: 'kg',
      minimumStock: 20,
      unitCost: 115,
      supplierName: 'Godavari Wholesale',
    },
  });
  assert.equal(riceIng.status, 201);

  const gheeIng = await apiFetch('/inventory', {
    method: 'POST',
    cookie,
    body: {
      name: 'Cow Ghee',
      category: 'Dairy & Oils',
      currentStock: 10,
      unit: 'kg',
      minimumStock: 5,
      unitCost: 620,
      supplierName: 'Godavari Wholesale',
    },
  });
  assert.equal(gheeIng.status, 201);

  // Guard: Silent stock overwrite via PUT must be blocked
  const silentOverwrite = await apiFetch(`/inventory/${riceIng.data.data.id}`, {
    method: 'PUT',
    cookie,
    body: { currentStock: 999 },
  });
  assert.equal(silentOverwrite.status, 400);
  assert.equal(silentOverwrite.data.code, 'SILENT_STOCK_OVERWRITE_BLOCKED');

  // Guard: Incompatible unit adjustment must be rejected
  const badUnit = await apiFetch(`/inventory/${riceIng.data.data.id}/adjust`, {
    method: 'POST',
    cookie,
    body: { type: 'addition', quantity: 5, unit: 'L', reason: 'Bad unit check' },
  });
  assert.equal(badUnit.status, 400);
  assert.equal(badUnit.data.code, 'INCOMPATIBLE_UNITS');

  // Compatible unit adjustment (500 g -> +0.5 kg => 10.5 kg) & wastage (-0.5 kg => 10 kg)
  const compatAdd = await apiFetch(`/inventory/${riceIng.data.data.id}/adjust`, {
    method: 'POST',
    cookie,
    body: {
      type: 'addition',
      quantity: 500,
      unit: 'g',
      reason: 'Small bag addition',
      idempotencyKey: 'tx-compat-1',
    },
  });
  assert.equal(compatAdd.status, 200);
  assert.equal(compatAdd.data.data.ingredient.currentStock, 10.5);

  // Duplicate transaction with same idempotencyKey must be rejected
  const dupTx = await apiFetch(`/inventory/${riceIng.data.data.id}/adjust`, {
    method: 'POST',
    cookie,
    body: {
      type: 'addition',
      quantity: 500,
      unit: 'g',
      reason: 'Duplicate retry',
      idempotencyKey: 'tx-compat-1',
    },
  });
  assert.equal(dupTx.status, 409);
  assert.equal(dupTx.data.code, 'DUPLICATE_TRANSACTION');

  const wastageTx = await apiFetch(`/inventory/${riceIng.data.data.id}/adjust`, {
    method: 'POST',
    cookie,
    body: { type: 'wastage', quantity: 0.5, unit: 'kg', reason: 'Spillage' },
  });
  assert.equal(wastageTx.status, 200);
  assert.equal(wastageTx.data.data.ingredient.currentStock, 10);

  // Create dish + approved recipe
  const dish = await apiFetch('/menu', {
    method: 'POST',
    cookie,
    body: { name: 'Special Biryani', category: 'Main Course', pricePerServing: 250 },
  });
  const recipe = await apiFetch('/recipes', {
    method: 'POST',
    cookie,
    body: {
      menuItemId: dish.data.data.id,
      name: 'Special Biryani',
      baseYield: 100,
      servingUnit: 'plates',
      prepTimeMinutes: 90,
      prepInstructions: 'Dum cook biryani.',
      approvalStatus: 'approved',
      ingredients: [
        { ingredientId: riceIng.data.data.id, name: 'Basmati Rice', quantity: 15, unit: 'kg' },
        { ingredientId: gheeIng.data.data.id, name: 'Cow Ghee', quantity: 2, unit: 'kg' },
      ],
    },
  });
  assert.equal(recipe.status, 201);

  // Order 1 (Confirmed, 200 guests => requires 30 kg Rice, 4 kg Ghee)
  // Order 1 reserves available 10 kg Rice and 4 kg Ghee!
  const order1 = await apiFetch('/orders', {
    method: 'POST',
    cookie,
    body: {
      customerName: 'Order One',
      phone: '+91 98480 11111',
      eventType: 'Wedding',
      eventDate: '2026-12-20',
      eventTime: '12:00',
      venue: 'Rajahmundry Hall',
      guestCount: 200,
      mealType: 'Lunch',
      selectedMenu: [{ menuItemId: dish.data.data.id, name: 'Special Biryani' }],
      quotation: 100000,
      orderStatus: 'Quotation',
    },
  });
  assert.equal(order1.status, 201);

  const confirm1 = await apiFetch(`/orders/${order1.data.data.id}/status`, {
    method: 'PATCH',
    cookie,
    body: { orderStatus: 'Confirmed' },
  });
  assert.equal(confirm1.status, 200);

  // Order 2 (100 guests => requires 15 kg Rice, 2 kg Ghee)
  // Because Order 1 reserved all 10 kg Rice and 4 kg Ghee, Order 2 sees:
  // Available Rice = 0 kg (shortfall 15 kg), Available Ghee = 6 kg (sufficient!)
  const order2 = await apiFetch('/orders', {
    method: 'POST',
    cookie,
    body: {
      customerName: 'Order Two',
      phone: '+91 98480 22222',
      eventType: 'Engagement',
      eventDate: '2026-12-21',
      eventTime: '19:00',
      venue: 'Godavari Lawn',
      guestCount: 100,
      mealType: 'Dinner',
      selectedMenu: [{ menuItemId: dish.data.data.id, name: 'Special Biryani' }],
      quotation: 50000,
      orderStatus: 'Enquiry',
    },
  });
  assert.equal(order2.status, 201);

  const check1 = await apiFetch(`/inventory/check-order/${order1.data.data.id}`, {
    method: 'POST',
    cookie,
  });
  assert.equal(check1.status, 200);
  assert.equal(check1.data.data.hasShortages, true);
  assert.equal(check1.data.data.insufficientItems[0].shortfall, 20); // 30 req - 10 avail

  const check2 = await apiFetch(`/inventory/check-order/${order2.data.data.id}`, {
    method: 'POST',
    cookie,
  });
  assert.equal(check2.status, 200);
  assert.equal(check2.data.data.insufficientItems[0].availableStock, 0); // Reserved by Order 1!
  assert.equal(check2.data.data.insufficientItems[0].shortfall, 15);
  assert.equal(check2.data.data.sufficientItems[0].availableStock, 6); // 10 - 4 reserved by Order 1

  // Create Draft PR -> Submit -> Owner Approves -> Mark Ordered -> Partial Receipt -> Full Receipt
  const draftPr = await apiFetch('/purchases', {
    method: 'POST',
    cookie,
    body: {
      supplierId: sup.data.data.id,
      neededByDate: '2026-12-18',
      relatedOrderId: order1.data.data.id,
      status: 'Draft',
      items: [{ ingredientId: riceIng.data.data.id, quantity: 35 }],
    },
  });
  assert.equal(draftPr.status, 201);
  assert.equal(draftPr.data.data.approvalStatus, 'Draft');
  const prId = draftPr.data.data.id;

  assert.equal(
    (await apiFetch(`/purchases/${prId}/submit`, { method: 'PATCH', cookie })).data.data.approvalStatus,
    'Pending Approval'
  );
  assert.equal(
    (
      await apiFetch(`/purchases/${prId}/approval`, {
        method: 'PATCH',
        cookie,
        body: { approvalStatus: 'Approved' },
      })
    ).data.data.approvalStatus,
    'Approved'
  );
  assert.equal(
    (await apiFetch(`/purchases/${prId}/order`, { method: 'PATCH', cookie })).data.data.approvalStatus,
    'Ordered'
  );

  // Partial receipt (+20 kg -> stock 30 kg, status Partially Received)
  const partialRec = await apiFetch(`/purchases/${prId}/receive`, {
    method: 'POST',
    cookie,
    body: {
      deliveryRef: 'CHALLAN-1',
      idempotencyKey: 'grn-key-1',
      items: [{ ingredientId: riceIng.data.data.id, receivedQuantity: 20 }],
    },
  });
  assert.equal(partialRec.status, 200);
  assert.equal(partialRec.data.data.approvalStatus, 'Partially Received');

  // Duplicate receipt with same idempotencyKey blocked (409)
  const dupRec = await apiFetch(`/purchases/${prId}/receive`, {
    method: 'POST',
    cookie,
    body: {
      deliveryRef: 'CHALLAN-1',
      idempotencyKey: 'grn-key-1',
      items: [{ ingredientId: riceIng.data.data.id, receivedQuantity: 15 }],
    },
  });
  assert.equal(dupRec.status, 409);

  // Remaining receipt (+15 kg -> stock 45 kg, status Received)
  const fullRec = await apiFetch(`/purchases/${prId}/receive`, {
    method: 'POST',
    cookie,
    body: {
      deliveryRef: 'CHALLAN-2',
      idempotencyKey: 'grn-key-2',
      items: [{ ingredientId: riceIng.data.data.id, receivedQuantity: 15 }],
    },
  });
  assert.equal(fullRec.status, 200);
  assert.equal(fullRec.data.data.approvalStatus, 'Received');

  // Verify updated inventory & Order 1 now has sufficient Rice (45 kg >= 30 kg)
  const check1After = await apiFetch(`/inventory/check-order/${order1.data.data.id}`, {
    method: 'POST',
    cookie,
  });
  assert.equal(check1After.data.data.hasShortages, false);

  // Move Order 1 to Preparing -> consumes reservation and deducts 10 kg Rice & 4 kg Ghee
  const prep1 = await apiFetch(`/orders/${order1.data.data.id}/status`, {
    method: 'PATCH',
    cookie,
    body: { orderStatus: 'Preparing' },
  });
  assert.equal(prep1.status, 200);

  const invFinal = await apiFetch('/inventory', { cookie });
  const finalRice = invFinal.data.data.find((i) => i.name === 'Basmati Rice');
  const finalGhee = invFinal.data.data.find((i) => i.name === 'Cow Ghee');
  assert.equal(finalRice.currentStock, 35); // 10 + 20 + 15 - 10 reserved consumed
  assert.equal(finalGhee.currentStock, 6); // 10 - 4 reserved consumed

  const txHist = await apiFetch('/inventory/transactions', { cookie });
  assert.ok(txHist.data.data.length >= 6);
});

test('Phase 8: Staff profiles, configurable prep templates, events, overlap & availability warnings, task lifecycle', async () => {
  const reg = await apiFetch('/auth/register', {
    method: 'POST',
    body: {
      businessName: 'Phase 8 Catering',
      name: 'Owner P8',
      email: 'phase8@annapurna.in',
      password: 'password123',
    },
  });
  assert.equal(reg.status, 201);
  const ownerCookie = extractAuthCredential(reg);

  // Create Manager & Kitchen Staff with workCategories & availability
  const mgr = await apiFetch('/business/staff', {
    method: 'POST',
    cookie: ownerCookie,
    body: {
      name: 'Manager Priya',
      email: 'priya8@annapurna.in',
      password: 'password123',
      role: 'manager',
    },
  });
  assert.equal(mgr.status, 201);

  const chef = await apiFetch('/business/staff', {
    method: 'POST',
    cookie: ownerCookie,
    body: {
      name: 'Chef Raju',
      email: 'raju8@annapurna.in',
      password: 'password123',
      role: 'kitchen_staff',
      workCategories: ['Vegetable cutting', 'Main course preparation'],
      availability: { status: 'available', unavailableDates: ['2026-12-25'] },
    },
  });
  assert.equal(chef.status, 201);
  const chefId = chef.data.data.id;

  const mgrLogin = await apiFetch('/auth/login', {
    method: 'POST',
    body: { email: 'priya8@annapurna.in', password: 'password123' },
  });
  const mgrCookie = extractAuthCredential(mgrLogin);

  const chefLogin = await apiFetch('/auth/login', {
    method: 'POST',
    body: { email: 'raju8@annapurna.in', password: 'password123' },
  });
  const chefCookie = extractAuthCredential(chefLogin);

  // Manager updates staff skills/availability profile
  const profRes = await apiFetch(`/business/staff/${chefId}/profile`, {
    method: 'PUT',
    cookie: mgrCookie,
    body: {
      workCategories: ['Vegetable cutting', 'Main course preparation', 'Packing'],
      availability: { status: 'available', unavailableDates: ['2026-12-25'] },
    },
  });
  assert.equal(profRes.status, 200);
  assert.equal(profRes.data.data.workCategories.length, 3);

  // Manager creates a configurable Prep Task Template
  const tplRes = await apiFetch('/tasks/templates', {
    method: 'POST',
    cookie: mgrCookie,
    body: {
      name: 'Wedding Kitchen Workflow',
      eventType: 'Wedding',
      steps: [
        {
          title: 'Vegetable cutting',
          category: 'Prep',
          offsetHoursBeforeEvent: 12,
          defaultPriority: 'high',
          requiredSkill: 'Vegetable cutting',
        },
        {
          title: 'Packing & dispatch',
          category: 'Logistics',
          offsetHoursBeforeEvent: 2,
          defaultPriority: 'medium',
          requiredSkill: 'Packing',
        },
      ],
    },
  });
  assert.equal(tplRes.status, 201);

  // Manager creates two overlapping events on 2026-12-25 (when Chef Raju is unavailable!)
  const ev1 = await apiFetch('/events', {
    method: 'POST',
    cookie: mgrCookie,
    body: {
      title: 'Christmas Day Wedding',
      eventType: 'Wedding',
      eventDate: '2026-12-25',
      startTime: '12:30',
      venue: 'River Bay Hall',
      guestCount: 400,
      mealType: 'Lunch',
      assignedLeadId: chefId,
    },
  });
  assert.equal(ev1.status, 201);

  const ev2 = await apiFetch('/events', {
    method: 'POST',
    cookie: mgrCookie,
    body: {
      title: 'Corporate Lunch',
      eventType: 'Corporate',
      eventDate: '2026-12-25',
      startTime: '13:00',
      venue: 'Danavaipeta Hall',
      guestCount: 150,
      mealType: 'Lunch',
      assignedLeadId: chefId,
    },
  });
  assert.equal(ev2.status, 201);

  // Calendar endpoint detects overlappingDates AND staffWarnings (unavailable_date + double_booked)
  const calRes = await apiFetch('/events', { cookie: mgrCookie });
  assert.equal(calRes.status, 200);
  assert.ok(calRes.data.data.overlappingDates.includes('2026-12-25'));
  assert.ok(calRes.data.data.staffWarnings.some((w) => w.type === 'unavailable_date'));
  assert.ok(calRes.data.data.staffWarnings.some((w) => w.type === 'double_booked'));

  // Generate preparation tasks from configurable template on Event 1
  const genRes = await apiFetch(`/events/${ev1.data.data.id}/generate-tasks`, {
    method: 'POST',
    cookie: mgrCookie,
    body: { templateId: tplRes.data.data.id, autoAssign: true },
  });
  assert.equal(genRes.status, 201);
  assert.equal(genRes.data.data.length, 2);

  // Also create an overdue task assigned to Chef Raju and verify /tasks/overdue & /tasks/assigned
  const overdueTask = await apiFetch('/tasks', {
    method: 'POST',
    cookie: mgrCookie,
    body: {
      title: 'Urgent Spice Grinding',
      eventId: ev1.data.data.id,
      assignedTo: chefId,
      priority: 'high',
      dueDate: '2025-01-01T10:00:00Z',
      status: 'Pending',
    },
  });
  assert.equal(overdueTask.status, 201);

  const assignedList = await apiFetch('/tasks/assigned', { cookie: chefCookie });
  assert.equal(assignedList.status, 200);
  assert.ok(assignedList.data.data.length >= 1);

  const overdueList = await apiFetch('/tasks/overdue', { cookie: chefCookie });
  assert.equal(overdueList.status, 200);
  assert.equal(overdueList.data.data.length, 1);

  // Chef updates status Pending -> In Progress -> Blocked -> Completed (sets completedAt!)
  const inProg = await apiFetch(`/tasks/${overdueTask.data.data.id}/status`, {
    method: 'PATCH',
    cookie: chefCookie,
    body: { status: 'In Progress' },
  });
  assert.equal(inProg.status, 200);
  assert.equal(inProg.data.data.status, 'In Progress');

  const blocked = await apiFetch(`/tasks/${overdueTask.data.data.id}/status`, {
    method: 'PATCH',
    cookie: chefCookie,
    body: { status: 'Blocked', blockedReason: 'Waiting on mixer repair' },
  });
  assert.equal(blocked.status, 200);
  assert.equal(blocked.data.data.status, 'Blocked');

  const completed = await apiFetch(`/tasks/${overdueTask.data.data.id}/complete`, {
    method: 'POST',
    cookie: chefCookie,
  });
  assert.equal(completed.status, 200);
  assert.equal(completed.data.data.status, 'Completed');
  assert.ok(completed.data.data.completedAt);
});
