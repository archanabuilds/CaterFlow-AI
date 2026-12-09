 #CaterFlow AI
AI-powered catering operations management platform for **Annapurna Catering, Rajahmundry**.
Full-stack, AI-powered catering operations and customer ordering platform built for **Annapurna Catering, Rajahmundry**.
## Architecture
CaterFlow AI combines two distinct experiences backed by one unified API and database:
1. **Public Customer Catering Portal (`/customer`)** — Browse Veg & Non-Veg packages, explore the food catalogue, customize dishes with real-time deterministic pricing, unlock configurable bulk order discounts, submit enquiries, track orders securely, and chat with an isolated Groq AI Catering Concierge.
2. **Role-Based Admin & Operations Platform (`/dashboard`, `/orders`, ...)** — Manage orders, enquiries, quotations, packages, menus, recipe approval gates, deterministic ingredient planning, inventory reservations, suppliers, purchase approvals, staff tasks, event conflict calendars, financial/operational reports, and an internal Groq AI Operations Agent.
CaterFlow AI separates the client application and the API server:
---
- `frontend/` — React + Vite + JavaScript application (React Router, Axios, Lucide React, Recharts, CSS design tokens)
- `backend/` — Node.js + Express.js API server (Supabase PostgreSQL, Prisma ORM, JWT, bcrypt, Zod, Groq SDK)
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
