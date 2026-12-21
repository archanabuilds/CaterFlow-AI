# CaterFlow — An Agentic AI-Powered Catering Business Management Platform

**CaterFlow** is an Agentic AI-powered catering operations and customer ordering platform designed for full-lifecycle catering workflows—from public menu customization and bulk discount pricing to recipe-driven ingredient planning, procurement approvals, staff coordination, and financial reporting.

Rather than bolting a generic text chatbot onto static pages, CaterFlow embeds **two strictly isolated Groq tool-calling AI agents** directly into its backend domain architecture, allowing operators and customers to trigger real, validated backend operations safely across **Supabase PostgreSQL**, **Prisma ORM**, and **Supabase Auth**.

> **Deep-Dive Technical Documentation**
> - [Agentic AI Architecture](docs/AGENT_ARCHITECTURE.md) — Multi-round Groq orchestration, prompt grounding, confirmation gates & `ApprovalRequest` lifecycle
> - [Agent Tools Reference](docs/AGENT_TOOLS.md) — Complete specification of all 20 Operations Agent tools & 9 Customer Concierge tools
> - [Security & Authorization](docs/SECURITY_AND_AUTHORIZATION.md) — Supabase Auth, RBAC, tenant isolation, Zod guardrails, idempotency & rate limiting
> - [System & Financial Architecture](docs/SYSTEM_ARCHITECTURE.md) — Deterministic pricing/discount/financial engines, Supavisor resilience & 22-model schema

---

## 1. Agentic AI Overview

CaterFlow operates **two distinct agent runtimes** powered strictly by the official **`groq-sdk`** (`GROQ_MODEL`, defaulting to `llama-3.3-70b-versatile`) with `GROQ_API_KEY` held exclusively server-side:

| Agent Runtime | Endpoint Prefix | Persona & Purpose | Registered Tools | Isolation & Guardrails |
|---|---|---|---|---|
| **Internal Operations Agent** | `/api/agent/*` | Operational copilot for Owners & Managers: orders, recipe scaling, inventory shortages, draft procurement, tasks, events, financial summaries | **20 tools** (+ 8 aliases) | Supabase Auth + `owner`/`manager` RBAC, `businessId` lock, raw SQL/self-approval blocklist, preview-before-write (`confirmed=false` → `true`), human `ApprovalRequest` queue |
| **Customer Catering Concierge** | `/api/public/agent/*` | Storefront concierge: Veg/Non-Veg package comparison, budget verification, live dish customization, bulk discounts, enquiry submission | **9 tools** | Strict tool allowlist (`403 CUSTOMER_TOOL_FORBIDDEN`), zero access to supplier/ingredient costs or staff data, IP rate limits (`35/min`), `sessionToken`-scoped conversations, explicit confirmation before submit |

---

## 2. Why CaterFlow Is More Than a Chatbot

| Typical AI Chatbot | CaterFlow Agentic AI Architecture |
|---|---|
| Generates freeform text answers from prompt memory | Chains up to **6 iterative Groq tool-calling rounds** (`tool_choice: 'auto'`) against live Prisma/PostgreSQL services |
| Cannot inspect or alter real operational records | Reads real orders, stock reservations, recipes, suppliers, and staff schedules; creates verified orders, purchase drafts, and tasks |
| Prone to arithmetic hallucinations on totals & balances | Delegates all pricing, paise-level bulk discounts, recipe scaling, and outstanding receivables to deterministic backend engines |
| Unconstrained tool access or prompt-injection risk | Server-derived `req.businessId`, Zod schema validation on every tool argument, explicit `BLOCKED_PRIVILEGED_OR_RAW_TOOLS` list |
| Blindly executes destructive mutations | Enforces **two-step previews** (`confirmed: false` → `confirmed: true`) and queues **Owner-only `ApprovalRequest`** records for high-impact actions |

---

## 3. Key Agentic AI Capabilities

