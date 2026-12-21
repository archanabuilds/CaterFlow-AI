# CaterFlow — Agent Tools Reference

CaterFlow registers **two strictly separated toolsets**:
- **20 Internal Operations Tools** (`backend/src/agent/agentTools.js`) — Protected by JWT/Supabase Auth, RBAC (`owner`, `manager`), tenant isolation, Zod validation, and `runSecureToolExecution`.
- **9 Customer Concierge Tools** (`backend/src/agent/customerAgentTools.js`) — Publicly accessible via `/api/public/agent/*`, strictly allowlisted, rate-limited, and stripped of all internal operational/cost data.

Every unsupported tool name (such as `execute_sql`, `raw_sql`, `run_query`, `prisma_query`, `approve_purchase_request`, `reject_purchase_request`, `decide_approval`) is explicitly rejected by `BLOCKED_PRIVILEGED_OR_RAW_TOOLS` in `backend/src/agent/toolExecutor.js` or `CUSTOMER_ALLOWED_TOOL_NAMES` in `customerAgentTools.js`.

---

## 1. Internal Operations Agent Tools (20 Registered + 8 Aliases)

All 20 internal tools require an authenticated user with role `owner` or `manager` and reject any `businessId` parameter passed by the model that differs from the server-verified `req.businessId`.

### Orders & Quotations

| Tool Name | Purpose | Key Input Parameters | Backend Operation & Data Access | Confirmation / Approval | Allowed Roles |
|---|---|---|---|---|---|
| `create_order` | Validate order inputs, preview quote, and create a new `AI_AGENT` order | `customerName`, `phone`, `eventType`, `eventDate`, `eventTime`, `venue`, `guestCount`, `mealType`, `selectedMenu[]`, `quotation?`, `advancePayment?`, `orderStatus?`, `confirmed`, `idempotencyKey?` | Reads `MenuItem`; calls `orderService.createOrder` (creates `Customer`, `Order`, `Event`, `ActivityLog`) | Missing-field check -> `confirmed=false` returns preview -> `confirmed=true` commits order | `owner`, `manager` |
| `get_upcoming_orders` *(alias: `list_orders`)* | List catering orders with filtering and backend-computed financial totals | `orderStatus?`, `paymentStatus?`, `mealType?`, `eventDate?`, `search?`, `upcomingOnly?`, `limit?` (1–50) | Calls `orderService.listOrders`; computes per-order `outstandingPayment` & aggregate `financialSummary` via `financialMetrics.js` | Read-only (none) | `owner`, `manager` |
| `get_order_details` | Fetch full details for one order by UUID or order number | `orderId?` or `orderNumber?` | Reads scoped `Order` via `getOrder`; attaches `outstandingPayment` & `balanceDue` | Read-only (none) | `owner`, `manager` |
| `update_order_status` | Transition an order workflow status | `orderId?` or `orderNumber?`, `orderStatus`, `reason?`, `confirmed?`, `idempotencyKey?` | Calls `orderService.updateOrderStatus` or creates `ApprovalRequest` | `Confirmed` / `Cancelled` creates human `ApprovalRequest` when non-owner or unconfirmed; other statuses require `confirmed=true` | `owner`, `manager` *(Owner sign-off for high-impact)* |

### Menus, Recipes & Deterministic Planning

| Tool Name | Purpose | Key Input Parameters | Backend Operation & Data Access | Confirmation / Approval | Allowed Roles |
|---|---|---|---|---|---|
| `get_menu_items` *(alias: `get_menu_and_recipes`)* | List active/archived menu items and standardized recipes | `search?`, `approvedOnly?`, `includeArchived?` | Calls `menuService.listMenuItems` & `recipeService.listRecipes` (read-only) | Read-only (none) | `owner`, `manager` |
| `get_recipe_details` | Inspect recipe yield, ingredients, prep instructions, and allergens | `recipeId?` or `name?` | Calls `recipeService.listRecipes` (read-only) | Read-only (none) | `owner`, `manager` |
| `calculate_ingredients` *(alias: `calculate_order_ingredients`)* | Scale approved recipes deterministically for an order or menu + guest count | `orderId?` or `orderNumber?` OR (`guestCount` + `selectedMenu[]`) | Calls `ingredientCalculationService.calculateOrderIngredients` (enforces `approvalStatus === 'approved'`) | Read-only (none) | `owner`, `manager` |

### Inventory & Procurement

