# CaterFlow AI

Full-stack, AI-powered catering operations and customer ordering platform built for **Annapurna Catering, Rajahmundry**.

CaterFlow AI combines two distinct experiences backed by one unified API and database:
1. **Public Customer Catering Portal (`/customer`)** — Browse Veg & Non-Veg packages, explore the food catalogue, customize dishes with real-time deterministic pricing, unlock configurable bulk order discounts, submit enquiries, track orders securely, and chat with an isolated Groq AI Catering Concierge.
2. **Role-Based Admin & Operations Platform (`/dashboard`, `/orders`, ...)** — Manage orders, enquiries, quotations, packages, menus, recipe approval gates, deterministic ingredient planning, inventory reservations, suppliers, purchase approvals, staff tasks, event conflict calendars, financial/operational reports, and an internal Groq AI Operations Agent.

---

## Architecture Overview

CaterFlow AI separates the client application and API server:

- **`frontend/`** — React 19 + Vite 6 application (`react-router-dom`, `axios`, `lucide-react`, `recharts`, CSS design tokens)
- **`backend/`** — Node.js + Express 4 REST API (`prisma` + Supabase PostgreSQL, `jsonwebtoken`, `bcrypt`, `zod`, `groq-sdk`)

### Dual Storage Modes
- **PostgreSQL / Supabase Mode (`DEMO_MODE=false`)** — Full persistence via Prisma ORM against Supabase PostgreSQL (and `@electric-sql/pglite` in automated integration tests).
- **Temporary Development Demo Mode (`DEMO_MODE=true`)** — Isolated in-memory demo repository for local development without a database connection (strictly disabled when `NODE_ENV=production`).

---

## Key Features

### Customer Portal (`/customer/*`)
- **Separate Customer Layout & Storefront** (`/customer`): Modern catering landing page showcasing business details, featured packages, and categories without exposing admin navigation or internal cost/staff data.
- **Catering Packages** (`/customer/packages`): Browse active Veg and Non-Veg packages with descriptions, base per-plate prices, minimum guest counts, default items, and imagery.
- **Food Catalogue** (`/customer/menu`): Filterable dishes across configurable categories (Welcome Drinks, Starters, Main Course, Rice & Biryani, Breads, Desserts, Ice Creams, Beverages, etc.) with Veg/Non-Veg dietary indicators, allergen notes, and per-plate price adjustments.
- **Live Menu Customization & Deterministic Pricing** (`/customer/order`): Add, remove, or replace package dishes with immediate backend-verified pricing breakdowns (never trusting client-submitted totals).
- **Configurable Bulk Order Discounts**: Automatically applies active guest-count discount tiers (percentage or fixed amount) and shows transparent pre-discount, savings, and final estimated totals.
- **Idempotent Order Submission & Secure Tracking** (`/customer/track`): Rate-limited enquiry submission (`CUSTOMER_PORTAL` source, initial `ENQUIRY` status) returning an order reference and tracking token without exposing internal notes or predictable IDs.
- **Customer AI Concierge**: Built-in drawer assistant powered by Groq (`groq-sdk`) using strictly public-safe tools (`get_available_packages`, `calculate_customized_menu_price`, `calculate_bulk_discount`, `prepare_customer_order`, `submit_customer_order`, etc.) with explicit user confirmation before order submission.