- **End-to-End Operations Chaining**: A single request such as *"Check inventory and prepare purchases for tomorrow"* triggers multi-step tool resolution across upcoming orders (`get_upcoming_orders`), deterministic recipe scaling (`calculate_ingredients`), live stock availability minus reservations (`check_inventory`), supplier lookup (`list_suppliers`), and draft purchase preparation (`create_purchase_request`).
- **Human-in-the-Loop Governance**: Purchase approvals and high-impact order transitions (`Confirmed`, `Cancelled`) queue a persistent `ApprovalRequest` that only an authenticated human **`owner`** can approve or reject (`POST /api/agent/approvals/:id/decision`).
- **Deterministic Recipe Coverage Gate**: `calculate_ingredients` and cost estimation only run against recipes with `approvalStatus === 'approved'`, preventing unverified kitchen drafts from corrupting inventory plans.
- **Customer Budget & Menu Configurator**: In the customer portal, `get_available_packages` and `calculate_customized_menu_price` test real per-plate add-ons, removal credits, dietary eligibility (blocking Non-Veg dishes in Veg packages), and bulk discount tiers before claiming a budget fits.
- **Idempotent Mutation Replay**: Both `toolExecutor.js` (15-minute SHA-256 conversation mutation cache) and HTTP write controllers (`requestIdempotency.js`) prevent duplicate orders, tasks, or inventory items during network retries.
- **Conversation Persistence**: Scoped per user (`AgentConversation`) for internal operators and per cryptographic `sessionToken` (`CustomerConversation`) for public portal visitors.

---

## 4. Agent Architecture Diagram

The AI model never queries PostgreSQL directly and never receives database credentials. All reads, mutations, and financial numbers flow through validated backend services:

```mermaid
flowchart TB
  U["User (Owner / Manager or Public Customer)"] --> R["Express API Route + Rate Limiter"]
  R --> Auth["Auth & Scope Guard (Supabase Auth + Postgres User / Public sessionToken)"]
  Auth --> Orch["Agent Orchestrator (agentService.js / customerAgentService.js)"]
  Orch --> Prompt["System Instructions + Role/Allowlist Tool Definitions"]
  Prompt --> Groq["Groq Chat Completions API (groq-sdk)"]
  Groq -->|Synthesized Markdown + UI Cards| U
  Groq -->|tool_calls JSON| Exec["Secure Tool Executor (toolExecutor.js / customerAgentTools.js)"]
  Exec --> Val["RBAC + Tenant Lock + Blocklist + Zod Validation + Dedupe Cache"]
  Val --> Engines["Domain Services & Deterministic Engines (Pricing, Discounts, Financial Metrics, Recipe Scaling)"]
  Engines --> DB[("Supabase PostgreSQL via Prisma (or DEMO_MODE Repository)")]
  DB --> Engines
  Engines --> Exec
  Exec -->|Verified JSON Tool Result| Orch
  Orch -->|Tool Observation| Groq
```

---

## 5. Tool Calling and Execution Architecture

- **Internal Operations Registry (`backend/src/agent/agentTools.js`)**: 20 tools covering Orders (`create_order`, `get_upcoming_orders`, `get_order_details`, `update_order_status`), Menus & Recipes (`get_menu_items`, `get_recipe_details`, `calculate_ingredients`), Inventory & Procurement (`check_inventory`, `get_low_stock_items`, `get_stock_history`, `list_suppliers`, `create_purchase_request`, `get_pending_approvals`, `get_purchase_requests`), Staff & Tasks (`get_staff_availability`, `create_kitchen_task`, `get_pending_tasks`, `get_overdue_tasks`), and Analytics (`generate_event_report`, `generate_daily_report`).
- **Customer Concierge Registry (`backend/src/agent/customerAgentTools.js`)**: 9 restricted tools (`get_available_packages`, `get_package_details`, `get_available_menu_items`, `get_menu_item_details`, `calculate_customized_menu_price`, `calculate_bulk_discount`, `get_customer_quotation`, `prepare_customer_order`, `submit_customer_order`) that emit structured UI card effects (`recommendations`, `quotePreview`, `confirmationCard`, `submissionResult`).
- **Explicit Tool Guardrails (`backend/src/agent/toolExecutor.js`)**:
  1. Rejects non-`owner`/`manager` callers on internal tools.
  2. Blocks `execute_sql`, `raw_sql`, `run_query`, `prisma_query`, `approve_purchase_request`, `reject_purchase_request`, `decide_approval`.
  3. Strips/rejects any model-supplied `businessId` mismatch (`TENANT_ISOLATION_VIOLATION`).
  4. Validates arguments with Zod (`INVALID_TOOL_ARGUMENTS`).
  5. Redacts `gsk_*` secrets and raw SQL details from any surfaced errors.

See the complete parameter-by-parameter specification in [docs/AGENT_TOOLS.md](docs/AGENT_TOOLS.md).

---

## 6. Security and Tenant Isolation

