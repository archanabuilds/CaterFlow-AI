import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import {
  connectDatabase,
  disconnectDatabase,
  getDatabaseStatus,
  getLastDatabaseError,
  prisma,
} from '../src/config/db.js';
import { resetGroqClientFactory, setGroqClientFactory } from '../src/services/groqService.js';
import { startTestPostgres } from './pgTestHarness.js';
import {
  buildAuthHeader,
  createSupabaseAuthMock,
  extractAuthCredential,
} from './supabaseTestMock.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendDir = path.resolve(__dirname, '..');

let pgHarness;
let server;
let baseUrl;
let savedDemoMode;
let supabaseMock;

async function apiFetch(route, { method = 'GET', cookie = '', body = undefined } = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...buildAuthHeader(cookie),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const setCookie = res.headers.get('set-cookie') || '';
  const data = await res.json();
  return { status: res.status, data, setCookie };
}

before(async () => {
  savedDemoMode = process.env.DEMO_MODE;
  process.env.DEMO_MODE = 'false';
  process.env.ALLOW_OWNER_SIGNUP = 'true';
  delete process.env.OWNER_REGISTRATION_KEY;
  process.env.GROQ_API_KEY = 'gsk_test_mock_key_do_not_use_real';
  process.env.GROQ_MODEL = 'llama-3.3-70b-versatile';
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
  resetGroqClientFactory();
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
});

test('Project uses Prisma + PostgreSQL and Groq SDK with zero MongoDB or Gemini dependencies', async () => {
  const pkgRaw = await fs.readFile(path.join(backendDir, 'package.json'), 'utf8');
  const pkg = JSON.parse(pkgRaw);
  assert.equal(pkg.dependencies.mongoose, undefined);
  assert.equal(pkg.dependencies['@google/genai'], undefined);
  assert.equal(pkg.devDependencies['mongodb-memory-server'], undefined);
  assert.ok(pkg.dependencies['@prisma/client']);
  assert.ok(pkg.dependencies['groq-sdk']);
  assert.ok(pkg.devDependencies.prisma);

  const envJs = await fs.readFile(path.join(backendDir, 'src/config/env.js'), 'utf8');
  assert.equal(/gemini|mongo/i.test(envJs), false);
});

test('PostgreSQL health endpoint, missing DATABASE_URL, connection failure, and 503 guard work safely', async () => {
  const savedUri = process.env.DATABASE_URL;
  try {
    const dbHealthOk = await apiFetch('/health/db');
    assert.equal(dbHealthOk.status, 200);
    assert.equal(dbHealthOk.data.connected, true);
    assert.equal(dbHealthOk.data.provider, 'supabase-postgresql');
    assert.equal(dbHealthOk.data.orm, 'prisma');

    await disconnectDatabase();
    assert.equal(getDatabaseStatus(), 'disconnected');

    const dbHealthDown = await apiFetch('/health/db');
    assert.equal(dbHealthDown.status, 503);
    assert.equal(dbHealthDown.data.connected, false);

    const ordersBlocked = await apiFetch('/orders');
    assert.equal(ordersBlocked.status, 503);
    assert.equal(ordersBlocked.data.code, 'DATABASE_UNAVAILABLE');

    delete process.env.DATABASE_URL;
    const missingResult = await connectDatabase('');
    assert.equal(missingResult, false);
    assert.match(getLastDatabaseError() || '', /not configured/i);

    const failedResult = await connectDatabase(
      'postgresql://secretuser:secretpass@127.0.0.1:1/postgres?connect_timeout=1'
    );
    assert.equal(failedResult, false);
    const errMsg = getLastDatabaseError() || '';
    assert.equal(errMsg.includes('secretpass'), false);
  } finally {
    process.env.DATABASE_URL = savedUri;
    const reconnected = await connectDatabase(savedUri);
    assert.equal(reconnected, true);
  }
});