### Admin & Operations Panel
- **Authentication, Multi-Tenancy & RBAC**: JWT authentication stored in HttpOnly cookies with server-derived `businessId` isolation and four roles (`owner`, `manager`, `kitchen_staff`, `inventory_staff`), plus owner signup controls and staff invitations.
- **Order & Enquiry Management** (`/orders`): Unified order pipeline displaying `Admin-created`, `Customer portal`, and `AI-assisted` badges, pending enquiry alerts, quotation editing/sending, lifecycle transitions, payment recording, and recipe-based ingredient calculations.
- **Menu, Packages & Recipes** (`/menu-recipes`): Manage customer-visible dishes, category pricing adjustments, catering packages, dish imagery URLs with live preview/fallback (`FoodImage`), and recipe definitions with an owner/manager approval gate.
- **Bulk Discount Rules** (`/bulk-discounts`): Configure guest-count thresholds, percentage/fixed discounts, package/event eligibility, active status, priority, and effective dates, with snapshot preservation on historical quotes/orders.
- **Inventory & Procurement** (`/inventory`, `/procurement`): Track ingredient stock, minimum thresholds, reservations, stock adjustments/wastage transactions, suppliers, and purchase requests (`draft` → `submitted` → owner-only `approved` → `ordered` → `received`).
- **Staff Tasks & Event Calendar** (`/staff-tasks`, `/event-calendar`): Assign prep/delivery tasks, track completion, and detect scheduling conflicts across venues and dates.
- **Dashboard & Reports** (`/dashboard`, `/reports`): Real-time KPIs, revenue vs. quoted amounts, event cost analysis, wastage, procurement spending, task completion, CSV exports, and printable reports.
- **Internal AI Operations Agent** (`/ai-agent`): Groq-powered assistant with 20 operational tools, explicit confirmation gating for mutations, role enforcement, and `ActivityLog` auditing.

---

## Repository Structure

```text
catering/
├── .gitignore                        # Ignores node_modules, .env files, dist/, logs/
├── package.json                      # Root workspace metadata
├── README.md                         # Project documentation (this file)
│
├── backend/                          # Node.js + Express + Prisma API server
│   ├── .env.example                  # Sample backend environment variables
│   ├── package.json                  # Backend dependencies & scripts (dev, start, test)
│   ├── scripts/
│   │   └── dev.js                    # Single-instance serialized dev watcher (src/ & .env)
│   ├── prisma/
│   │   ├── schema.prisma             # PostgreSQL schema (22 models)
│   │   └── migrations/               # Sequential SQL migrations
│   ├── src/
│   │   ├── app.js                    # Express app setup (CORS, security headers, rate limits, routes)
│   │   ├── server.js                 # HTTP server lifecycle, EADDRINUSE handling, graceful shutdown
│   │   ├── agent/                    # Internal Ops Agent & isolated Customer Concierge (Groq tool calling)
│   │   ├── config/                   # Environment loading & Prisma PostgreSQL connection helpers
│   │   ├── controllers/              # Route handlers for auth, orders, catalogue, pricing, AI, reports, etc.
│   │   ├── demo/                     # In-memory DEMO_MODE repository, seed data & demo router
│   │   ├── middleware/               # Auth/RBAC guards, Zod validation, rate limiting, logging, error handling
│   │   ├── routes/                   # Express route modules mounted under /api
│   │   ├── services/                 # Business logic, pricingEngine, discountEngine, groqService, analytics
│   │   ├── utils/                    # AppError, API responses, cookies, food image catalog, units, snapshots
│   │   └── validators/               # Zod request validation schemas
│   └── tests/                        # Node.js integration & lifecycle test suites (15 test files)
│
└── frontend/                         # React + Vite web application
    ├── .env.example                  # Sample frontend environment variables (VITE_API_BASE_URL)
    ├── index.html                    # HTML entry template
    ├── package.json                  # Frontend dependencies & scripts (dev, build, preview, test)
    ├── vite.config.js                # Vite config (port 5173 + /api proxy to http://localhost:5000)
    ├── public/
    │   └── images/food/              # Local SVG fallback assets for food categories
    ├── src/
    │   ├── App.jsx                   # Customer portal, auth, and role-protected admin routing
    │   ├── main.jsx                  # React entry point
    │   ├── components/
    │   │   ├── auth/                 # ProtectedRoute role guard
    │   │   ├── customer/             # CustomerLayout, CustomerAssistantDrawer, DietaryIndicator, styles
    │   │   ├── layout/               # AppLayout, Sidebar, TopNav, NotificationMenu, PageHeader, Profile
    │   │   └── ui/                   # Reusable UI kit (Button, Card, Modal, Table, FoodImage, Markdown, etc.)
    │   ├── config/                   # Sidebar navigation & role permission helpers
    │   ├── context/                  # AuthContext, CateringDataContext, ToastContext
    │   ├── data/                     # Client-side fallback/mock data structures
    │   ├── hooks/                    # Custom hooks (useAuth, useCateringData, useToast)
    │   ├── pages/
    │   │   ├── auth/                 # LoginPage, RegisterOwnerPage, AcceptInvitePage, AccessDeniedPage
    │   │   ├── customer/             # Landing, Packages, Menu, Order/Customization, Track Order pages
    │   │   └── ...                   # Dashboard, Orders, MenuRecipes, BulkDiscounts, Inventory, Procurement,
    │   │                             # StaffTasks, EventCalendar, Reports, AIAgent, Settings pages
    │   ├── services/                 # Axios API client & endpoint wrappers
    │   ├── styles/                   # Design tokens & global stylesheet
    │   └── utils/                    # Formatters, export helpers & curated food photo mappings
    └── tests/                        # Frontend component tests
```