- **Supabase Auth Verification**: Clients sign in via Supabase Auth (`SUPABASE_URL` + `SUPABASE_PUBLISHABLE_KEY`). Backend `authenticate` middleware (`backend/src/middleware/auth.js`) verifies the token server-side via `supabaseAdmin.auth.getUser(token)` using `SUPABASE_SECRET_KEY` (kept strictly server-side) and resolves the active `User`, `role`, and `businessId` directly from PostgreSQL.
- **Role-Based Access Control (`owner`, `manager`, `kitchen_staff`, `inventory_staff`)**: Enforced across routes and agent tools; `owner`-only sign-off is required for purchase approvals, agent approval decisions, and business settings.
- **Multi-Tenant Isolation**: Every Prisma query filters by server-derived `req.businessId`; cross-tenant resource lookups return `404` / `403`.
- **Public Abuse Protection**: IP rate limiters (`public_order_submit`: 30/min, `public_customer_ai`: 35/min, `public_order_track`: 60/min), idempotent customer/inventory/order creation, and unguessable `trackingToken` order tracking.
- **Production Safety**: `NODE_ENV=production` unconditionally disables `DEMO_MODE` and `demo_*` session tokens.

See [docs/SECURITY_AND_AUTHORIZATION.md](docs/SECURITY_AND_AUTHORIZATION.md) for details.

---

## 7. Financial Intelligence

CaterFlow prevents both frontend tampering and LLM math errors by centralizing financial rules on the backend:

- **Shared Receivable Metrics (`backend/src/utils/financialMetrics.js`)**: `computeOrderOutstanding` and `summarizeOrderFinancials` power `/api/reports/*`, `operationsService.js`, `demoRepository.js`, and AI agent tools alike—excluding `Cancelled` orders and enforcing `outstandingPayments = sum(max(0, quotation - advancePayment))`.
- **Date-Scoped vs. Overall Clarity**: `generate_daily_report` returns both `dateScopedFinancials` (events on `targetDate`) and `overallFinancials` (all active orders) alongside `agentInstructions.js` rules forbidding the model from independently subtracting or guessing totals.
- **Integer-Safe Pricing & Bulk Discounts (`pricingEngine.js`, `discountEngine.js`)**: Computes paise-level (`toPaise` / `fromPaise`) per-plate customizations, replacement deltas, and priority-ordered non-stackable bulk discount rules (`percentage` or `fixed_amount`), saving immutable snapshots (`pricingSnapshot`, `appliedDiscountSnapshot`) on confirmed quotations and orders.

---

## 8. Business Management Modules

Alongside the Agentic AI core, CaterFlow provides complete catering operations and storefront interfaces:

- **Public Customer Portal (`/customer`, `/customer/packages`, `/customer/menu`, `/customer/order`, `/customer/track`)**: Standalone layout with Veg/Non-Veg packages, categorized food catalogue, real curated dish photography (`FoodImage` + `foodImageCatalog.js`), live customizer, bulk discount breakdown, idempotent order enquiry, token-based tracking, and Customer AI drawer.
- **Orders & Enquiry Pipeline (`/orders`)**: Unified view of `Admin-created`, `Customer portal`, and `AI-assisted` orders with pending enquiry badges, quotation editing, lifecycle transitions, payment logging, and recipe ingredient calculation.
- **Menu, Packages & Recipes (`/menu-recipes`)**: Package builder, per-plate dish adjustments, photo URL manager, and recipe approval workflow (`pending` → `approved`).
- **Bulk Discount Rules (`/bulk-discounts`)**: Configurable guest-count tiers, package/event eligibility, date ranges, priorities, and manual override auditing.
- **Inventory & Procurement (`/inventory`, `/procurement`)**: Ingredient stock levels, active `StockReservation` tracking, idempotent creation/adjustments, suppliers, and Owner-gated `PurchaseRequest` lifecycles.
- **Staff Tasks, Event Calendar & Reports (`/staff-tasks`, `/event-calendar`, `/reports`, `/settings`)**: Task assignment, multi-event date conflict alerts, CSV exports, printable reports, and staff invitation management.

---

## 9. Technology Stack

| Layer | Technologies |
|---|---|
| **AI & Tool Calling** | Groq API via official `groq-sdk` (`llama-3.3-70b-versatile` default, server-side `GROQ_API_KEY`) |
| **Backend** | Node.js (ESM), Express 4, Zod, CORS |
| **Database & ORM** | Supabase PostgreSQL, Prisma ORM `6.19.3`, `@electric-sql/pglite` (in-process Postgres test harness) |
| **Authentication** | Supabase Auth (`@supabase/supabase-js`) with HttpOnly cookies & Bearer verification |
| **Frontend** | React 19, Vite 6, React Router DOM 7, Axios, Lucide React, Recharts |

