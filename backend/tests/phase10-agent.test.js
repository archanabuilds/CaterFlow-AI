import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { getRegisteredToolNames } from '../src/agent/agentTools.js';
import { executeAgentTool } from '../src/agent/agentTools.js';
import { resetToolExecutionCache } from '../src/agent/toolExecutor.js';
import { connectDatabase, disconnectDatabase, prisma } from '../src/config/db.js';
import { resetDemoState } from '../src/demo/demoRepository.js';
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

async function apiFetch(baseUrl, route, { method = 'GET', cookie = '', body = undefined } = {}) {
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

test('Phase 10 Architecture: modular agent files, Groq SDK only, and all 17+ tools registered', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(backendDir, 'package.json'), 'utf8'));
  assert.ok(pkg.dependencies['groq-sdk']);
  assert.equal(pkg.dependencies['@google/genai'], undefined);
  assert.equal(pkg.dependencies.openai, undefined);
  assert.equal(pkg.dependencies.mongoose, undefined);

  const agentFiles = await fs.readdir(path.join(backendDir, 'src/agent'));
  for (const requiredFile of [
    'agentService.js',
    'agentTools.js',
    'agentInstructions.js',
    'toolExecutor.js',
    'conversationService.js',
  ]) {
    assert.ok(agentFiles.includes(requiredFile), `Missing ${requiredFile}`);
  }

  const tools = getRegisteredToolNames();
  for (const expectedTool of [
    'create_order',
    'get_order_details',
    'get_upcoming_orders',
    'update_order_status',
    'get_menu_items',
    'get_recipe_details',
    'calculate_ingredients',
    'check_inventory',
    'get_low_stock_items',
    'get_stock_history',
    'create_purchase_request',
    'get_pending_approvals',
    'create_kitchen_task',
    'get_pending_tasks',
    'get_overdue_tasks',
    'generate_event_report',
    'generate_daily_report',
  ]) {
    assert.ok(tools.includes(expectedTool), `Missing tool: ${expectedTool}`);
  }
});

