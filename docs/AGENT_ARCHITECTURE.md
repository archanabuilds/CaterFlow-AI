# CaterFlow — Agentic AI Architecture

CaterFlow implements **two cleanly separated Groq-powered AI agents** over one shared backend service and PostgreSQL database:

1. **Internal Operations Agent** (`POST /api/agent/chat`) — An authenticated, role-gated (`owner`, `manager`) operational copilot wired to **20 domain tools** for order orchestration, recipe/ingredient calculation, stock shortage checks, draft procurement, task assignment, event conflict diagnostics, and financial/operational reporting.
2. **Customer Catering Concierge** (`POST /api/public/agent/chat`) — A public, rate-limited (`35 req/min`), session-isolated customer ordering assistant wired to **9 strictly read/quote/enquiry tools** with zero access to internal costs, inventory counts, suppliers, staff records, or other customers' orders.

---

## 1. End-to-End Orchestration Flow

Neither model ever connects to PostgreSQL directly, runs arbitrary SQL, or computes authoritative financial totals on its own. Every model decision flows through Zod schema validation, role/tenant authorization, deterministic backend engines, and Prisma ORM (or the in-memory repository when `DEMO_MODE=true`).

```mermaid
flowchart LR
  User["User Request (Admin / Customer)"] --> API["Express Route + Rate Limiter + Auth/Session Guard"]
  API --> Orch["Agent Orchestrator (agentService.js / customerAgentService.js)"]
  Orch --> History["Load Scoped Conversation (AgentConversation / CustomerConversation)"]
  Orch --> Prompt["Build Role/Context System Prompt + Allowed Tool Schemas"]
  Prompt --> Groq["Groq Chat Completions API (groq-sdk, tool_choice: auto)"]
  Groq -->|Final Answer| Resp["Persist History & Return Grounded Reply + UI Metadata"]
  Groq -->|Requested tool_calls| Exec["Tool Executor (toolExecutor.js / customerAgentTools.js)"]
  Exec --> Guards["Auth, Role Allowlist, Tenant Check, Zod Validation, Dedupe Cache"]
  Guards --> Domain["Domain Services & Deterministic Engines"]
  Domain --> DB[("Supabase PostgreSQL via Prisma (or Demo Repo)")]
  DB --> Domain
  Domain --> Exec
  Exec -->|Serialized JSON Result| Orch
  Orch -->|Tool Output Round| Groq
```

---

## 2. Reasoning & Multi-Step Decision Loop

Both `runAgentChat` (`backend/src/agent/agentService.js`) and `runCustomerAgentChat` (`backend/src/agent/customerAgentService.js`) execute a bounded iterative tool-calling loop:

1. **Context Loading & Prompt Grounding**:
   - The backend loads the business metadata and recent conversation messages (`MAX_HISTORY_MESSAGES = 24` for internal operations, `20` for customer concierge).
   - `buildAgentSystemPrompt` (`backend/src/agent/agentInstructions.js`) or `buildCustomerSystemPrompt` (`backend/src/agent/customerAgentInstructions.js`) injects role identity, current UI page context (if provided on customer portal), active mode (`DEMO_MODE` vs live PostgreSQL), strict anti-fabrication rules, and explicit confirmation policies.
2. **Intent Interpretation & Tool Selection (`groqService.js`)**:
   - `createGroqChatCompletion` calls `groqClient.chat.completions.create` with `temperature: 0.2` (`0.25` for customer concierge), `max_tokens: 1400`, `timeout: 30000`, `tool_choice: 'auto'`, and only the tool JSON definitions permitted for that agent/role.
   - If the configured `GROQ_MODEL` (default `llama-3.3-70b-versatile`) returns `model_not_found`, `groqService.js` queries `groqClient.models.list()` and selects an available supported model from a prioritized fallback list.
3. **Multi-Turn Tool Chaining (`MAX_TOOL_ROUNDS = 6`)**:
   - A single natural-language request can trigger sequential tool rounds. For example, `"Check inventory and prepare purchases for tomorrow"` causes the model to:
     - Inspect upcoming events/orders (`get_upcoming_orders`)
     - Run the deterministic recipe scaling engine (`calculate_ingredients`)
     - Check live available stock vs reservations (`check_inventory`)
     - Inspect suppliers (`list_suppliers`)
     - Return a preview (`create_purchase_request` with `confirmed: false`) before saving a draft + `ApprovalRequest` (`confirmed: true`).
