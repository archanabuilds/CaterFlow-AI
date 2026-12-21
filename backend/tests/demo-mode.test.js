import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { isDemoMode } from '../src/config/env.js';
import { DEMO_CREDENTIALS } from '../src/demo/demoData.js';
import { resetDemoState } from '../src/demo/demoRepository.js';
import { resetGroqClientFactory, setGroqClientFactory } from '../src/services/groqService.js';

let server;
let baseUrl;
let savedDemoMode;
let savedNodeEnv;
let savedGroqKey;

async function apiFetch(route, { method = 'GET', cookie = '', body = undefined } = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const setCookie = res.headers.get('set-cookie') || '';
  const data = await res.json();
  return { status: res.status, data, setCookie };
}

function extractAuthCookie(setCookieHeader) {
  const match = setCookieHeader.match(/caterflow_token=[^;]+/);
  return match ? match[0] : '';
}

before(async () => {
  savedDemoMode = process.env.DEMO_MODE;
  savedNodeEnv = process.env.NODE_ENV;
  savedGroqKey = process.env.GROQ_API_KEY;

  process.env.NODE_ENV = 'development';
  process.env.DEMO_MODE = 'true';
  process.env.GROQ_API_KEY = 'gsk_test_demo_mode_mock_key';
  resetDemoState();

  const app = createApp();
  server = app.listen(0);
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}/api`;
});

after(async () => {
  resetGroqClientFactory();
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  if (savedDemoMode === undefined) delete process.env.DEMO_MODE;
  else process.env.DEMO_MODE = savedDemoMode;
  if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = savedNodeEnv;
  if (savedGroqKey === undefined) delete process.env.GROQ_API_KEY;
  else process.env.GROQ_API_KEY = savedGroqKey;
});

test('DEMO_MODE serves demo auth, sample operations data, Groq AI agent, simulated owner approval, RBAC, and logout without Supabase', async () => {
  assert.equal(isDemoMode(), true);

  // Health reports demo mode
  const health = await apiFetch('/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.demoMode, true);
  assert.equal(health.data.database, 'demo_mode');

  // Demo config exposes predefined credentials only in dev demo mode
  const demoConfig = await apiFetch('/auth/demo-config');
  assert.equal(demoConfig.status, 200);
  assert.equal(demoConfig.data.data.enabled, true);
  assert.equal(demoConfig.data.data.credentials.email, DEMO_CREDENTIALS.email);
  assert.equal(demoConfig.data.data.credentials.password, DEMO_CREDENTIALS.password);

  // Unauthenticated endpoints still require auth (no global auth bypass)
  assert.equal((await apiFetch('/orders')).status, 401);
  assert.equal((await apiFetch('/inventory')).status, 401);

  // Invalid password rejected
  const badLogin = await apiFetch('/auth/login', {
    method: 'POST',
    body: { email: DEMO_CREDENTIALS.email, password: 'WrongPassword!' },
  });
  assert.equal(badLogin.status, 401);

  // Valid demo sign-in sets HttpOnly cookie
  const demoLogin = await apiFetch('/auth/demo-login', {
    method: 'POST',
    body: { email: DEMO_CREDENTIALS.email, password: DEMO_CREDENTIALS.password },
  });
  assert.equal(demoLogin.status, 200);
  assert.equal(demoLogin.data.data.isDemoMode, true);
  assert.equal(demoLogin.data.data.user.role, 'owner');
  const ownerCookie = extractAuthCookie(demoLogin.setCookie);
  assert.ok(ownerCookie);

  // /api/auth/me works
  const me = await apiFetch('/auth/me', { cookie: ownerCookie });
  assert.equal(me.status, 200);
  assert.equal(me.data.data.isDemoMode, true);
  assert.equal(me.data.data.user.email, DEMO_CREDENTIALS.email);

  // Sample orders, inventory, staff, events, and summary load
  const ordersRes = await apiFetch('/orders', { cookie: ownerCookie });
  assert.equal(ordersRes.status, 200);
  assert.ok(ordersRes.data.data.length >= 4);

  const invRes = await apiFetch('/inventory', { cookie: ownerCookie });
  assert.equal(invRes.status, 200);
  assert.ok(invRes.data.data.some((i) => i.isLowStock));

  const staffRes = await apiFetch('/business/staff', { cookie: ownerCookie });
  assert.equal(staffRes.status, 200);
  assert.ok(staffRes.data.data.length >= 4);

  const summaryRes = await apiFetch('/reports/summary', { cookie: ownerCookie });
  assert.equal(summaryRes.status, 200);
  assert.equal(summaryRes.data.data.isDemo, true);

  // Groq AI Agent analyzes demo data and queues [DEMO] purchase approval
  let step = 0;
  setGroqClientFactory(() => ({
    chat: {
      completions: {
        async create({ messages }) {
          step += 1;
          if (step === 1) {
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
                        function: { name: 'list_orders', arguments: '{}' },
                      },
                      {
                        id: 'call_staff',
                        type: 'function',
                        function: { name: 'get_staff_availability', arguments: '{}' },
                      },
                      {
                        id: 'call_pr',
                        type: 'function',
                        function: {
                          name: 'create_purchase_request_draft',
                          arguments: JSON.stringify({
                            supplierName: 'Sri Lakshmi Grain Mart',
                            neededByDate: '2026-12-05',
                            items: [{ ingredientName: 'Basmati Rice (Aged)', quantity: 25, unit: 'kg' }],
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
          const toolMsgs = messages.filter((m) => m.role === 'tool');
          assert.equal(toolMsgs.length, 3);
          const prOut = JSON.parse(toolMsgs[2].content);
          assert.equal(prOut.ok, true);
          assert.equal(prOut.result.isDemo, true);
          assert.equal(prOut.result.approvalStatus, 'Draft');
          return {
            model: 'llama-3.3-70b-versatile',
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  role: 'assistant',
                  content: `[DEMO] Analyzed 4 demo orders and staff availability. Drafted ${prOut.result.requestNumber} and queued it for Owner approval.`,
                },
              },
            ],
          };
        },
      },
    },
  }));

  const chatRes = await apiFetch('/agent/chat', {
    method: 'POST',
    cookie: ownerCookie,
    body: { message: 'Analyze demo orders, staff availability, and draft Basmati Rice restock' },
  });
  assert.equal(chatRes.status, 200);
  assert.equal(chatRes.data.data.isDemo, true);
  assert.equal(chatRes.data.data.tools.length, 3);

  // RBAC: manager cannot approve simulated purchase requests (owner-only!)
  const mgrLogin = await apiFetch('/auth/login', {
    method: 'POST',
    body: { email: 'manager.demo@caterflow.local', password: DEMO_CREDENTIALS.password },
  });
  assert.equal(mgrLogin.status, 200);
  const mgrCookie = extractAuthCookie(mgrLogin.setCookie);

  const approvalsList = await apiFetch('/agent/approvals?status=pending', { cookie: ownerCookie });
  assert.equal(approvalsList.status, 200);
  assert.ok(approvalsList.data.data.length >= 1);
  const targetApprovalId = approvalsList.data.data[0].id;

  const mgrApproveDenied = await apiFetch(`/agent/approvals/${targetApprovalId}/decision`, {
    method: 'POST',
    cookie: mgrCookie,
    body: { decision: 'approved' },
  });
  assert.equal(mgrApproveDenied.status, 403);

  // Owner approves simulated [DEMO] approval
  const ownerApproveOk = await apiFetch(`/agent/approvals/${targetApprovalId}/decision`, {
    method: 'POST',
    cookie: ownerCookie,
    body: { decision: 'approved' },
  });
  assert.equal(ownerApproveOk.status, 200);
  assert.equal(ownerApproveOk.data.data.status, 'approved');

  // Logout clears session cookie
  const logoutRes = await apiFetch('/auth/logout', { method: 'POST', cookie: ownerCookie });
  assert.equal(logoutRes.status, 200);
  const meAfterLogout = await apiFetch('/auth/me');
  assert.equal(meAfterLogout.status, 401);

  // Production mode strictly refuses demo authentication even if DEMO_MODE=true
  process.env.NODE_ENV = 'production';
  process.env.DEMO_MODE = 'true';
  assert.equal(isDemoMode(), false);

  const prodDemoConfig = await apiFetch('/auth/demo-config');
  assert.equal(prodDemoConfig.status, 200);
  assert.equal(prodDemoConfig.data.data.enabled, false);

  const prodDemoLogin = await apiFetch('/auth/demo-login', {
    method: 'POST',
    body: { email: DEMO_CREDENTIALS.email, password: DEMO_CREDENTIALS.password },
  });
  assert.equal(prodDemoLogin.status, 403);
  assert.equal(prodDemoLogin.data.code, 'DEMO_MODE_DISABLED');

  const prodStdDemoEmail = await apiFetch('/auth/login', {
    method: 'POST',
    body: { email: DEMO_CREDENTIALS.email, password: DEMO_CREDENTIALS.password },
  });
  assert.equal(prodStdDemoEmail.status, 403);
  assert.equal(prodStdDemoEmail.data.code, 'DEMO_MODE_DISABLED');

  // Existing demo cookie is also rejected in production (401 from auth middleware, or 503 if DB is disconnected)
  const prodMeWithDemoCookie = await apiFetch('/auth/me', { cookie: ownerCookie });
  assert.ok([401, 503].includes(prodMeWithDemoCookie.status));

  const { authenticate } = await import('../src/middleware/auth.js');
  await new Promise((resolve) => {
    authenticate(
      { headers: { cookie: ownerCookie } },
      {},
      (err) => {
        assert.ok(err);
        assert.equal(err.statusCode, 401);
        assert.equal(err.code, 'DEMO_MODE_DISABLED');
        resolve();
      }
    );
  });
});
