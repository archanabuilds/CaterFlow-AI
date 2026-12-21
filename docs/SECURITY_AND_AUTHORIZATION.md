# CaterFlow — Security, Authorization & Tenant Isolation

CaterFlow enforces defense-in-depth across REST endpoints, AI agent orchestration, deterministic pricing engines, and database queries. The AI model cannot bypass backend authentication, RBAC permissions, business tenant boundaries, or approval rules.

---

## 1. Authentication Architecture (Supabase Auth)

Implemented across `backend/src/config/supabase.js`, `backend/src/services/authService.js`, and `backend/src/middleware/auth.js`:

- **Server-Side Token Verification**:
  - Client sessions use Supabase Auth (`SUPABASE_URL` + `SUPABASE_PUBLISHABLE_KEY`).
  - `SUPABASE_SECRET_KEY` and `GROQ_API_KEY` reside exclusively on the backend (`backend/.env`) and are never included in Vite client bundles or `/api/auth/config`.
  - Every protected request extracts the credential from `Authorization: Bearer <token>` or the HttpOnly cookie `caterflow_token` (`extractAuthToken`) and verifies it server-side via `verifySupabaseAccessToken(token)` (`supabaseAdmin.auth.getUser(token)`).
- **Authoritative Role & Tenant Lookup**:
  - `resolveCaterFlowUserFromSupabase(authUser)` looks up the verified `supabaseUserId` in PostgreSQL `User`.
  - `req.user` and `req.businessId` are derived strictly from PostgreSQL (`user.businessId`, `user.role`, `user.isActive`) — client-submitted `role` or `businessId` fields are ignored/stripped (`sanitizeBusinessPayload`).
- **Production Demo Guard**:
  - `isDemoMode()` (`backend/src/config/env.js`) automatically evaluates to `false` when `NODE_ENV === 'production'`.
  - `auth.js` and `routes/index.js` explicitly reject `demo_*` tokens and demo credentials outside non-production `DEMO_MODE=true`.

---

## 2. Role-Based Access Control (RBAC)

Every route enforces `authenticate` + `authorize(...roles)` (`backend/src/middleware/auth.js`):

| Role | Operational Scope | AI Agent Access | Approval Decision Authority |
|---|---|---|---|
| `owner` | Full business administration, settings, staff & invitations, bulk discounts, orders, reports, inventory, procurement | Full 20-tool Operations Agent | **Yes** — sole role permitted on `POST /api/agent/approvals/:id/decision` and `PATCH /api/purchases/:id/approval` |
| `manager` | Orders, quotations, menus/packages, bulk discounts, inventory, procurement drafts, tasks, events, reports | Full 20-tool Operations Agent | **No** — blocked (`403 FORBIDDEN`); high-impact actions queue `ApprovalRequest` for Owner |
| `kitchen_staff` | Menus, recipes, order ingredient calculations, event calendar, assigned tasks | **Blocked** (`403 FORBIDDEN`) | No |
| `inventory_staff` | Ingredients, stock adjustments/reservations, suppliers, purchase requests | **Blocked** (`403 FORBIDDEN`) | No |
| *Public Customer* | Public `/api/public/*` storefront endpoints only | 9-tool restricted Customer Concierge | No (can only prepare & submit `Enquiry` orders) |

---

## 3. AI Agent Guardrails & Isolation Boundaries

### Internal Operations Agent (`toolExecutor.js`)
1. **Role Gate**: `runAgentChat` and `runSecureToolExecution` both reject non-`owner`/`manager` callers before touching Groq or tools.
2. **Blocked Tool Filter**: `BLOCKED_PRIVILEGED_OR_RAW_TOOLS` blocks any raw query or self-approval invocation (`execute_sql`, `raw_sql`, `run_query`, `prisma_query`, `approve_purchase_request`, `reject_purchase_request`, `decide_approval`, etc.).
3. **Tenant Override Rejection**: If arguments contain a `businessId` value not matching authenticated `context.businessId`, execution terminates immediately with `400/403 TENANT_ISOLATION_VIOLATION` (`delete candidateArgs.businessId`).
4. **Schema Validation**: Every tool has an explicit Zod schema (`formatZodIssues`) returning sanitized `INVALID_TOOL_ARGUMENTS` errors when malformed.
5. **Sensitive Data & Secret Masking**: `groqService.js`, `toolExecutor.js`, and `errorHandler.js` redact any `gsk_*` API keys and internal SQL stack details from returned errors.

### Customer Concierge Separation (`customerAgentTools.js`)
- Enforces `CUSTOMER_ALLOWED_TOOL_NAMES` allowlist (`9` tools); any other tool name throws `403 CUSTOMER_TOOL_FORBIDDEN`.
- Returns only active, customer-visible catalogue items (`isArchived = false`, `isAvailable = true`, `isCustomerVisible !== false`).
- Never exposes `unitCost`, `estimatedBatchCost`, supplier lists, inventory quantities, purchase requests, staff records, internal notes, or other customers' orders.
- Protects `CustomerConversation` history using cryptographic `sessionToken` (`cs_<random>`) validation (`loadScopedCustomerConversation`).

---

## 4. Abuse Protection, Rate Limiting & Idempotency

Implemented in `backend/src/middleware/rateLimit.js`, `backend/src/routes/publicRoutes.js`, and `backend/src/utils/requestIdempotency.js`:

- **IP Rate Limiters**:
  - Global `/api`: `600` requests / min
  - Authentication `/api/auth`: `120` requests / min
  - Customer AI Chat & Confirm (`/api/public/agent/chat`, `/api/public/agent/confirm-order`): `35` requests / min
  - Public Order Submission (`POST /api/public/orders`): `30` requests / min
  - Public Tracking & Conversation Fetch: `60` requests / min
- **Idempotency Protection**:
  - `POST /api/inventory` and `POST /api/orders` extract `Idempotency-Key` / `idempotencyKey`, fingerprint normalized payloads (SHA-256), coalesce concurrent duplicates, cache results for 15 minutes, return `409 IDEMPOTENCY_KEY_REUSE` if reused with altered data, and recover committed records via `ActivityLog.metadata` if `P2002` or a restart occurs.
  - `POST /api/public/orders` (`customerOrderService.js`) stores per-order `idempotencyKey` on `Order` so repeated clicks or AI retries deduplicate cleanly.
- **Secure Public Order Tracking**:
  - Enquiries submitted via portal or Customer AI receive an unguessable cryptographic `trackingToken` (`trk_...`) instead of exposing private orders by predictable numeric IDs.