4. **Result Grounding & Structured UI Delivery**:
   - Every tool response (`{ ok: true, status, result }` or `{ ok: false, code, message }`) is appended to both `groqMessages` (fed back to Groq for synthesis) and `historyMessages` (saved to PostgreSQL).
   - `AIAgentPage.jsx` renders clean Markdown replies alongside `pendingConfirmations` and human `ApprovalRequest` cards without exposing raw JSON payloads in user-facing text.
   - `CustomerAssistantDrawer.jsx` renders structured UI cards (`recommendations`, `quotePreview`, `confirmationCard`, `submissionResult`) emitted via deterministic `uiEffects` alongside the assistant reply.

---

## 3. Two-Tier Confirmation & Human Approval Architecture

CaterFlow separates **lightweight chat previews** from **Owner-gated business approvals**:

### A. Preview-Before-Write (`confirmed: false` → `confirmed: true`)
Mutating internal tools (`create_order`, `update_order_status`, `create_purchase_request`, `create_kitchen_task`) default `confirmed` to `false`. Calling them with `confirmed: false` validates inputs, resolves entities (menu items, ingredients, suppliers, staff), and returns:
```json
{
  "requiresConfirmation": true,
  "actionType": "create_purchase_request",
  "message": "Review Purchase Request Draft for Kochi Spice Co (est. INR 4200, needed 2026-12-22) and confirm to save.",
  "preview": { "...": "..." }
}
```
No database write occurs during preview.

Similarly, in the customer concierge, `prepare_customer_order` validates all fields and computes a canonical `draftHash` (`customerAgentTools.js`), storing the verified draft inside `CustomerConversation.draftOrder`. `submit_customer_order` rejects any call where `confirmed !== true` with `400 CONFIRMATION_REQUIRED` and also supports an explicit UI confirm endpoint (`POST /api/public/agent/confirm-order`).

### B. Persistent Human Approval Queue (`ApprovalRequest`)
High-impact operational transitions **cannot be executed unilaterally by the AI model**:
- **`create_purchase_request` (`confirmed: true`)**: Saves the `PurchaseRequest` strictly in `Draft` status and creates a pending `ApprovalRequest` record (`actionType: 'purchase_request_approval'`) queued for human Owner review.
- **`update_order_status` (`Confirmed` or `Cancelled`)**: Whenever initiated by a `manager` or without explicit confirmation, it creates an `ApprovalRequest` (`final_quotation_confirmation` or `order_cancellation`, `status: 'pending'`) rather than transitioning the order immediately.
- **Owner-Only Sign-Off (`POST /api/agent/approvals/:id/decision`)**: Enforced by `authorize('owner')` in `agentRoutes.js` and double-checked in `decideApprovalRequestForBusiness` (`conversationService.js`). When the human Owner approves, the backend executes the linked domain action (`decidePurchaseRequest`, `updateOrderStatus`, or `adjustIngredientStock`) and writes an audit entry to `ActivityLog`.

---

## 4. Conversation Persistence & Replay Safety

- **Internal Operations (`AgentConversation`)**: Scoped by `(businessId, userId)`. Only the creating user in that business can read or continue their conversation (`getConversationForUser`).
- **Customer Concierge (`CustomerConversation`)**: Scoped by `(businessId, id)` and an unguessable `sessionToken` (`cs_<random>`) checked on every turn and history fetch (`CUSTOMER_CONVERSATION_FORBIDDEN` on mismatch).
- **Idempotency Deduplication (`toolExecutor.js`)**: Every actual mutating execution builds a SHA-256 fingerprint (`${businessId}:${toolName}:conv:${conversationId}:hash:${digest}` or explicit `idempotencyKey`) cached for `15 minutes` so repeated retries within a conversation replay safely without creating duplicate orders, tasks, or purchase drafts.

---

## 5. Real Tool Execution Walkthrough Example

User request from an authenticated Owner:
> *"Check shortages for ORD-2026-8413 and prepare a purchase draft if needed."*

1. **Round 1 — Groq selects `check_inventory`**:
   ```json
   { "orderNumber": "ORD-2026-8413" }
   ```
   `runSecureToolExecution` resolves the order strictly within `req.businessId`, runs `checkOrderInventoryRequirements` (which invokes `calculateOrderIngredients` over approved recipes only), and returns exact `sufficientItems` and `insufficientItems`.
2. **Round 2 — Groq selects `create_purchase_request` (preview mode)**:
   If shortages exist, Groq calls `create_purchase_request` with `confirmed: false`. The tool resolves ingredients, converts units via `units.js`, resolves suppliers, computes `totalEstimatedCost`, and returns `requiresConfirmation: true` with `preview`.
3. **Round 3 — Response to User**:
   Groq presents the exact backend shortage quantities and draft preview, asking the operator to confirm before saving the draft and queueing an `ApprovalRequest`.