test('Auth login, /api/auth/me, logout, and RBAC restrictions remain enforced on Agent endpoints', async () => {
  const unauthChat = await apiFetch('/agent/chat', {
    method: 'POST',
    body: { message: 'Show orders' },
  });
  assert.equal(unauthChat.status, 401);

  const regOwner = await apiFetch('/auth/register', {
    method: 'POST',
    body: {
      businessName: 'Annapurna Catering',
      name: 'Owner User',
      email: 'owner.groq@annapurna.in',
      password: 'password123',
    },
  });
  assert.equal(regOwner.status, 201);
  const ownerCookie = extractAuthCredential(regOwner);

  const meOk = await apiFetch('/auth/me', { cookie: ownerCookie });
  assert.equal(meOk.status, 200);
  assert.equal(meOk.data.data.user.email, 'owner.groq@annapurna.in');

  await apiFetch('/business/staff', {
    method: 'POST',
    cookie: ownerCookie,
    body: {
      name: 'Kitchen Cook',
      email: 'cook.groq@annapurna.in',
      password: 'password123',
      role: 'kitchen_staff',
    },
  });
  await apiFetch('/business/staff', {
    method: 'POST',
    cookie: ownerCookie,
    body: {
      name: 'Ops Manager',
      email: 'manager.groq@annapurna.in',
      password: 'password123',
      role: 'manager',
    },
  });

  const cookLogin = await apiFetch('/auth/login', {
    method: 'POST',
    body: { email: 'cook.groq@annapurna.in', password: 'password123' },
  });
  const cookCookie = extractAuthCredential(cookLogin);

  const cookChat = await apiFetch('/agent/chat', {
    method: 'POST',
    cookie: cookCookie,
    body: { message: 'Show orders' },
  });
  assert.equal(cookChat.status, 403);

  const logoutRes = await apiFetch('/auth/logout', { method: 'POST', cookie: cookCookie });
  assert.equal(logoutRes.status, 200);
  const meAfterLogout = await apiFetch('/auth/me');
  assert.equal(meAfterLogout.status, 401);
});

test('Groq error handling: missing key, invalid key, rate limit, timeout, and invalid response', async () => {
  const loginOwner = await apiFetch('/auth/login', {
    method: 'POST',
    body: { email: 'owner.groq@annapurna.in', password: 'password123' },
  });
  const ownerCookie = extractAuthCredential(loginOwner);

  const prevKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = '';
  const missingKeyRes = await apiFetch('/agent/chat', {
    method: 'POST',
    cookie: ownerCookie,
    body: { message: 'Check status' },
  });
  assert.equal(missingKeyRes.status, 503);
  assert.equal(missingKeyRes.data.code, 'GROQ_API_KEY_MISSING');
  process.env.GROQ_API_KEY = prevKey;

  setGroqClientFactory(() => ({
    chat: {
      completions: {
        async create() {
          const err = new Error('Invalid API Key gsk_secret123');
          err.status = 401;
          err.name = 'AuthenticationError';
          throw err;
        },
      },
    },
  }));
  const invalidKeyRes = await apiFetch('/agent/chat', {
    method: 'POST',
    cookie: ownerCookie,
    body: { message: 'Hello' },
  });
  assert.equal(invalidKeyRes.status, 502);
  assert.equal(invalidKeyRes.data.code, 'GROQ_INVALID_API_KEY');
  assert.equal(invalidKeyRes.data.message.includes('gsk_secret123'), false);

  setGroqClientFactory(() => ({
    chat: {
      completions: {
        async create() {
          const err = new Error('Rate limit reached');
          err.status = 429;
          err.name = 'RateLimitError';
          throw err;
        },
      },
    },
  }));
  const rateLimitRes = await apiFetch('/agent/chat', {
    method: 'POST',
    cookie: ownerCookie,
    body: { message: 'Hello' },
  });
  assert.equal(rateLimitRes.status, 429);
  assert.equal(rateLimitRes.data.code, 'GROQ_RATE_LIMIT');

  setGroqClientFactory(() => ({
    chat: {
      completions: {
        async create() {
          const err = new Error('Request timed out');
          err.name = 'APIConnectionTimeoutError';
          throw err;
        },
      },
    },
  }));
  const timeoutRes = await apiFetch('/agent/chat', {
    method: 'POST',
    cookie: ownerCookie,
    body: { message: 'Hello' },
  });
  assert.equal(timeoutRes.status, 504);
  assert.equal(timeoutRes.data.code, 'GROQ_TIMEOUT');

  setGroqClientFactory(() => ({
    chat: {
      completions: {
        async create() {
          return { choices: [{ message: { content: null } }] };
        },
      },
    },
  }));
  const invalidPayloadRes = await apiFetch('/agent/chat', {
    method: 'POST',
    cookie: ownerCookie,
    body: { message: 'Hello' },
  });
  assert.equal(invalidPayloadRes.status, 502);
  assert.equal(invalidPayloadRes.data.code, 'GROQ_INVALID_RESPONSE');

  resetGroqClientFactory();
});