| Tool Name | Purpose | Key Input Parameters | Backend Operation & Data Access | Confirmation / Approval | Allowed Roles |
|---|---|---|---|---|---|
| `check_inventory` *(alias: `check_inventory_and_shortages`)* | Compare order ingredient requirements vs live available stock OR list inventory items | `orderId?` or `orderNumber?`, `search?`, `category?`, `lowStockOnly?` | Calls `inventoryCheckService.checkOrderInventoryRequirements` or `inventoryService.listIngredients` (reads stock & `StockReservation`) | Read-only (none) | `owner`, `manager` |
| `get_low_stock_items` | List all active ingredients at or below `minimumStock` | *(none)* | Calls `inventoryService.listLowStockAlerts` | Read-only (none) | `owner`, `manager` |
| `get_stock_history` | Inspect audited stock movements | `ingredientId?`, `ingredientName?`, `type?`, `limit?` (1–50) | Calls `inventoryService.listStockTransactions` | Read-only (none) | `owner`, `manager` |
| `list_suppliers` | List suppliers and lead times | `search?`, `category?`, `status?` (`active` / `inactive` / `all`) | Queries `prisma.supplier.findMany` scoped to `businessId` | Read-only (none) | `owner`, `manager` |
| `create_purchase_request` *(alias: `create_purchase_request_draft`)* | Resolve ingredients, convert units, calculate estimated cost, save `Draft` PR, and queue Owner approval | `supplierId?`, `supplierName?`, `neededByDate`, `relatedOrderId?`, `notes?`, `items[]`, `confirmed?`, `idempotencyKey?` | Calls `procurementService.createPurchaseRequest` (`Draft`), `conversationService.createApprovalRequestRecord`, `logActivity` | `confirmed=false` previews cost/supplier; `confirmed=true` creates `Draft` PR + human `ApprovalRequest` | `owner`, `manager` *(Owner must approve PR separately)* |
| `get_pending_approvals` | View pending/decided human approval cards and pending purchase requests | `status?` (`pending` / `approved` / `rejected` / `all`) | Calls `listApprovalRequestsForBusiness` & `listPurchaseRequests` | Read-only (none) | `owner`, `manager` |
| `get_purchase_requests` | List purchase requests by approval status or request number | `approvalStatus?`, `requestNumber?`, `limit?` (1–50) | Calls `procurementService.listPurchaseRequests` | Read-only (none) | `owner`, `manager` |

### Staff, Tasks & Operational Reports

| Tool Name | Purpose | Key Input Parameters | Backend Operation & Data Access | Confirmation / Approval | Allowed Roles |
|---|---|---|---|---|---|
| `get_staff_availability` | Check active staff directory, roles, shifts, and date availability | `role?`, `availability?`, `date?` | Calls `businessService.listBusinessStaff` (read-only) | Read-only (none) | `owner`, `manager` |
| `create_kitchen_task` *(alias: `create_and_assign_task`)* | Create and assign a kitchen/delivery task | `title`, `description?`, `dueDate`, `priority?`, `assignedTo?`, `assignedToName?`, `eventId?`, `orderId?`, `confirmed?`, `idempotencyKey?` | Resolves `User`; calls `taskService.createTask` + `logActivity` | `confirmed=false` previews task -> `confirmed=true` creates `StaffTask` | `owner`, `manager` |
| `get_pending_tasks` | List incomplete kitchen/prep tasks | `dueTodayOnly?`, `assignedToName?`, `limit?` (1–50) | Calls `taskService.listTasksForUser` | Read-only (none) | `owner`, `manager` |
| `get_overdue_tasks` | List incomplete tasks past their due date | `limit?` (1–50) | Calls `taskService.listOverdueTasksForUser` | Read-only (none) | `owner`, `manager` |
| `generate_event_report` *(alias: `get_events_and_conflicts`)* | Generate event-wise revenue, estimated approved-recipe cost, overlaps, and staff warnings | `startDate?`, `endDate?`, `eventType?`, `orderStatus?`, `paymentStatus?` | Calls `analyticsService.getEventCostReport` & `eventService.listEventsWithDiagnostics` | Read-only (none) | `owner`, `manager` |
| `generate_daily_report` *(alias: `get_operational_summary`)* | Generate daily snapshot (`dateScopedFinancials`) alongside business-wide `overallFinancials`, low-stock alerts, and operational counts | `date?` (`YYYY-MM-DD`, defaults to today) | Calls `analyticsService.getDailyReport`, `operationsService.getOperationsSummaryReport`, `inventoryService.listLowStockAlerts` | Read-only (none) | `owner`, `manager` |

---

## 2. Customer Concierge Tools (9 Restricted Public Tools)

All 9 tools in `backend/src/agent/customerAgentTools.js` operate exclusively on customer-visible data (`isActive = true`, `isCustomerVisible = true`, `isArchived = false`) scoped to the active storefront `businessId`.