test('Phase 10 Security & Executor: validation, RBAC, tenant isolation, blocked self-approval/SQL, and idempotency', async () => {
  const savedDemo = process.env.DEMO_MODE;
  const savedNode = process.env.NODE_ENV;
  process.env.DEMO_MODE = 'true';
  process.env.NODE_ENV = 'development';
  resetDemoState();

  try {
    const ownerUser = { id: '22222222-2222-4222-8222-222222222201', role: 'owner', name: 'Owner' };
    const kitchenUser = { id: '22222222-2222-4222-8222-222222222203', role: 'kitchen_staff', name: 'Cook' };
    const bizId = '11111111-1111-4111-8111-111111111111';

    // 1. Kitchen staff denied
    const roleDenied = await executeAgentTool({
      toolName: 'get_upcoming_orders',
      rawArguments: '{}',
      context: { businessId: bizId, user: kitchenUser },
    });
    assert.equal(roleDenied.ok, false);
    assert.equal(roleDenied.code, 'FORBIDDEN');

    // 2. Model self-approval & raw SQL blocked
    const selfApproveBlocked = await executeAgentTool({
      toolName: 'approve_purchase_request',
      rawArguments: '{}',
      context: { businessId: bizId, user: ownerUser },
    });
    assert.equal(selfApproveBlocked.ok, false);
    assert.equal(selfApproveBlocked.code, 'FORBIDDEN');

    const sqlBlocked = await executeAgentTool({
      toolName: 'execute_sql',
      rawArguments: '{"query":"SELECT * FROM users"}',
      context: { businessId: bizId, user: ownerUser },
    });
    assert.equal(sqlBlocked.ok, false);
    assert.equal(sqlBlocked.code, 'FORBIDDEN');

    // 3. Unknown tool rejected
    const unknownTool = await executeAgentTool({
      toolName: 'delete_everything',
      rawArguments: '{}',
      context: { businessId: bizId, user: ownerUser },
    });
    assert.equal(unknownTool.ok, false);
    assert.equal(unknownTool.code, 'UNKNOWN_TOOL');

    // 4. Cross-tenant businessId override blocked
    const tenantBlocked = await executeAgentTool({
      toolName: 'get_upcoming_orders',
      rawArguments: JSON.stringify({ businessId: '99999999-9999-4999-8999-999999999999' }),
      context: { businessId: bizId, user: ownerUser },
    });
    assert.equal(tenantBlocked.ok, false);
    assert.equal(tenantBlocked.code, 'TENANT_ISOLATION_VIOLATION');

    // 5. Invalid JSON & schema validation failures
    const badJson = await executeAgentTool({
      toolName: 'create_order',
      rawArguments: '{broken-json',
      context: { businessId: bizId, user: ownerUser },
    });
    assert.equal(badJson.ok, false);
    assert.equal(badJson.code, 'INVALID_TOOL_ARGUMENTS');

    const badSchema = await executeAgentTool({
      toolName: 'create_order',
      rawArguments: JSON.stringify({ guestCount: -50 }),
      context: { businessId: bizId, user: ownerUser },
    });
    assert.equal(badSchema.ok, false);
    assert.equal(badSchema.code, 'INVALID_TOOL_ARGUMENTS');

    // 6. Idempotent duplicate protection on create_order
    const orderArgs = {
      customerName: 'Idempotency Host',
      phone: '+91 98888 77777',
      eventType: 'Wedding',
      eventDate: '2026-12-30',
      eventTime: '19:00',
      venue: 'Sri Krishna Mahal',
      guestCount: 500,
      mealType: 'Dinner',
      quotation: 225000,
      confirmed: true,
      idempotencyKey: 'idem-order-key-001',
    };
    const firstCreate = await executeAgentTool({
      toolName: 'create_order',
      rawArguments: JSON.stringify(orderArgs),
      context: { businessId: bizId, user: ownerUser, conversationId: 'conv-1' },
    });
    assert.equal(firstCreate.ok, true);
    assert.equal(firstCreate.idempotentReplay, false);
    assert.equal(firstCreate.data.created, true);

    const retryCreate = await executeAgentTool({
      toolName: 'create_order',
      rawArguments: JSON.stringify(orderArgs),
      context: { businessId: bizId, user: ownerUser, conversationId: 'conv-1' },
    });
    assert.equal(retryCreate.ok, true);
    assert.equal(retryCreate.idempotentReplay, true);
    assert.equal(retryCreate.data.id, firstCreate.data.id);
  } finally {
    if (savedDemo === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = savedDemo;
    if (savedNode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedNode;
  }
});

test('Phase 10 Workflows A-E (PostgreSQL): real order creation, calculation, procurement + approval execution, tasks, reports & persistence', async () => {
  const savedDemo = process.env.DEMO_MODE;
  const savedDb = process.env.DATABASE_URL;
  const savedDirect = process.env.DIRECT_URL;
  const savedGroqKey = process.env.GROQ_API_KEY;
  const savedGroqModel = process.env.GROQ_MODEL;
  const savedSignup = process.env.ALLOW_OWNER_SIGNUP;

  process.env.DEMO_MODE = 'false';
  process.env.ALLOW_OWNER_SIGNUP = 'true';
  process.env.GROQ_API_KEY = 'gsk_phase10_test_secret_not_exposed';
  process.env.GROQ_MODEL = 'llama-3.3-70b-versatile';
  resetToolExecutionCache();
  const supabaseMock = createSupabaseAuthMock().install();

  const pgHarness = await startTestPostgres();
  process.env.DATABASE_URL = pgHarness.databaseUrl;
  process.env.DIRECT_URL = pgHarness.databaseUrl;
  await connectDatabase();

  const app = createApp();
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  try {
    // 1. Register Owner + Manager + Kitchen Cook
    const regOwner = await apiFetch(baseUrl, '/auth/register', {
      method: 'POST',
      body: {
        businessName: 'Godavari Royal Catering',
        name: 'Owner Rao',
        email: 'owner@p10.test',
        password: 'Password@123',
      },
    });
    assert.equal(regOwner.status, 201);
    const ownerCookie = extractAuthCredential(regOwner);

    await apiFetch(baseUrl, '/business/staff', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Manager Priya',
        email: 'manager@p10.test',
        password: 'Password@123',
        role: 'manager',
      },
    });
    const mgrLogin = await apiFetch(baseUrl, '/auth/login', {
      method: 'POST',
      body: { email: 'manager@p10.test', password: 'Password@123' },
    });
    const mgrCookie = extractAuthCredential(mgrLogin);

    await apiFetch(baseUrl, '/business/staff', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Chef Ravi',
        email: 'chef@p10.test',
        password: 'Password@123',
        role: 'kitchen_staff',
      },
    });

    // Verify /agent/status never exposes GROQ_API_KEY
    const statusRes = await apiFetch(baseUrl, '/agent/status', { cookie: ownerCookie });
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.data.data.model, 'llama-3.3-70b-versatile');
    assert.equal(JSON.stringify(statusRes.data).includes('gsk_phase10_test_secret_not_exposed'), false);

    // Seed supplier, ingredient, menu item, approved recipe
    const supRes = await apiFetch(baseUrl, '/suppliers', {
      method: 'POST',
      cookie: ownerCookie,
      body: { name: 'Coastal Grains', category: 'Grains', phone: '9876500001' },
    });
    const supplierId = supRes.data.data.id;

    const ingRes = await apiFetch(baseUrl, '/inventory', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Sona Masoori Rice',
        category: 'Grains',
        currentStock: 10,
        unit: 'kg',
        minimumStock: 20,
        unitCost: 75,
        preferredSupplierId: supplierId,
      },
    });
    const riceId = ingRes.data.data.id;

    const menuRes = await apiFetch(baseUrl, '/menu', {
      method: 'POST',
      cookie: ownerCookie,
      body: { name: 'Andhra Pulao', category: 'Main Course', pricePerServing: 220, servingRuleRatio: 1 },
    });
    const menuId = menuRes.data.data.id;

    const recipeRes = await apiFetch(baseUrl, '/recipes', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        name: 'Andhra Pulao',
        menuItemId: menuId,
        baseYield: 100,
        prepInstructions: 'Cook spiced rice with vegetables on slow flame.',
        ingredients: [{ ingredientId: riceId, name: 'Sona Masoori Rice', quantity: 12, unit: 'kg', unitCostSnapshot: 75 }],
      },
    });
    const recipeId = recipeRes.data.data.id;
    await apiFetch(baseUrl, `/recipes/${recipeId}/approval`, {
      method: 'PATCH',
      cookie: ownerCookie,
      body: { approvalStatus: 'approved' },
    });

    // Simulate Groq tool-calling multi-turn conversation executing REAL Phase 10 backend tools!
    let turn = 0;
    setGroqClientFactory(() => ({
      chat: {
        completions: {
          async create({ model, messages }) {
            assert.equal(model, 'llama-3.3-70b-versatile');
            turn += 1;

            // Turn 1 (Workflow A part 1): Missing fields check via create_order
            if (turn === 1) {
              return {
                model,
                choices: [{
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [{
                      id: 'c_wfa_1',
                      type: 'function',
                      function: { name: 'create_order', arguments: JSON.stringify({ eventType: 'Wedding', guestCount: 500 }) },
                    }],
                  },
                }],
              };
            }
            if (turn === 2) {
              const out = JSON.parse(messages[messages.length - 1].content);
              assert.equal(out.ok, true);
              assert.equal(out.result.created, false);
              assert.ok(out.result.missingRequiredFields.includes('customerName'));
              return {
                model,
                choices: [{
                  message: { role: 'assistant', content: 'Please provide customerName, phone, eventDate, eventTime, venue, and mealType.' },
                }],
              };
            }

            // Turn 3 (Workflow A part 2): Actual order creation + request final quotation confirmation
            if (turn === 3) {
              return {
                model,
                choices: [{
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [{
                      id: 'c_wfa_2',
                      type: 'function',
                      function: {
                        name: 'create_order',
                        arguments: JSON.stringify({
                          customerName: 'Srinivas Family',
                          phone: '9911223344',
                          eventType: 'Wedding',
                          eventDate: '2026-12-29',
                          eventTime: '12:30',
                          venue: 'Ananda Regency',
                          guestCount: 500,
                          mealType: 'Lunch',
                          selectedMenu: [{ menuItemId: menuId, name: 'Andhra Pulao', servingFactor: 1 }],
                          confirmed: true,
                        }),
                      },
                    }],
                  },
                }],
              };
            }
            if (turn === 4) {
              const out = JSON.parse(messages[messages.length - 1].content);
              assert.equal(out.ok, true);
              assert.equal(out.result.created, true);
              const createdOrderId = out.result.id;
              return {
                model,
                choices: [{
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      // Workflow B: deterministic calculation & inventory check
                      { id: 'c_wfb_1', type: 'function', function: { name: 'calculate_ingredients', arguments: JSON.stringify({ orderId: createdOrderId }) } },
                      { id: 'c_wfb_2', type: 'function', function: { name: 'check_inventory', arguments: JSON.stringify({ orderId: createdOrderId }) } },
                      // Workflow A high-impact transition -> queues human approval for manager
                      { id: 'c_wfa_3', type: 'function', function: { name: 'update_order_status', arguments: JSON.stringify({ orderId: createdOrderId, orderStatus: 'Confirmed' }) } },
                    ],
                  },
                }],
              };
            }
            if (turn === 5) {
              const toolMsgs = messages.slice(-3).map((m) => JSON.parse(m.content));
              assert.equal(toolMsgs[0].result.ingredients[0].requiredQuantity, 60); // 500/100 * 12kg = 60kg
              assert.equal(toolMsgs[1].result.insufficientItems.length, 1); // only 10kg in stock -> 50kg shortage!
              assert.equal(toolMsgs[2].result.status, 'pending_human_approval');
              return {
                model,
                choices: [{
                  message: { role: 'assistant', content: 'Order created, calculated 60 kg rice needed (50 kg shortage), and queued Owner approval for Confirmed status.' },
                }],
              };
            }

            // Turn 6 (Workflow C, D, E): Procurement draft + Kitchen Task + Reports
            if (turn === 6) {
              return {
                model,
                choices: [{
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        id: 'c_wfc_1',
                        type: 'function',
                        function: {
                          name: 'create_purchase_request',
                          arguments: JSON.stringify({
                            neededByDate: '2026-12-28',
                            items: [{ ingredientName: 'Sona Masoori Rice', quantity: 50, unit: 'kg' }],
                            confirmed: true,
                          }),
                        },
                      },
                      {
                        id: 'c_wfd_1',
                        type: 'function',
                        function: {
                          name: 'create_kitchen_task',
                          arguments: JSON.stringify({
                            title: 'Prep Pulao Spices',
                            dueDate: '2026-12-28T06:00:00.000Z',
                            assignedToName: 'Chef Ravi',
                            priority: 'high',
                            confirmed: true,
                          }),
                        },
                      },
                      { id: 'c_wfd_2', type: 'function', function: { name: 'get_pending_tasks', arguments: '{}' } },
                      { id: 'c_wfe_1', type: 'function', function: { name: 'generate_event_report', arguments: '{}' } },
                      { id: 'c_wfe_2', type: 'function', function: { name: 'generate_daily_report', arguments: '{}' } },
                      { id: 'c_wfe_3', type: 'function', function: { name: 'get_stock_history', arguments: '{}' } },
                    ],
                  },
                }],
              };
            }

            return {
              model,
              choices: [{
                message: { role: 'assistant', content: 'Prepared Draft Purchase Request, assigned kitchen task, and generated reports.' },
              }],
            };
          },
        },
      },
    }));

    // Step A1: Manager initiates wedding order with missing details
    const chat1 = await apiFetch(baseUrl, '/agent/chat', {
      method: 'POST',
      cookie: mgrCookie,
      body: { message: 'Create a wedding catering order for 500 guests.' },
    });
    assert.equal(chat1.status, 200);
    const convId = chat1.data.data.conversationId;

    // Step A2 + B: Manager provides complete order details -> Order created + ingredients scaled + shortage checked + quote confirmation queued!
    const chat2 = await apiFetch(baseUrl, '/agent/chat', {
      method: 'POST',
      cookie: mgrCookie,
      body: {
        conversationId: convId,
        message: 'Srinivas Family, 9911223344, 2026-12-29 at 12:30, Ananda Regency, Lunch, Andhra Pulao.',
      },
    });
    assert.equal(chat2.status, 200);
    assert.equal(chat2.data.data.executionSummary.total, 4);
    assert.equal(chat2.data.data.executionSummary.succeeded, 4);

    // Step C, D, E: Manager triggers procurement draft, kitchen task, and reports
    const chat3 = await apiFetch(baseUrl, '/agent/chat', {
      method: 'POST',
      cookie: mgrCookie,
      body: {
        conversationId: convId,
        message: 'Prepare purchases for the shortage, assign spice prep to Chef Ravi, and generate daily/event reports.',
      },
    });
    assert.equal(chat3.status, 200);
    assert.equal(chat3.data.data.executionSummary.total, 6);
    assert.equal(chat3.data.data.executionSummary.succeeded, 6);

    // Verify REAL DB records created!
    const orderInDb = await prisma.order.findFirst({ where: { customerName: 'Srinivas Family' } });
    assert.ok(orderInDb);
    assert.equal(orderInDb.orderStatus, 'Quotation');

    const prInDb = await prisma.purchaseRequest.findFirst({ where: { supplierId } });
    assert.ok(prInDb);
    assert.equal(prInDb.approvalStatus, 'Draft');

    const taskInDb = await prisma.staffTask.findFirst({ where: { title: 'Prep Pulao Spices' } });
    assert.ok(taskInDb);
    assert.equal(taskInDb.assignedToName, 'Chef Ravi');

    // Verify 2 pending ApprovalRequests exist (order quote confirmation + PR approval)
    const approvalsRes = await apiFetch(baseUrl, '/agent/approvals?status=pending', { cookie: ownerCookie });
    assert.equal(approvalsRes.status, 200);
    assert.equal(approvalsRes.data.data.length, 2);

    // Manager CANNOT approve any ApprovalRequest
    const prApproval = approvalsRes.data.data.find((a) => a.actionType === 'purchase_request_approval');
    const orderApproval = approvalsRes.data.data.find((a) => a.actionType === 'final_quotation_confirmation');
    assert.ok(prApproval && orderApproval);

    const mgrDeny = await apiFetch(baseUrl, `/agent/approvals/${prApproval.id}/decision`, {
      method: 'POST',
      cookie: mgrCookie,
      body: { decision: 'approved' },
    });
    assert.equal(mgrDeny.status, 403);

    // Owner approves BOTH -> linked PR becomes Approved and linked Order becomes Confirmed!
    const approvePr = await apiFetch(baseUrl, `/agent/approvals/${prApproval.id}/decision`, {
      method: 'POST',
      cookie: ownerCookie,
      body: { decision: 'approved', decisionNotes: 'Approved for wedding stock' },
    });
    assert.equal(approvePr.status, 200);
    assert.equal((await prisma.purchaseRequest.findUnique({ where: { id: prInDb.id } })).approvalStatus, 'Approved');

    const approveOrder = await apiFetch(baseUrl, `/agent/approvals/${orderApproval.id}/decision`, {
      method: 'POST',
      cookie: ownerCookie,
      body: { decision: 'approved', decisionNotes: 'Client confirmed advance' },
    });
    assert.equal(approveOrder.status, 200);
    assert.equal((await prisma.order.findUnique({ where: { id: orderInDb.id } })).orderStatus, 'Confirmed');

    // Verify conversation persisted all messages, tool calls, and results
    const savedConvRes = await apiFetch(baseUrl, `/agent/conversations/${convId}`, { cookie: mgrCookie });
    assert.equal(savedConvRes.status, 200);
    assert.ok(Array.isArray(savedConvRes.data.data.messages) && savedConvRes.data.data.messages.length >= 10);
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
    if (savedGroqModel === undefined) delete process.env.GROQ_MODEL;
    else process.env.GROQ_MODEL = savedGroqModel;
    if (savedSignup === undefined) delete process.env.ALLOW_OWNER_SIGNUP;
    else process.env.ALLOW_OWNER_SIGNUP = savedSignup;
  }
});