test('Groq agent executes PostgreSQL tools, handles failures, enforces confirmation & isolation, and reports dashboard summary', async () => {
  const loginOwner = await apiFetch('/auth/login', {
    method: 'POST',
    body: { email: 'owner.groq@annapurna.in', password: 'password123' },
  });
  const ownerCookie = extractAuthCredential(loginOwner);

  const loginManager = await apiFetch('/auth/login', {
    method: 'POST',
    body: { email: 'manager.groq@annapurna.in', password: 'password123' },
  });
  const managerCookie = extractAuthCredential(loginManager);

  const supRes = await apiFetch('/suppliers', {
    method: 'POST',
    cookie: ownerCookie,
    body: { name: 'Godavari Wholesale', category: 'Grains', phone: '9848001122' },
  });
  const supplierId = supRes.data.data.id;

  const ingRes = await apiFetch('/inventory', {
    method: 'POST',
    cookie: ownerCookie,
    body: {
      name: 'Basmati Rice',
      category: 'Grains',
      currentStock: 10,
      unit: 'kg',
      minimumStock: 20,
      unitCost: 110,
      preferredSupplierId: supplierId,
      supplierName: 'Godavari Wholesale',
    },
  });
  const riceId = ingRes.data.data.id;

  const menuRes = await apiFetch('/menu', {
    method: 'POST',
    cookie: ownerCookie,
    body: { name: 'Veg Pulao', category: 'Main Course', mealType: 'Lunch', pricePerServing: 180 },
  });
  const menuId = menuRes.data.data.id;

  const recRes = await apiFetch('/recipes', {
    method: 'POST',
    cookie: ownerCookie,
    body: {
      menuItemId: menuId,
      name: 'Veg Pulao',
      baseYield: 10,
      servingUnit: 'plates',
      prepInstructions: 'Cook rice with spices.',
      approvalStatus: 'pending_approval',
      ingredients: [
        { ingredientId: riceId, name: 'Basmati Rice', quantity: 2, unit: 'kg', unitCostSnapshot: 110 },
      ],
    },
  });
  const recipeId = recRes.data.data.id;

  const orderRes = await apiFetch('/orders', {
    method: 'POST',
    cookie: ownerCookie,
    body: {
      customerName: 'Raju Garu',
      phone: '9988776655',
      eventType: 'Wedding Lunch',
      eventDate: '2026-12-20',
      eventTime: '12:30 PM',
      venue: 'Rajahmundry Hall',
      guestCount: 100,
      mealType: 'Lunch',
      selectedMenu: [{ menuItemId: menuId, name: 'Veg Pulao', servingFactor: 1 }],
      quotation: 25000,
      advancePayment: 5000,
      orderStatus: 'Confirmed',
    },
  });
  const orderId = orderRes.data.data.id;
  const orderNumber = orderRes.data.data.orderNumber;

  const regB = await apiFetch('/auth/register', {
    method: 'POST',
    body: {
      businessName: 'Other Catering B',
      name: 'Owner B',
      email: 'ownerB.groq@example.com',
      password: 'password123',
    },
  });
  const ownerBCookie = extractAuthCredential(regB);
  const orderB = await apiFetch('/orders', {
    method: 'POST',
    cookie: ownerBCookie,
    body: {
      customerName: 'Secret Client B',
      phone: '9111122222',
      eventType: 'Secret Gala',
      eventDate: '2026-12-22',
      eventTime: '07:00 PM',
      venue: 'Vizag',
      guestCount: 50,
      mealType: 'Dinner',
      quotation: 15000,
      advancePayment: 0,
    },
  });
  const orderBId = orderB.data.data.id;

  let roundCounter = 0;
  setGroqClientFactory(() => ({
    chat: {
      completions: {
        async create({ messages }) {
          roundCounter += 1;
          if (roundCounter === 1) {
            return {
              model: 'llama-3.3-70b-versatile',
              choices: [
                {
                  finish_reason: 'tool_calls',
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        id: 'call_orders',
                        type: 'function',
                        function: { name: 'list_orders', arguments: JSON.stringify({}) },
                      },
                      {
                        id: 'call_calc_fail',
                        type: 'function',
                        function: {
                          name: 'calculate_order_ingredients',
                          arguments: JSON.stringify({ orderNumber }),
                        },
                      },
                      {
                        id: 'call_cross_tenant',
                        type: 'function',
                        function: {
                          name: 'get_order_details',
                          arguments: JSON.stringify({ orderId: orderBId }),
                        },
                      },
                    ],
                  },
                },
              ],
            };
          }

          const toolMessages = messages.filter((m) => m.role === 'tool');
          assert.equal(toolMessages.length, 3);
          const listResult = JSON.parse(toolMessages[0].content);
          const calcResult = JSON.parse(toolMessages[1].content);
          const crossTenantResult = JSON.parse(toolMessages[2].content);

          assert.equal(listResult.ok, true);
          assert.equal(listResult.result.orders.length, 1);
          assert.equal(calcResult.ok, false);
          assert.equal(calcResult.code, 'RECIPE_INPUT_REQUIRED');
          assert.equal(crossTenantResult.ok, false);
          assert.equal(crossTenantResult.code, 'NOT_FOUND');

          return {
            model: 'llama-3.3-70b-versatile',
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  role: 'assistant',
                  content: `Found 1 order (${orderNumber}). Recipe Veg Pulao needs approval before calculating ingredients.`,
                },
              },
            ],
          };
        },
      },
    },
  }));

  const multiToolChat = await apiFetch('/agent/chat', {
    method: 'POST',
    cookie: managerCookie,
    body: { message: 'List my orders, calculate ingredients, and check order details' },
  });
  assert.equal(multiToolChat.status, 200);
  assert.equal(multiToolChat.data.data.provider, 'groq');
  assert.equal(multiToolChat.data.data.tools.length, 3);

  const convId = multiToolChat.data.data.conversationId;
  const ownerConvRead = await apiFetch(`/agent/conversations/${convId}`, { cookie: ownerCookie });
  assert.equal(ownerConvRead.status, 404);

  await apiFetch(`/recipes/${recipeId}/approval`, {
    method: 'PATCH',
    cookie: ownerCookie,
    body: { approvalStatus: 'approved' },
  });

  let stepCounter = 0;
  setGroqClientFactory(() => ({
    chat: {
      completions: {
        async create({ messages }) {
          stepCounter += 1;
          if (stepCounter === 1) {
            return {
              model: 'llama-3.3-70b-versatile',
              choices: [
                {
                  finish_reason: 'tool_calls',
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        id: 'call_inv_check',
                        type: 'function',
                        function: {
                          name: 'check_inventory_and_shortages',
                          arguments: JSON.stringify({ orderId }),
                        },
                      },
                      {
                        id: 'call_pr_preview',
                        type: 'function',
                        function: {
                          name: 'create_purchase_request_draft',
                          arguments: JSON.stringify({
                            supplierId,
                            neededByDate: '2026-12-19',
                            items: [{ ingredientId: riceId, quantity: 10, unit: 'kg' }],
                            confirmed: false,
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            };
          }
          if (stepCounter === 2) {
            const prPreviewMsg = messages.filter((m) => m.role === 'tool').pop();
            const parsed = JSON.parse(prPreviewMsg.content);
            assert.equal(parsed.status, 'confirmation_required');
            return {
              model: 'llama-3.3-70b-versatile',
              choices: [
                {
                  finish_reason: 'stop',
                  message: {
                    role: 'assistant',
                    content: 'Please confirm creating the Draft Purchase Request for 10 kg Basmati Rice.',
                  },
                },
              ],
            };
          }
          if (stepCounter === 3) {
            return {
              model: 'llama-3.3-70b-versatile',
              choices: [
                {
                  finish_reason: 'tool_calls',
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        id: 'call_pr_create',
                        type: 'function',
                        function: {
                          name: 'create_purchase_request_draft',
                          arguments: JSON.stringify({
                            supplierId,
                            neededByDate: '2026-12-19',
                            items: [{ ingredientId: riceId, quantity: 10, unit: 'kg' }],
                            confirmed: true,
                          }),
                        },
                      },
                      {
                        id: 'call_task_create',
                        type: 'function',
                        function: {
                          name: 'create_and_assign_task',
                          arguments: JSON.stringify({
                            title: 'Soak Basmati Rice',
                            dueDate: '2026-12-20T07:00:00.000Z',
                            assignedToName: 'Kitchen Cook',
                            priority: 'high',
                            confirmed: true,
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            };
          }
          return {
            model: 'llama-3.3-70b-versatile',
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  role: 'assistant',
                  content: 'Created Purchase Request Draft and assigned the task to Kitchen Cook.',
                },
              },
            ],
          };
        },
      },
    },
  }));

  const previewChat = await apiFetch('/agent/chat', {
    method: 'POST',
    cookie: managerCookie,
    body: {
      conversationId: convId,
      message: 'Check inventory shortages for my order and draft a PR for missing Basmati Rice',
    },
  });
  assert.equal(previewChat.status, 200);
  assert.equal(previewChat.data.data.pendingConfirmations.length, 1);
  assert.equal(await prisma.purchaseRequest.count(), 0);

  const confirmChat = await apiFetch('/agent/chat', {
    method: 'POST',
    cookie: managerCookie,
    body: {
      conversationId: convId,
      message: 'Yes, confirm creating the draft purchase request and assign task to Kitchen Cook',
    },
  });
  assert.equal(confirmChat.status, 200);

  const createdPr = await prisma.purchaseRequest.findFirst({ where: { supplierId } });
  assert.ok(createdPr);
  assert.equal(createdPr.approvalStatus, 'Draft');

  const createdTask = await prisma.staffTask.findFirst({ where: { title: 'Soak Basmati Rice' } });
  assert.ok(createdTask);
  assert.equal(createdTask.assignedToName, 'Kitchen Cook');

  const agentLogs = await prisma.activityLog.findMany({ where: { actorType: 'agent' } });
  assert.ok(agentLogs.length >= 2);

  await apiFetch(`/purchases/${createdPr.id}/submit`, {
    method: 'PATCH',
    cookie: managerCookie,
  });
  const managerApproveDenied = await apiFetch(`/purchases/${createdPr.id}/approval`, {
    method: 'PATCH',
    cookie: managerCookie,
    body: { approvalStatus: 'Approved' },
  });
  assert.equal(managerApproveDenied.status, 403);

  const ownerApproveOk = await apiFetch(`/purchases/${createdPr.id}/approval`, {
    method: 'PATCH',
    cookie: ownerCookie,
    body: { approvalStatus: 'Approved' },
  });
  assert.equal(ownerApproveOk.status, 200);

  // Verify PostgreSQL transaction rollback on failed goods receipt (over-receipt rolls back stock mutation)
  const stockBeforeRollback = (await prisma.ingredient.findUnique({ where: { id: riceId } })).currentStock;
  const badGrn = await apiFetch(`/purchases/${createdPr.id}/receive`, {
    method: 'POST',
    cookie: ownerCookie,
    body: {
      items: [{ ingredientId: riceId, receivedQuantity: 999 }],
    },
  });
  assert.equal(badGrn.status, 400);
  const stockAfterRollback = (await prisma.ingredient.findUnique({ where: { id: riceId } })).currentStock;
  assert.equal(stockAfterRollback, stockBeforeRollback);

  // Verify reports/summary and reports/activity work with PostgreSQL
  const reportSummary = await apiFetch('/reports/summary', { cookie: ownerCookie });
  assert.equal(reportSummary.status, 200);
  assert.equal(reportSummary.data.data.totalOrders, 1);
  assert.equal(reportSummary.data.data.totalRevenue, 25000);

  const reportActivity = await apiFetch('/reports/activity', { cookie: ownerCookie });
  assert.equal(reportActivity.status, 200);
  assert.ok(reportActivity.data.data.length >= 4);

  const savedConv = await prisma.agentConversation.findUnique({ where: { id: convId } });
  assert.ok(Array.isArray(savedConv.messages) && savedConv.messages.length >= 6);

  resetGroqClientFactory();
});