---

## Frontend Routes & Permissions

| Route | Access | Description |
|---|---|---|
| `/customer` | Public | Customer catering portal landing page |
| `/customer/packages` | Public | Veg & Non-Veg catering packages showcase |
| `/customer/menu` | Public | Customer-visible food catalogue by category |
| `/customer/order` | Public | Package customization, live pricing, bulk discount & submission |
| `/customer/track` | Public | Order reference & token-based tracking |
| `/login`, `/register`, `/accept-invite` | Public | Staff sign-in, owner registration & staff invitation acceptance |
| `/dashboard` | Authenticated | Operational KPIs & quick link to Customer Portal |
| `/ai-agent` | `owner`, `manager` | Internal Groq AI Operations Agent |
| `/orders` | `owner`, `manager` | Orders & customer portal enquiry management |
| `/menu-recipes` | `owner`, `manager`, `kitchen_staff` | Menu items, catering packages & recipes |
| `/bulk-discounts` | `owner`, `manager` | Configurable bulk discount rules |
| `/inventory` | `owner`, `manager`, `inventory_staff` | Ingredients, stock levels & transactions |
| `/procurement` | `owner`, `manager`, `inventory_staff` | Suppliers & purchase requests |
| `/staff-tasks` | `owner`, `manager`, `kitchen_staff` | Kitchen & delivery staff task tracking |
| `/event-calendar` | `owner`, `manager`, `kitchen_staff` | Event schedule & conflict detection |
| `/reports` | `owner`, `manager` | Financial, wastage, procurement & CSV/printable reports |
| `/settings` | `owner` | Business settings & staff management |

---

## Backend API & Database Architecture

### API Route Prefixes (`/api`)
- **Health**: `/api/health`, `/api/health/db`
- **Public Customer Portal**: `/api/public` (storefront, packages, customization options, catalogue, categories, discount tiers, pricing calculation/validation, quotations, idempotent order submission, secure order tracking, and customer AI concierge)
- **Auth & Business**: `/api/auth`, `/api/business`
- **Operations**: `/api/customers`, `/api/orders`, `/api/menu`, `/api/packages`, `/api/discounts`, `/api/recipes`, `/api/inventory`, `/api/suppliers`, `/api/purchases`, `/api/tasks`, `/api/events`, `/api/reports`, `/api/agent`

### Prisma Database Models (`backend/prisma/schema.prisma`)
`Business`, `User`, `StaffInvitation`, `Customer`, `Order`, `MenuItem`, `CateringPackage`, `CateringPackageItem`, `BulkDiscountRule`, `Recipe`, `Supplier`, `Ingredient`, `StockReservation`, `StockTransaction`, `PurchaseRequest`, `Event`, `StaffTask`, `PrepTaskTemplate`, `ActivityLog`, `AgentConversation`, `ApprovalRequest`, `CustomerConversation`.

