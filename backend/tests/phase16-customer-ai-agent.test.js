import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { executeCustomerAgentTool } from '../src/agent/customerAgentTools.js';
import { connectDatabase, disconnectDatabase, prisma } from '../src/config/db.js';
import { getDemoState, resetDemoState } from '../src/demo/demoRepository.js';
import {
  publicAgentChatLimiter,
  publicOrderSubmitLimiter,
  publicOrderTrackLimiter,
} from '../src/routes/publicRoutes.js';
import { resetGroqClientFactory, setGroqClientFactory } from '../src/services/groqService.js';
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

test('Phase 16 Demo Mode: Customer AI concierge, budget check, customization, confirmation gate, session isolation & Groq error handling', async () => {
  const savedDemo = process.env.DEMO_MODE;
  const savedGroqKey = process.env.GROQ_API_KEY;
  process.env.DEMO_MODE = 'true';
  process.env.GROQ_API_KEY = 'gsk_test_phase16_mock_demo';
  resetDemoState();
  publicAgentChatLimiter.reset();
  publicOrderSubmitLimiter.reset();
  publicOrderTrackLimiter.reset();
  resetGroqClientFactory();

  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  const stdVegId = '91111111-1111-4111-8111-111111111101';

  try {
    // 1. Public AI status reports Groq provider and strictly customer-only tools
    const statusRes = await apiFetch(baseUrl, '/public/agent/status');
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.json.data.provider, 'groq');
    assert.equal(statusRes.json.data.restrictedCustomerMode, true);
    assert.ok(statusRes.json.data.availableTools.includes('get_available_packages'));
    assert.ok(statusRes.json.data.availableTools.includes('submit_customer_order'));
    assert.equal(statusRes.json.data.availableTools.includes('check_inventory'), false);
    assert.equal(statusRes.json.data.availableTools.includes('create_purchase_request'), false);

    // 2. Direct internal/admin tool invocation attempt MUST be rejected with 403
    for (const forbiddenTool of [
      'check_inventory',
      'create_purchase_request',
      'list_suppliers',
      'get_staff_list',
      'record_expense',
    ]) {
      await assert.rejects(
        () =>
          executeCustomerAgentTool({
            toolName: forbiddenTool,
            rawArguments: {},
            context: { businessId: getDemoState().business.id },
          }),
        (err) => err.statusCode === 403 && err.code === 'CUSTOMER_TOOL_FORBIDDEN'
      );
    }

    // 3. Explicit confirmation gate on submit_customer_order
    await assert.rejects(
      () =>
        executeCustomerAgentTool({
          toolName: 'submit_customer_order',
          rawArguments: { confirmed: false },
          context: { businessId: getDemoState().business.id },
        }),
      (err) => err.statusCode === 400 && err.code === 'CONFIRMATION_REQUIRED'
    );

    // 4. Budget recommendation & customization + bulk discount calculation through Groq tool loop
    const state = getDemoState();
    const nannari = state.menuItems.find((m) => /Nannari/i.test(m.name));
    const paneer = state.menuItems.find((m) => /Paneer Butter Masala/i.test(m.name));
    assert.ok(nannari && paneer);

    let round = 0;
    setGroqClientFactory(() => ({
      chat: {
        completions: {
          create: async (payload) => {
            // Verify internal tools are never sent to Groq customer completions
            const toolNames = (payload.tools || []).map((t) => t.function.name);
            assert.equal(toolNames.includes('check_inventory'), false);

            round += 1;
            if (round === 1) {
              return {
                model: 'llama-3.3-70b-versatile',
                choices: [
                  {
                    finish_reason: 'tool_calls',
                    message: {
                      role: 'assistant',
                      content: '',
                      tool_calls: [
                        {
                          id: 'tc_budget_1',
                          type: 'function',
                          function: {
                            name: 'get_available_packages',
                            arguments: JSON.stringify({
                              dietaryType: 'veg',
                              guestCount: 250,
                              maxTotalBudget: 100000,
                            }),
                          },
                        },
                      ],
                    },
                  },
                ],
              };
            }
            if (round === 2) {
              return {
                model: 'llama-3.3-70b-versatile',
                choices: [
                  {
                    finish_reason: 'tool_calls',
                    message: {
                      role: 'assistant',
                      content: '',
                      tool_calls: [
                        {
                          id: 'tc_quote_1',
                          type: 'function',
                          function: {
                            name: 'calculate_customized_menu_price',
                            arguments: JSON.stringify({
                              packageId: stdVegId,
                              guestCount: 250,
                              removedDefaultItemIds: [nannari.id],
                              addedMenuItemIds: [paneer.id],
                            }),
                          },
                        },
                      ],
                    },
                  },
                ],
              };
            }
            // Verify tool outputs fed back to Groq contain backend-verified numbers
            const lastToolMsg = JSON.parse(payload.messages[payload.messages.length - 1].content);
            assert.equal(lastToolMsg.ok, true);
            assert.equal(lastToolMsg.data.breakdown.finalPricePerPlate, 415);
            assert.equal(lastToolMsg.data.breakdown.discountAmount, 5187.5);
            assert.equal(lastToolMsg.data.breakdown.finalEstimatedAmount, 98562.5);

            return {
              model: 'llama-3.3-70b-versatile',
              choices: [
                {
                  finish_reason: 'stop',
                  message: {
                    role: 'assistant',
                    content:
                      '### Recommended Veg Option (Demo Estimate)\n\nFor **250 guests**, **Standard Veg Feast** with Paneer Butter Masala added and Nannari Cooler removed costs **₹415/plate**. With the **5% bulk discount (-₹5,188)**, your estimated total is **₹98,563**, fitting under your ₹1,00,000 budget.',
                  },
                },
              ],
            };
          },
        },
      },
    }));

    const chat1 = await apiFetch(baseUrl, '/public/agent/chat', {
      method: 'POST',
      body: {
        message: 'Suggest a Veg menu for 250 guests under 100000 with Paneer Butter Masala and no cooler',
      },
    });
    assert.equal(chat1.status, 200);
    const { conversationId, sessionToken, cards } = chat1.json.data;
    assert.ok(conversationId && sessionToken);
    assert.ok(Array.isArray(cards.recommendations) && cards.recommendations.length >= 1);
    assert.equal(cards.quotePreview.breakdown.finalPricePerPlate, 415);
    assert.equal(cards.quotePreview.breakdown.finalEstimatedAmount, 98562.5);

    // 5. Missing details -> prepare_customer_order flags missingFields cleanly without submitting order
    const ordersBeforePrepare = getDemoState().orders.length;
    let prepRound = 0;
    setGroqClientFactory(() => ({
      chat: {
        completions: {
          create: async (payload) => {
            prepRound += 1;
            if (prepRound === 1) {
              return {
                model: 'llama-3.3-70b-versatile',
                choices: [
                  {
                    finish_reason: 'tool_calls',
                    message: {
                      role: 'assistant',
                      content: '',
                      tool_calls: [
                        {
                          id: 'tc_prep_missing',
                          type: 'function',
                          function: {
                            name: 'prepare_customer_order',
                            arguments: JSON.stringify({
                              packageId: stdVegId,
                              guestCount: 250,
                              removedDefaultItemIds: [nannari.id],
                              addedMenuItemIds: [paneer.id],
                            }),
                          },
                        },
                      ],
                    },
                  },
                ],
              };
            }
            const toolRes = JSON.parse(payload.messages[payload.messages.length - 1].content);
            assert.equal(toolRes.ok, true);
            assert.equal(toolRes.data.readyToSubmit, false);
            assert.ok(toolRes.data.missingFields.includes('customerName'));
            assert.ok(toolRes.data.missingFields.includes('phone'));
            return {
              model: 'llama-3.3-70b-versatile',
              choices: [
                {
                  finish_reason: 'stop',
                  message: {
                    role: 'assistant',
                    content: 'Please share your name, phone number, event type, event date, time, and venue.',
                  },
                },
              ],
            };
          },
        },
      },
    }));

    const chatMissing = await apiFetch(baseUrl, '/public/agent/chat', {
      method: 'POST',
      body: {
        conversationId,
        sessionToken,
        message: 'Prepare my order now',
      },
    });
    assert.equal(chatMissing.status, 200);
    assert.equal(chatMissing.json.data.draftReadyForConfirmation, false);
    assert.equal(getDemoState().orders.length, ordersBeforePrepare);

    // 6. Complete details -> prepare_customer_order creates draftOrder & confirmationCard (still NOT submitted!)
    let fullPrepRound = 0;
    setGroqClientFactory(() => ({
      chat: {
        completions: {
          create: async () => {
            fullPrepRound += 1;
            if (fullPrepRound === 1) {
              return {
                model: 'llama-3.3-70b-versatile',
                choices: [
                  {
                    finish_reason: 'tool_calls',
                    message: {
                      role: 'assistant',
                      content: '',
                      tool_calls: [
                        {
                          id: 'tc_prep_ready',
                          type: 'function',
                          function: {
                            name: 'prepare_customer_order',
                            arguments: JSON.stringify({
                              packageId: stdVegId,
                              guestCount: 250,
                              customerName: 'Ananya Sharma',
                              phone: '+91 98480 22334',
                              email: 'ananya@example.test',
                              eventType: 'Engagement',
                              eventDate: '2026-12-22',
                              eventTime: '19:30',
                              venue: 'Taj Krishna Lawn, Hyderabad',
                              mealType: 'Dinner',
                              removedDefaultItemIds: [nannari.id],
                              addedMenuItemIds: [paneer.id],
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
                    content: 'I have prepared your catering order summary below. Please click **Confirm & Submit Order** to proceed.',
                  },
                },
              ],
            };
          },
        },
      },
    }));

    const chatReady = await apiFetch(baseUrl, '/public/agent/chat', {
      method: 'POST',
      body: {
        conversationId,
        sessionToken,
        message:
          'Name Ananya Sharma, phone +91 98480 22334, Engagement on 2026-12-22 at 19:30 at Taj Krishna Lawn Hyderabad, Dinner.',
      },
    });
    assert.equal(chatReady.status, 200);
    assert.equal(chatReady.json.data.draftReadyForConfirmation, true);
    assert.equal(chatReady.json.data.cards.confirmationCard.customerName, 'Ananya Sharma');
    assert.equal(getDemoState().orders.length, ordersBeforePrepare);

    // 7. Customer conversation isolation check (wrong sessionToken -> 403)
    const hijackAttempt = await apiFetch(
      baseUrl,
      `/public/agent/conversations/${conversationId}?sessionToken=cs_wrong_customer_token`
    );
    assert.equal(hijackAttempt.status, 403);
    assert.equal(hijackAttempt.json.code, 'CUSTOMER_CONVERSATION_FORBIDDEN');

    const ownFetch = await apiFetch(
      baseUrl,
      `/public/agent/conversations/${conversationId}?sessionToken=${encodeURIComponent(sessionToken)}`
    );
    assert.equal(ownFetch.status, 200);
    assert.equal(ownFetch.json.data.conversation.messages.length, 6);

    // 8. Deterministic Confirm button submits order ONCE and idempotency blocks duplicates
    const confirm1 = await apiFetch(baseUrl, '/public/agent/confirm-order', {
      method: 'POST',
      body: { conversationId, sessionToken },
    });
    assert.equal(confirm1.status, 200);
    assert.equal(confirm1.json.data.submissionResult.orderSource, 'CUSTOMER_PORTAL');
    assert.equal(confirm1.json.data.submissionResult.orderStatus, 'Enquiry');
    assert.equal(confirm1.json.data.submissionResult.finalEstimatedAmount, 98562.5);
    assert.equal(confirm1.json.data.submissionResult.isDemo, true);
    assert.equal(getDemoState().orders.length, ordersBeforePrepare + 1);

    const confirm2 = await apiFetch(baseUrl, '/public/agent/confirm-order', {
      method: 'POST',
      body: { conversationId, sessionToken },
    });
    assert.equal(confirm2.status, 200);
    assert.equal(confirm2.json.data.submissionResult.deduplicated, true);
    assert.equal(
      confirm2.json.data.submissionResult.orderNumber,
      confirm1.json.data.submissionResult.orderNumber
    );
    assert.equal(getDemoState().orders.length, ordersBeforePrepare + 1);

    // 9. Graceful Groq provider error normalization (rate limit & missing API key)
    setGroqClientFactory(() => ({
      chat: {
        completions: {
          create: async () => {
            const err = new Error('Too many requests');
            err.status = 429;
            throw err;
          },
        },
      },
    }));
    const rateLimitRes = await apiFetch(baseUrl, '/public/agent/chat', {
      method: 'POST',
      body: { message: 'Hello?' },
    });
    assert.equal(rateLimitRes.status, 429);
    assert.equal(rateLimitRes.json.code, 'GROQ_RATE_LIMIT');

    resetGroqClientFactory();
    process.env.GROQ_API_KEY = '';
    const missingKeyRes = await apiFetch(baseUrl, '/public/agent/chat', {
      method: 'POST',
      body: { message: 'Hello?' },
    });
    assert.equal(missingKeyRes.status, 503);
    assert.equal(missingKeyRes.json.code, 'GROQ_API_KEY_MISSING');
  } finally {
    resetGroqClientFactory();
    await new Promise((resolve) => server.close(resolve));
    if (savedDemo === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = savedDemo;
    if (savedGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = savedGroqKey;
    resetDemoState();
  }
});

test('Phase 16 PostgreSQL (DEMO_MODE=false): Customer AI conversation persistence & confirmed order creation in DB', async () => {
  const savedDemo = process.env.DEMO_MODE;
  const savedSignup = process.env.ALLOW_OWNER_SIGNUP;
  const savedGroqKey = process.env.GROQ_API_KEY;
  process.env.DEMO_MODE = 'false';
  process.env.ALLOW_OWNER_SIGNUP = 'true';
  process.env.GROQ_API_KEY = 'gsk_test_phase16_mock_pg';
  const supabaseMock = createSupabaseAuthMock().install();
  publicAgentChatLimiter.reset();
  publicOrderSubmitLimiter.reset();
  publicOrderTrackLimiter.reset();
  resetGroqClientFactory();

  const pgHarness = await startTestPostgres();
  process.env.DATABASE_URL = pgHarness.databaseUrl;
  process.env.DIRECT_URL = pgHarness.databaseUrl;
  await connectDatabase();

  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  try {
    // 1. Seed owner business, dishes, package, and 5% 100+ discount rule
    const reg = await apiFetch(baseUrl, '/auth/register', {
      method: 'POST',
      body: {
        name: 'Vikram Menon',
        email: 'vikram.ai@coastalfeast.test',
        password: 'StrongPassword#123',
        businessName: 'Coastal Feast AI',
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
    const pkgId = pkg.json.data.id;
    const sweetId = extraSweet.json.data.id;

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

    // 2. Turn 1: Prepare order via Groq tool calls (100 guests * (300 + 40) = 34,000 - 5% = 32,300)
    let turn1Round = 0;
    setGroqClientFactory(() => ({
      chat: {
        completions: {
          create: async () => {
            turn1Round += 1;
            if (turn1Round === 1) {
              return {
                model: 'llama-3.3-70b-versatile',
                choices: [
                  {
                    finish_reason: 'tool_calls',
                    message: {
                      role: 'assistant',
                      content: '',
                      tool_calls: [
                        {
                          id: 'pg_prep_1',
                          type: 'function',
                          function: {
                            name: 'prepare_customer_order',
                            arguments: JSON.stringify({
                              packageId: pkgId,
                              guestCount: 100,
                              addedMenuItemIds: [sweetId],
                              customerName: 'Ramesh Rao',
                              phone: '+91 99887 76655',
                              eventType: 'Housewarming',
                              eventDate: '2026-12-28',
                              eventTime: '12:00',
                              venue: 'Beach Road Hall, Vizag',
                              mealType: 'Lunch',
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
                    content:
                      'Your Coastal Pure Veg menu with Bobbatlu for **100 guests** totals **₹32,300** after 5% bulk discount. Please confirm to submit.',
                  },
                },
              ],
            };
          },
        },
      },
    }));

    const prepRes = await apiFetch(baseUrl, '/public/agent/chat', {
      method: 'POST',
      body: {
        message: 'Prepare Coastal Pure Veg + Bobbatlu for 100 guests for Ramesh Rao (+91 99887 76655) Housewarming on 2026-12-28 12:00 at Beach Road Hall.',
      },
    });
    assert.equal(prepRes.status, 200);
    const { conversationId, sessionToken } = prepRes.json.data;
    assert.equal(prepRes.json.data.cards.confirmationCard.breakdown.finalEstimatedAmount, 32300);

    // Confirm conversation saved in PostgreSQL and no Order created yet
    const dbConvoBefore = await prisma.customerConversation.findUnique({ where: { id: conversationId } });
    assert.ok(dbConvoBefore);
    assert.equal(dbConvoBefore.submittedOrderNumber, null);
    assert.equal(await prisma.order.count(), 0);

    // 3. Turn 2: Customer confirms verbally via Groq -> LLM calls submit_customer_order(confirmed: true)
    let turn2Round = 0;
    setGroqClientFactory(() => ({
      chat: {
        completions: {
          create: async () => {
            turn2Round += 1;
            if (turn2Round === 1) {
              return {
                model: 'llama-3.3-70b-versatile',
                choices: [
                  {
                    finish_reason: 'tool_calls',
                    message: {
                      role: 'assistant',
                      content: '',
                      tool_calls: [
                        {
                          id: 'pg_submit_1',
                          type: 'function',
                          function: {
                            name: 'submit_customer_order',
                            arguments: JSON.stringify({ confirmed: true }),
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
                    content: 'Confirmed! Your catering enquiry has been submitted to Coastal Feast AI.',
                  },
                },
              ],
            };
          },
        },
      },
    }));

    const submitRes = await apiFetch(baseUrl, '/public/agent/chat', {
      method: 'POST',
      body: {
        conversationId,
        sessionToken,
        message: 'Yes, confirmed. Please submit my order.',
      },
    });
    assert.equal(submitRes.status, 200);
    const submittedOrderNo = submitRes.json.data.submittedOrderNumber;
    assert.ok(submittedOrderNo?.startsWith('ORD-'));
    assert.equal(submitRes.json.data.cards.submissionResult.finalEstimatedAmount, 32300);

    // Verify real PostgreSQL persistence on Order and CustomerConversation
    const savedOrder = await prisma.order.findFirst({ where: { orderNumber: submittedOrderNo } });
    assert.ok(savedOrder);
    assert.equal(savedOrder.orderSource, 'CUSTOMER_PORTAL');
    assert.equal(savedOrder.orderStatus, 'Enquiry');
    assert.equal(Number(savedOrder.quotation), 32300);

    const dbConvoAfter = await prisma.customerConversation.findUnique({ where: { id: conversationId } });
    assert.equal(dbConvoAfter.submittedOrderNumber, submittedOrderNo);
  } finally {
    supabaseMock.uninstall();
    resetGroqClientFactory();
    await new Promise((resolve) => server.close(resolve));
    await disconnectDatabase();
    await pgHarness.stop();
    if (savedDemo === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = savedDemo;
    if (savedSignup === undefined) delete process.env.ALLOW_OWNER_SIGNUP;
    else process.env.ALLOW_OWNER_SIGNUP = savedSignup;
    if (savedGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = savedGroqKey;
  }
});