---

## 10. Application Architecture

```text
catering/
├── .gitignore                        # Ignores .env*, node_modules, dist, build, *.log, *.db, *.sqlite
├── README.md                         # Showcase & setup overview
├── docs/
│   ├── AGENT_ARCHITECTURE.md         # Dual-agent loop, prompts, human approval & conversation flow
│   ├── AGENT_TOOLS.md                # 20 Ops tools + 9 Customer tools reference
│   ├── SECURITY_AND_AUTHORIZATION.md # Supabase Auth, RBAC, tenant lock, Zod & rate limiting
│   └── SYSTEM_ARCHITECTURE.md        # Financial engines, DB resilience, schema & dual-mode parity
├── backend/
│   ├── .env.example                  # Safe placeholder environment variables
│   ├── scripts/dev.js                # Serialized single-instance backend watcher
│   ├── prisma/
│   │   ├── schema.prisma             # 22 multi-tenant PostgreSQL models
│   │   └── migrations/               # Sequential Prisma SQL migrations
│   ├── src/
│   │   ├── agent/                    # Internal Ops & Customer Concierge orchestration + tools
│   │   ├── config/                   # Env validation, Supabase client & Supavisor retry wrapper
│   │   ├── controllers/              # Express route controllers
│   │   ├── demo/                     # Development-only in-memory repository & router
│   │   ├── middleware/               # Auth, RBAC, Zod validation, rate limits, error sanitization
│   │   ├── routes/                   # Modular /api route mounts
│   │   ├── services/                 # Pricing, discounts, analytics, Groq, orders, inventory, etc.
│   │   ├── utils/                    # financialMetrics, requestIdempotency, foodImageCatalog, units
│   │   └── validators/               # Zod schemas
│   └── tests/                        # 16 Node.js test suites (PGlite + Demo + Agent + Security)
└── frontend/
    ├── .env.example                  # Safe frontend placeholders
    └── src/
        ├── components/               # CustomerLayout, CustomerAssistantDrawer, FoodImage, UI kit
        ├── pages/                    # AIAgentPage, Customer Portal pages & Admin operations pages
        └── services/                 # Axios API wrappers with targeted write idempotency & timeouts
```

---

## 11. Database Design Overview

Defined in [backend/prisma/schema.prisma](backend/prisma/schema.prisma) across **22 models**:
- **Tenancy & Access**: `Business`, `User` (`supabaseUserId`), `StaffInvitation`
- **Storefront & Pricing**: `MenuItem`, `CateringPackage`, `CateringPackageItem`, `BulkDiscountRule`
- **Orders & Events**: `Customer`, `Order` (tracks `orderSource`, `pricingSnapshot`, `appliedDiscountSnapshot`, `trackingToken`, `idempotencyKey`), `Event`
- **Supply Chain & Kitchen**: `Recipe`, `Supplier`, `Ingredient`, `StockReservation`, `StockTransaction`, `PurchaseRequest`, `StaffTask`, `PrepTaskTemplate`
- **Agentic AI & Audit**: `AgentConversation`, `ApprovalRequest`, `CustomerConversation`, `ActivityLog`

---

## 12. Screenshots & Visual Surfaces

The application includes two distinct responsive UI experiences served from the frontend build:
- **Admin AI Workspace (`/ai-agent`)**: Natural-language operations chat, suggested operational workflows, pending confirmation previews, and human Owner `ApprovalRequest` decision cards.
- **Public Customer Storefront (`/customer`, `/customer/packages`, `/customer/menu`, `/customer/order`, `/customer/track`)**: Catering hero showcase, Veg/Non-Veg package cards, categorized food catalogue with real photography, live per-plate customizer & discount estimator, and the slide-over Customer Catering Concierge drawer.
- **Operations Management (`/dashboard`, `/orders`, `/menu-recipes`, `/bulk-discounts`, `/inventory`, `/procurement`, `/staff-tasks`, `/event-calendar`, `/reports`, `/settings`)**: Full-lifecycle catering operations dashboard and reports.

*(Static screenshot binaries are not tracked in Git at this time; verified UI screenshots can be placed under `docs/screenshots/` and linked here.)*