### AI Tool Isolation (Groq Only)
- Powered strictly by `groq-sdk` (`GROQ_API_KEY` stays server-side; defaults to `llama-3.3-70b-versatile`).
- **Internal Ops Agent (`backend/src/agent/agentTools.js`)**: 20 operational tools (`create_order`, `get_upcoming_orders`, `get_order_details`, `update_order_status`, `get_menu_items`, `get_recipe_details`, `calculate_ingredients`, `check_inventory`, `get_low_stock_items`, `get_stock_history`, `list_suppliers`, `create_purchase_request`, `get_pending_approvals`, `get_purchase_requests`, `get_staff_availability`, `create_kitchen_task`, `get_pending_tasks`, `get_overdue_tasks`, `generate_event_report`, `generate_daily_report`) protected by JWT + RBAC.
- **Customer Concierge (`backend/src/agent/customerAgentTools.js`)**: 9 restricted tools (`get_available_packages`, `get_package_details`, `get_available_menu_items`, `get_menu_item_details`, `calculate_customized_menu_price`, `calculate_bulk_discount`, `get_customer_quotation`, `prepare_customer_order`, `submit_customer_order`) with zero access to inventory costs, suppliers, staff records, or admin data.

---

## Prerequisites

- **Node.js 20+** (tested on Node `v24.22.3`)
- **npm 10+** (tested on npm `11.2.0`)
- **Supabase PostgreSQL** (`DATABASE_URL` & `DIRECT_URL`), **or** `DEMO_MODE=true` for database-free local development
- **Groq API Key** (`GROQ_API_KEY`) for AI assistant features

---

## Local Setup & Running the Project

### 1. Backend Setup (`backend/`)

```bash
cd backend
npm install
cp .env.example .env
```

Configure `backend/.env`:
- `PORT=5000` (default)
- `NODE_ENV=development`
- `FRONTEND_URL=http://localhost:5173`
- `JWT_SECRET=your_strong_random_secret`
- `GROQ_API_KEY=your_groq_api_key`
- `GROQ_MODEL=llama-3.3-70b-versatile`

Choose a data mode in `backend/.env`:

#### Option A: Supabase PostgreSQL Mode
```env
DEMO_MODE=false
DATABASE_URL=your_supabase_pooler_url
DIRECT_URL=your_supabase_direct_postgres_url
```
Generate Prisma Client and apply migrations:
```bash
npx prisma generate
npx prisma migrate deploy
```

#### Option B: Temporary Development Demo Mode (No DB Required)
```env
DEMO_MODE=true
```
In `DEMO_MODE=true` during development, the login screen offers the demo owner account (`demo@caterflow.local` / `Demo@12345`). `DEMO_MODE` is automatically disabled when `NODE_ENV=production`.

Start the backend (single-instance watch runner on port `5000` with graceful `SIGINT` shutdown and clear `EADDRINUSE` diagnostics):
```bash
npm run dev
```
*(Or use `npm start` to run `node src/server.js` without file watching.)*

### 2. Frontend Setup (`frontend/`)

Open a second terminal:
```bash
cd frontend
npm install
cp .env.example .env
npm run dev
```

- Frontend runs on `http://localhost:5173` and proxies `/api` requests to `http://localhost:5000`.
- Customer portal entry point: `http://localhost:5173/customer`
- Admin login entry point: `http://localhost:5173/login`

---

## Testing & Production Build

### Backend Integration & Lifecycle Tests
```bash
cd backend
npm test
```
Runs `node --test tests/*.test.js` covering health checks, auth/RBAC, operations, reports, Groq DB/customer AI agents, customer portal catalogue, deterministic pricing, bulk discounts, order integration, food imagery, and server lifecycle (`EADDRINUSE` / `SIGINT` / single-instance startup).

### Frontend Tests & Production Build
```bash
cd frontend
npm test
npm run build
```

---

## Preparing to Push to GitHub

1. **Verify sensitive files stay untracked**: Root `.gitignore` already excludes `.env`, `node_modules/`, `dist/`, and `*.log` (including `backend/.env`). Before committing, verify with `git status` that `backend/.env` and any real API keys/database credentials are **not** staged.
2. **Initialize and push** (if not yet connected to a remote):
   ```bash
   git init
   git status
   git add .
   git commit -m "Initial commit: CaterFlow AI platform"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<your-repo>.git
   git push -u origin main
   ```
