import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { executeAgentTool } from '../src/agent/agentTools.js';
import {
  connectDatabase,
  disconnectDatabase,
  isTransientDatabaseError,
  normalizePostgresUrl,
  prisma,
  withDatabaseRetry,
} from '../src/config/db.js';
import { getDemoOperationsSummary } from '../src/demo/demoRepository.js';
import { clearIdempotencyStore } from '../src/utils/requestIdempotency.js';
import { summarizeOrderFinancials } from '../src/utils/financialMetrics.js';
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
let supabaseMock;

async function apiFetch(
  route,
  { method = 'GET', cookie = '', body = undefined, headers = {} } = {}
) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...buildAuthHeader(cookie),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const setCookie = res.headers.get('set-cookie') || '';
  const data = await res.json();
  return {
    status: res.status,
    data,
    setCookie,
    replayHeader: res.headers.get('x-idempotent-replay') || '',
  };
}

before(async () => {
  savedDemoMode = process.env.DEMO_MODE;
  process.env.DEMO_MODE = 'false';
  process.env.ALLOW_OWNER_SIGNUP = 'true';
  delete process.env.OWNER_REGISTRATION_KEY;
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
  clearIdempotencyStore();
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

test('Supabase Postgres URL normalization, transient error detection, and bounded retry', async () => {
  const localUrl = 'postgresql://postgres:postgres@127.0.0.1:5432/caterflow?sslmode=disable';
  assert.equal(normalizePostgresUrl(localUrl), localUrl);

  const supaSessionUrl = normalizePostgresUrl(
    'postgresql://postgres.ref:secret@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres'
  );
  const parsedSession = new URL(supaSessionUrl);
  assert.equal(parsedSession.searchParams.get('sslmode'), 'require');
  assert.equal(parsedSession.searchParams.get('connect_timeout'), '15');
  assert.equal(parsedSession.searchParams.get('pool_timeout'), '20');
  assert.equal(parsedSession.searchParams.get('connection_limit'), '5');
  assert.equal(parsedSession.searchParams.get('pgbouncer'), null);

  const supaTxUrl = normalizePostgresUrl(
    'postgresql://postgres.ref:secret@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres'
  );
  assert.equal(new URL(supaTxUrl).searchParams.get('pgbouncer'), 'true');

  assert.equal(
    isTransientDatabaseError({ message: 'Error in PostgreSQL connection: Error { kind: Closed, cause: Some(Os { code: 10054 }) }' }),
    true
  );
  assert.equal(isTransientDatabaseError({ code: 'P1017', message: 'Server has closed the connection.' }), true);
  assert.equal(isTransientDatabaseError({ code: 'P2002', message: 'Unique constraint failed' }), false);

  let attempts = 0;
  const recovered = await withDatabaseRetry(
    async () => {
      attempts += 1;
      if (attempts === 1) {
        const err = new Error('ConnectionReset (10054)');
        err.code = 'P1017';
        throw err;
      }
      return 'ok-after-retry';
    },
    { maxRetries: 2, baseDelayMs: 5, operationName: 'test-transient' }
  );
  assert.equal(recovered, 'ok-after-retry');
  assert.equal(attempts, 2);

  let nonTransientAttempts = 0;
  await assert.rejects(
    () =>
      withDatabaseRetry(
        async () => {
          nonTransientAttempts += 1;
          const err = new Error('Unique constraint failed');
          err.code = 'P2002';
          throw err;
        },
        { maxRetries: 2, baseDelayMs: 5, operationName: 'test-p2002' }
      ),
    (err) => err.code === 'P2002'
  );
  assert.equal(nonTransientAttempts, 1);

  let exhaustedAttempts = 0;
  await assert.rejects(
    () =>
      withDatabaseRetry(
        async () => {
          exhaustedAttempts += 1;
          const err = new Error('ConnectionReset');
          err.code = 'P1017';
          throw err;
        },
        { maxRetries: 2, baseDelayMs: 5, operationName: 'test-exhausted' }
      ),
    (err) => err.code === 'P1017'
  );
  assert.equal(exhaustedAttempts, 3);
});

test('Inventory & order creation idempotency prevents duplicate creation and recovers after restart', async () => {
  const regA = await apiFetch('/auth/register', {
    method: 'POST',
    body: {
      businessName: 'Stabilize Spice Catering',
      name: 'Owner Alpha',
      email: 'owner.alpha.stab@test.com',
      password: 'Password123!',
      phone: '9800001001',
    },
  });
  assert.equal(regA.status, 201);
  const ownerAToken = extractAuthCredential(regA);

  const staffCreate = await apiFetch('/business/staff', {
    method: 'POST',
    cookie: ownerAToken,
    body: {
      name: 'Chef Staff',
      email: 'chef.stab@test.com',
      password: 'Password123!',
      role: 'kitchen_staff',
    },
  });
  assert.equal(staffCreate.status, 201);
  const staffLogin = await apiFetch('/auth/login', {
    method: 'POST',
    body: { email: 'chef.stab@test.com', password: 'Password123!' },
  });
  assert.equal(staffLogin.status, 200);
  const staffToken = extractAuthCredential(staffLogin);

  // Kitchen staff must still receive 403 on inventory create
  const deniedCreate = await apiFetch('/inventory', {
    method: 'POST',
    cookie: staffToken,
    body: {
      name: 'Unauthorized Chili',
      category: 'Spices',
      currentStock: 5,
      unit: 'kg',
      minimumStock: 1,
      unitCost: 200,
    },
  });
  assert.equal(deniedCreate.status, 403);

  const idemKey = 'test-ing-idem-001';
  const payload = {
    name: 'Cardamom Green Pods',
    category: 'Spices',
    currentStock: 12,
    unit: 'kg',
    minimumStock: 3,
    unitCost: 1450,
    supplierName: 'Kochi Spice Traders',
  };

  // First creation succeeds with 201
  const create1 = await apiFetch('/inventory', {
    method: 'POST',
    cookie: ownerAToken,
    headers: { 'Idempotency-Key': idemKey },
    body: payload,
  });
  assert.equal(create1.status, 201);
  const createdId = create1.data.data.id;
  assert.ok(createdId);

  // Immediate client retry after simulated timeout returns 200 replay with same ID (no 409)
  const create2 = await apiFetch('/inventory', {
    method: 'POST',
    cookie: ownerAToken,
    headers: { 'Idempotency-Key': idemKey },
    body: payload,
  });
  assert.equal(create2.status, 200);
  assert.equal(create2.replayHeader, 'true');
  assert.equal(create2.data.data.id, createdId);

  // Simulate backend restart by clearing in-memory idempotency store, then retry again
  clearIdempotencyStore();
  const create3AfterRestart = await apiFetch('/inventory', {
    method: 'POST',
    cookie: ownerAToken,
    headers: { 'Idempotency-Key': idemKey },
    body: payload,
  });
  assert.equal(create3AfterRestart.status, 200);
  assert.equal(create3AfterRestart.replayHeader, 'true');
  assert.equal(create3AfterRestart.data.data.id, createdId);

  // Reusing same Idempotency-Key with a DIFFERENT payload returns 409 IDEMPOTENCY_KEY_REUSE
  const reusedKeyWrongPayload = await apiFetch('/inventory', {
    method: 'POST',
    cookie: ownerAToken,
    headers: { 'Idempotency-Key': idemKey },
    body: { ...payload, name: 'Different Spice Name' },
  });
  assert.equal(reusedKeyWrongPayload.status, 409);
  assert.equal(reusedKeyWrongPayload.data.code, 'IDEMPOTENCY_KEY_REUSE');

  // Creating duplicate name with a DIFFERENT or omitted key still enforces 409 DUPLICATE_KEY
  const dupWithoutKey = await apiFetch('/inventory', {
    method: 'POST',
    cookie: ownerAToken,
    body: payload,
  });
  assert.equal(dupWithoutKey.status, 409);
  assert.equal(dupWithoutKey.data.code, 'DUPLICATE_KEY');

  // Verify only ONE ingredient and ONE opening stock transaction were written
  const ingCount = await prisma.ingredient.count({
    where: { businessId: regA.data.data.business.id, name: 'Cardamom Green Pods' },
  });
  assert.equal(ingCount, 1);
  const txCount = await prisma.stockTransaction.count({
    where: { businessId: regA.data.data.business.id, ingredientId: createdId },
  });
  assert.equal(txCount, 1);

  // Order creation idempotency + retry after restart
  const orderIdemKey = 'test-order-idem-001';
  const orderPayload = {
    customerName: 'Kavya Nair',
    phone: '9876543210',
    eventType: 'Engagement',
    eventDate: '2026-12-29',
    eventTime: '19:00',
    venue: 'Grand Pavilion',
    guestCount: 150,
    mealType: 'Dinner',
    selectedMenu: [{ name: 'Paneer Tikka', servingFactor: 1 }],
    quotation: 35100,
    advancePayment: 10000,
    orderStatus: 'Confirmed',
  };

  const ord1 = await apiFetch('/orders', {
    method: 'POST',
    cookie: ownerAToken,
    headers: { 'Idempotency-Key': orderIdemKey },
    body: orderPayload,
  });
  assert.equal(ord1.status, 201);
  const orderId = ord1.data.data.id;

  const ord2 = await apiFetch('/orders', {
    method: 'POST',
    cookie: ownerAToken,
    headers: { 'Idempotency-Key': orderIdemKey },
    body: orderPayload,
  });
  assert.equal(ord2.status, 200);
  assert.equal(ord2.replayHeader, 'true');
  assert.equal(ord2.data.data.id, orderId);

  clearIdempotencyStore();
  const ord3AfterRestart = await apiFetch('/orders', {
    method: 'POST',
    cookie: ownerAToken,
    headers: { 'Idempotency-Key': orderIdemKey },
    body: orderPayload,
  });
  assert.equal(ord3AfterRestart.status, 200);
  assert.equal(ord3AfterRestart.data.data.id, orderId);

  // Cancelled order should not be counted in outstanding payments
  await apiFetch('/orders', {
    method: 'POST',
    cookie: ownerAToken,
    body: {
      ...orderPayload,
      customerName: 'Cancelled Client',
      quotation: 15000,
      advancePayment: 0,
      orderStatus: 'Cancelled',
    },
  });

  // Check AI agent tools + reports agree on exact authoritative financials
  const user = { id: regA.data.data.user.id, role: 'owner', name: 'Owner Alpha' };
  const businessId = regA.data.data.business.id;

  const [upcomingRes, dailyRes, summaryReportRes] = await Promise.all([
    executeAgentTool({
      toolName: 'get_upcoming_orders',
      rawArguments: { upcomingOnly: true },
      context: { businessId, user },
    }),
    executeAgentTool({
      toolName: 'generate_daily_report',
      rawArguments: { date: '2026-12-20' },
      context: { businessId, user },
    }),
    apiFetch('/reports/summary', { cookie: ownerAToken }),
  ]);

  assert.equal(upcomingRes.ok, true);
  assert.equal(upcomingRes.data.orders.length, 1);
  assert.equal(upcomingRes.data.orders[0].quotation, 35100);
  assert.equal(upcomingRes.data.orders[0].advancePayment, 10000);
  assert.equal(upcomingRes.data.orders[0].outstandingPayment, 25100);
  assert.deepEqual(upcomingRes.data.financialSummary, {
    activeOrdersCount: 1,
    quotedAmount: 35100,
    recordedRevenue: 10000,
    outstandingPayments: 25100,
  });

  assert.equal(dailyRes.ok, true);
  // No orders on 2026-12-20, so date-scoped is 0 while overall business financials reflect active order
  assert.equal(dailyRes.data.dateScopedFinancials.outstandingPayments, 0);
  assert.equal(dailyRes.data.overallFinancials.quotedAmount, 35100);
  assert.equal(dailyRes.data.overallFinancials.recordedRevenue, 10000);
  assert.equal(dailyRes.data.overallFinancials.outstandingPayments, 25100);
  assert.equal(dailyRes.data.financialSnapshot.outstandingPayments, 25100);
  assert.equal(dailyRes.data.operationsSummary.outstandingPayments, 25100);

  assert.equal(summaryReportRes.status, 200);
  assert.equal(summaryReportRes.data.data.financials.quotedAmount, 35100);
  assert.equal(summaryReportRes.data.data.financials.recordedRevenue, 10000);
  assert.equal(summaryReportRes.data.data.financials.outstandingPayments, 25100);

  // Tenant B isolation check: second owner has zero access to Owner A's financials or inventory
  const regB = await apiFetch('/auth/register', {
    method: 'POST',
    body: {
      businessName: 'Tenant B Events',
      name: 'Owner Beta',
      email: 'owner.beta.stab@test.com',
      password: 'Password123!',
      phone: '9800001002',
    },
  });
  assert.equal(regB.status, 201);
  const ownerBToken = extractAuthCredential(regB);

  const tenantBSummary = await apiFetch('/reports/summary', { cookie: ownerBToken });
  assert.equal(tenantBSummary.status, 200);
  assert.equal(tenantBSummary.data.data.financials.quotedAmount, 0);
  assert.equal(tenantBSummary.data.data.financials.outstandingPayments, 0);

  // Pure helper & Demo mode consistency check
  const sampleMetrics = summarizeOrderFinancials([
    { quotation: 35100, advancePayment: 10000, orderStatus: 'Confirmed' },
    { quotation: 20000, advancePayment: 25000, orderStatus: 'Completed' },
    { quotation: 50000, advancePayment: 0, orderStatus: 'Cancelled' },
  ]);
  assert.equal(sampleMetrics.quotedAmount, 55100);
  assert.equal(sampleMetrics.recordedRevenue, 35000);
  assert.equal(sampleMetrics.outstandingPayments, 25100);

  const demoSummary = getDemoOperationsSummary('demo_biz_01');
  assert.equal(typeof demoSummary.quotedAmount, 'number');
  assert.equal(typeof demoSummary.recordedRevenue, 'number');
  assert.equal(typeof demoSummary.outstandingPayments, 'number');
  assert.ok(demoSummary.financials);
});