---

## 13. Installation and Local Setup

### Prerequisites
- **Node.js 20+** and **npm 10+**
- **Supabase Project** (PostgreSQL + Supabase Auth) — or run in `DEMO_MODE=true` for database-free local testing
- **Groq API Key** (`GROQ_API_KEY`) for AI agent workflows

### Setup Steps
```bash
# 1. Install backend dependencies
cd backend
npm install
cp .env.example .env

# 2. Install frontend dependencies
cd ../frontend
npm install
cp .env.example .env
```

---

## 14. Environment Variable Configuration

### `backend/.env` (`backend/.env.example`)
| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Supabase PostgreSQL connection string (Pooler / Session mode) |
| `DIRECT_URL` | Supabase direct or session pooler connection string for Prisma migrations |
| `SUPABASE_URL` | Your Supabase project URL (`https://<project-ref>.supabase.co`) |
| `SUPABASE_PUBLISHABLE_KEY` | Public Supabase publishable/anon key (also exposed safely via `/api/auth/config`) |
| `SUPABASE_SECRET_KEY` | Server-only Supabase secret/service key (never exposed to React) |
| `PORT` | Backend HTTP port (default `5000`) |
| `NODE_ENV` | `development` or `production` (`production` forces `DEMO_MODE=false`) |
| `FRONTEND_URL` | Allowed CORS origin (default `http://localhost:5173`) |
| `DEMO_MODE` | `false` for live Supabase PostgreSQL & Auth, `true` for in-memory dev demo mode |
| `ALLOW_OWNER_SIGNUP` | Enable/disable `/api/auth/register` (`true` / `false`) |
| `OWNER_REGISTRATION_KEY` | Optional shared key required during owner signup |
| `GROQ_API_KEY` | Server-side Groq API key (`groq-sdk`) |
| `GROQ_MODEL` | Groq model ID (default `llama-3.3-70b-versatile`) |

### `frontend/.env` (`frontend/.env.example`)
| Variable | Purpose |
|---|---|
| `VITE_API_BASE_URL` | Backend API base path (default `/api`, proxied by Vite in dev) |
| `VITE_SUPABASE_URL` | Optional explicit Supabase URL (auto-loaded from `/api/auth/config` if blank) |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Optional explicit publishable key (auto-loaded from `/api/auth/config` if blank) |

---

## 15. Running the Application

1. **Apply database migrations** (when `DEMO_MODE=false`):
   ```bash
   cd backend
   npx prisma generate
   npx prisma migrate deploy
   ```
2. **Start the backend API (`http://localhost:5000`)**:
   ```bash
   cd backend
   npm run dev
   ```
   *(Or `npm start` for non-watch startup.)*
3. **Start the frontend (`http://localhost:5173`)** in a second terminal:
   ```bash
   cd frontend
   npm run dev
   ```
4. **Open**:
   - Customer Portal: `http://localhost:5173/customer`
   - Admin / Operations Login: `http://localhost:5173/login` (`/register-owner` or the login registration modal creates a new Owner workspace when `DEMO_MODE=false`)

---

## 16. Testing and Verification

CaterFlow includes comprehensive integration, unit, security, and agent tests covering PostgreSQL (`@electric-sql/pglite`), `DEMO_MODE`, Groq tool calling, pricing/discount math, idempotency, and server process safety:

```bash
# Backend integration, agent, pricing, security & stabilization suite (16 files)
npm --prefix backend test

# Frontend UI, RBAC, DietaryIndicator & FoodImage component suite
npm --prefix frontend test

# Production Vite bundle check
npm --prefix frontend run build
```

---

## 17. Future Improvements

- **Automated Email / SMS / WhatsApp Dispatch**: Connect transactional delivery providers (e.g., Resend / Twilio) to complement the current in-app customer tracking and enquiry notification workflow.
- **Persistent Server-Restart Idempotency Store**: Move HTTP `Idempotency-Key` response caching from process memory + `ActivityLog` fallback into a dedicated PostgreSQL idempotency table for multi-instance horizontal scaling.
- **Vendor Price & PO Automation**: Support supplier quotation comparison and PDF purchase order generation directly from approved `PurchaseRequest` records.
- **Code Splitting**: Split large Recharts / page chunks in Vite (`manualChunks`) to reduce initial client bundle size.

---

## License & Ownership

Built for **CaterFlow AI** — Repository: `https://github.com/archanabuilds/CaterFlow-AI`.
