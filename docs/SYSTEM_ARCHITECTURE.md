# CaterFlow — System & Financial Architecture

CaterFlow is a full-stack multi-tenant catering operations and customer ordering platform designed around deterministic backend calculations, dual-mode storage parity, and resilient Supabase PostgreSQL connectivity.

---

## 1. High-Level Technology Architecture

- **Frontend (`frontend/`)**: React 19, Vite 6, React Router DOM 7, Axios, Lucide React, Recharts, CSS design token system (`tokens.css` / `global.css` / `CustomerPortal.css`).
- **Backend (`backend/`)**: Node.js (ES Modules), Express 4, Zod validation, `@supabase/supabase-js` (Supabase Auth verification), `groq-sdk` (Groq Chat Completions), Prisma ORM `6.19.3`.
- **Database**: Supabase PostgreSQL (`DATABASE_URL` + `DIRECT_URL`), with `@electric-sql/pglite` + `@electric-sql/pglite-socket` running an in-process PostgreSQL wire-protocol server during automated integration tests.

### Dual Storage Contract (`DEMO_MODE`)
- **`DEMO_MODE=false` (Live PostgreSQL + Supabase Auth)**: Full relational persistence across 22 Prisma models.
- **`DEMO_MODE=true` (Development-Only Demo Mode)**: `demoRouter.js` + `demoRepository.js` mirror the identical API response contracts in memory with zero database dependency. `isDemoMode()` automatically blocks demo mode whenever `NODE_ENV=production`.

---

## 2. Deterministic Financial & Pricing Intelligence

A core engineering principle of CaterFlow is that **neither the frontend nor the AI model is trusted to perform authoritative financial math**.

### A. Shared Financial Summary Utilities (`backend/src/utils/financialMetrics.js`)
- `computeOrderOutstanding(order)` and `summarizeOrderFinancials(orders)` enforce one canonical rule across `/api/reports/*`, `operationsService.js`, `demoRepository.js`, and AI agent tools (`get_upcoming_orders`, `get_order_details`, `generate_daily_report`):
  - Excludes `Cancelled` orders from revenue and receivables.
  - `quotedAmount = sum(quotation)`
  - `recordedRevenue = sum(advancePayment)`
  - `outstandingPayments = sum(max(0, quotation - advancePayment))`
- In `analyticsService.getDailyReport` and the `generate_daily_report` agent tool, `dateScopedFinancials` (filtered strictly to `eventDate === targetDate`) is explicitly separated from `overallFinancials` (active business orders across all future/past dates), preventing today-only `0` values from misrepresenting overall outstanding receivables.

### B. Custom Menu Pricing & Integer-Safe Paise Engine (`pricingEngine.js`, `discountEngine.js`)
- Uses `toPaise(rupees)` / `fromPaise(paise)` integer arithmetic to eliminate IEEE-754 floating-point drift.
- Validates Veg-package dietary rules (rejecting Non-Veg items inside Pure Veg packages), unavailable/archived dishes, duplicate selections, mandatory item locks, replacement group rules, and package-specific overrides (`packagePriceOverrides`).
- **Bulk Order Discounts**: `evaluateBulkDiscount` selects at most **one** highest-priority eligible `BulkDiscountRule` matching guest count thresholds (`minGuests`/`maxGuests`), active window (`startDate`/`endDate`), package type, and event type — capping discounts to the eligible subtotal and rejecting negative totals.
- **Historical Price Snapshots**: Confirmed quotations and orders persist `pricingSnapshot`, `originalSubtotal`, `discountAmount`, and `appliedDiscountSnapshot` on the `Order` record so future catalogue/discount edits never mutate historical quotes.

### C. Approved-Recipe Ingredient & Cost Estimation (`ingredientCalculationService.js`, `analyticsService.js`)
- Ingredient scaling scales `recipe.ingredients` strictly for recipes with `approvalStatus === 'approved'`, applying serving factors and unit normalization (`kg`↔`g`, `L`↔`mL`, `units` via `units.js`).
- `computeFinancialMetrics` strictly separates **actual recorded expenses** (received `PurchaseRequest` items + `wastage` `StockTransaction` records) from **estimated expenses** (computed only when 100% of an order's selected menu has approved recipes).

---

## 3. Supabase PostgreSQL Resilience & Server Lifecycle

### Connection Hardening (`backend/src/config/db.js`)
- `normalizePostgresUrl` automatically configures Supabase host strings (`*.supabase.co`, `*.pooler.supabase.com`) with `sslmode=require`, `connect_timeout=15`, `pool_timeout=20`, bounded `connection_limit=5` (for poolers), and `pgbouncer=true` on port `6543`, while leaving local/test URLs untouched.
- A lightweight model proxy retries **only read-only Prisma queries** (`findUnique*`, `findFirst*`, `findMany`, `count`, `aggregate`, `groupBy`) up to 2 times on transient socket resets (`P1001`, `P1008`, `P1017`, `P2024`, `ConnectionReset` / OS `10054`) while preserving native `PrismaPromise` return types for atomic array `$transaction([...])` batching and never swallowing non-transient or exhausted errors (`503 DATABASE_UNAVAILABLE`).

### Single-Instance Server Management (`backend/src/server.js`, `backend/scripts/dev.js`)
- Serialized file watcher restarts wait for clean child exit before respawning, preventing zombie Node processes and port `5000` collisions.
- Handles `EADDRINUSE` with actionable PID lookup diagnostics and shuts down cleanly on `SIGINT`/`SIGTERM` by closing HTTP sockets and disconnecting Prisma.

---

## 4. Database Schema Overview (`backend/prisma/schema.prisma`)

CaterFlow defines **22 PostgreSQL models** with `businessId` foreign-key scoping and relational indexes:

- **Identity & Tenant**: `Business`, `User` (linked via `supabaseUserId`), `StaffInvitation`
- **Customer Catalogue & Pricing**: `MenuItem`, `CateringPackage`, `CateringPackageItem`, `BulkDiscountRule`
- **Customers, Orders & Events**: `Customer`, `Order` (with `orderSource`, `pricingSnapshot`, `appliedDiscountSnapshot`, `trackingToken`, `idempotencyKey`), `Event`
- **Culinary & Inventory**: `Recipe`, `Supplier`, `Ingredient`, `StockReservation`, `StockTransaction` (with unique `[businessId, idempotencyKey]`), `PurchaseRequest`
- **Workforce & Audit**: `StaffTask`, `PrepTaskTemplate`, `ActivityLog`
- **Agentic AI**: `AgentConversation`, `ApprovalRequest`, `CustomerConversation`