test('Phase 10 DEMO_MODE=true: runs new tools (create_order, daily/event reports, overdue tasks, simulated approvals) without PostgreSQL', async () => {
  const savedDemo = process.env.DEMO_MODE;
  const savedNode = process.env.NODE_ENV;
  const savedGroqKey = process.env.GROQ_API_KEY;

  process.env.NODE_ENV = 'development';
  process.env.DEMO_MODE = 'true';
  process.env.GROQ_API_KEY = 'gsk_phase10_demo_key';
  resetDemoState();

  const app = createApp();
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  try {
    const login = await apiFetch(baseUrl, '/auth/demo-login', { method: 'POST', body: {} });
    assert.equal(login.status, 200);
    const ownerCookie = extractAuthCredential(login);

    let step = 0;
    setGroqClientFactory(() => ({
      chat: {
        completions: {
          async create({ model }) {
            step += 1;
            if (step === 1) {
              return {
                model,
                choices: [{
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      { id: 'd1', type: 'function', function: { name: 'get_low_stock_items', arguments: '{}' } },
                      { id: 'd2', type: 'function', function: { name: 'get_overdue_tasks', arguments: '{}' } },
                      { id: 'd3', type: 'function', function: { name: 'generate_daily_report', arguments: '{}' } },
                      { id: 'd4', type: 'function', function: { name: 'get_pending_approvals', arguments: '{}' } },
                    ],
                  },
                }],
              };
            }
            return {
              model,
              choices: [{
                message: { role: 'assistant', content: '[DEMO] Checked low stock, overdue tasks, daily operations report, and pending approvals.' },
              }],
            };
          },
        },
      },
    }));

    const chatRes = await apiFetch(baseUrl, '/agent/chat', {
      method: 'POST',
      cookie: ownerCookie,
      body: { message: 'Generate today daily operations report with overdue tasks and low stock.' },
    });
    assert.equal(chatRes.status, 200);
    assert.equal(chatRes.data.data.isDemo, true);
    assert.equal(chatRes.data.data.executionSummary.total, 4);
    assert.equal(chatRes.data.data.executionSummary.succeeded, 4);
  } finally {
    resetGroqClientFactory();
    await new Promise((resolve) => server.close(resolve));
    if (savedDemo === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = savedDemo;
    if (savedNode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedNode;
    if (savedGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = savedGroqKey;
  }
});