| Tool Name | Purpose | Key Input Parameters | Backend Operation & UI Effect | Confirmation Required |
|---|---|---|---|---|
| `get_available_packages` | Browse active Veg/Non-Veg/Mixed packages; optionally verify per-plate and total budgets with live bulk discounts | `dietaryType?`, `category?`, `search?`, `guestCount?`, `maxPerPlateBudget?`, `maxTotalBudget?`, `eventType?` | Calls `listPublicPackages` + `calculateCustomerPackageQuote` when budget/guestCount provided; emits `recommendations` UI cards | Read-only |
| `get_package_details` | Inspect package dishes, mandatory/optional flags, removal credits, and eligible paid add-ons | `packageId` | Calls `getPublicPackageDetails` + `getPackageCustomizationOptions` | Read-only |
| `get_available_menu_items` | Browse customer-visible food catalogue with Veg/Non-Veg labels and per-plate price adjustments | `category?`, `dietary?`, `packageCategory?`, `search?` | Calls `listPublicFoodCatalogue` (capped at 60 items) | Read-only |
| `get_menu_item_details` | Get dish description, allergens, and package-specific role/rate | `menuItemId`, `packageId?` | Calls `listPublicFoodCatalogue` + optional `getPackageCustomizationOptions` | Read-only |
| `calculate_customized_menu_price` | Calculate authoritative customized per-plate price, subtotal, bulk discount, and final estimate | `packageId`, `guestCount`, `eventType?`, `evaluationDate?`, `addedMenuItemIds?`, `removedDefaultItemIds?`, `replacements?` | Calls `pricingService.calculateCustomerPackageQuote`; emits `quotePreview` card | Read-only |
| `calculate_bulk_discount` | Evaluate active guest-count discount tiers for a subtotal or package | `guestCount`, `subtotal?`, `packageId?`, `eventType?`, `evaluationDate?` | Calls `listPublicBulkDiscountTiers` + `discountEngine.evaluateBulkDiscount` | Read-only |
| `get_customer_quotation` | Generate itemized quotation preview and optionally persist a `QTN-...` snapshot | `packageId`, `guestCount`, customizations..., `saveSnapshot?`, `customerName?`, `phone?`, `venue?`, `eventDate?`, `eventTime?`, `mealType?` | Calls `calculateCustomerPackageQuote` + optional `createPublicQuotation`; emits `quotePreview` card | Optional snapshot write if `saveSnapshot: true` + contact info |
| `prepare_customer_order` | Validate all event & customer fields, verify live menu pricing & discount, and store draft summary in `CustomerConversation.draftOrder` | `packageId`, `guestCount`, `customerName`, `phone`, `email?`, `eventType`, `eventDate`, `eventTime`, `venue`, `mealType?`, customizations... | Calls `calculateCustomerPackageQuote`, validates via `customerOrderSubmissionSchema`, derives `draftHash` & `idempotencyKey`; emits `confirmationCard` | Prepares draft (does not submit order) |
| `submit_customer_order` | Submit the prepared customer enquiry (`orderSource: 'AI_AGENT'`, initial status `Enquiry`) into unified Order pipeline | `confirmed` (must be `true`), `idempotencyKey?`, plus any draft overrides | Validates `confirmed === true`, calls `customerOrderService.submitCustomerPortalOrder` (idempotent + creates `Order` + tracking token); emits `submissionResult` card | **Mandatory** (`confirmed: true` after explicit confirmation) |

---

## 3. Sample Execution Payload & Validation Envelope

When Groq invokes a tool, `runSecureToolExecution` enforces authentication, role membership, blocklist rejection, tenant lock, Zod schema validation, and idempotent deduplication before calling `tool.execute(...)`:

```json
// Tool call from Groq
{
  "name": "create_kitchen_task",
  "arguments": {
    "title": "Marinate Paneer Cubes",
    "dueDate": "2026-12-28",
    "priority": "high",
    "assignedToName": "Chef Ramesh",
    "confirmed": true
  }
}

// Structured response returned back to Groq
{
  "ok": true,
  "status": "completed",
  "idempotentReplay": false,
  "result": {
    "isDemo": false,
    "created": true,
    "id": "8e11...",
    "title": "Marinate Paneer Cubes",
    "assignedToName": "Chef Ramesh",
    "dueDate": "2026-12-28",
    "priority": "high",
    "status": "Pending"
  }
}
```

If Groq attempts to pass `"businessId": "<another-tenant-uuid>"` or invalid fields, `runSecureToolExecution` immediately aborts with `TENANT_ISOLATION_VIOLATION` or `INVALID_TOOL_ARGUMENTS` without reaching Prisma.
