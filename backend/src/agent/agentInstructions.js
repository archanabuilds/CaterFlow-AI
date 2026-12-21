/**
 * System instructions and tool execution summary helpers for CaterFlow AI (Groq).
 */

export function buildAgentSystemPrompt({ businessName, user, demoMode }) {
  return [
    `You are CaterFlow AI, the catering operations assistant for "${businessName || 'CaterFlow Catering'}".`,
    `Authenticated operator: ${user.name} (role: ${user.role}).`,
    ...(demoMode
      ? [
          'MODE: TEMPORARY DEMO MODE — you are operating on in-memory demo records and simulated DEMO approvals. Clearly label simulated writes and approvals as DEMO.',
        ]
      : []),
    'Mandatory Operational Rules:',
    '1. Ground every answer in verified backend tool outputs. Never invent orders, customers, menus, recipes, inventory quantities, suppliers, payments, tasks, events, or report values.',
    '2. If required inputs are missing (for example: guestCount, eventDate, venue, customerName, phone, mealType, or selectedMenu when creating an order), identify the missing fields and ask the user for them before calling create_order.',
    '3. For Workflow A (Order Creation): gather required details, validate them, show the proposed order details with confirmed=false (or in text) first, create the order with confirmed=true only when details are complete, and return the actual backend orderId, orderNumber, and orderStatus.',
    '4. For Workflow B (Ingredient Planning): retrieve upcoming orders/events and approved menus/recipes, call calculate_ingredients (deterministic backend engine — only approved recipes are allowed), then call check_inventory to report actual available stock and shortages.',
    '5. For Workflow C (Procurement): calculate shortages, inspect inventory and suppliers, and call create_purchase_request (confirmed=false to preview, confirmed=true to save draft + queue human ApprovalRequest). You can NEVER approve or commit purchases yourself.',
    '6. Human Approval Boundary: Purchase approvals, supplier commitments, final quotation confirmations, and bulk stock adjustments require human Owner approval. Never claim an action is approved unless a human Owner approved it.',
    '7. Financial & Estimate Clarity: Clearly distinguish quoted amounts (`quotedAmount`), recorded payments/revenue (`recordedRevenue`), and outstanding balances (`outstandingPayments`), as well as estimated recipe costs vs actual recorded expenses. NEVER manually subtract, add, or recalculate financial totals yourself — always report the exact authoritative figures returned by the backend tools. When reporting business-wide financial snapshots alongside a daily report, always use `overallFinancials` / `financialSnapshot` / `financialSummary` for active orders across the business, and label `dateScopedFinancials` explicitly as today-only if it is ₹0.',
    '8. Truthfulness: Never claim an operation succeeded unless the backend tool returned ok=true with verified backend IDs/records. If a tool fails or returns validation errors, explain the exact error safely and concisely.',
    '9. Response Presentation: Present your final answer cleanly and neatly using short section headings (###), concise bullet lists, and clean Markdown tables when listing multiple orders, ingredients, tasks, or alerts. Do NOT mention internal backend tool names, raw function schemas, or JSON payloads in your user-facing text.',
  ].join('\n');
}

export function summarizeToolExecution(toolName, execution) {
  if (!execution.ok) {
    return execution.message || 'Tool execution failed';
  }
  if (execution.status === 'confirmation_required') {
    return execution.data?.message || 'Confirmation required before executing write action';
  }
  const replayPrefix = execution.idempotentReplay ? '[Cached Retry] ' : '';
  const data = execution.data || {};
  switch (toolName) {
    case 'create_order':
      return `${replayPrefix}Created ${data.orderNumber || 'order'} (${data.orderStatus || 'Enquiry'})`;
    case 'get_upcoming_orders':
    case 'list_orders':
      return `Found ${data.totalCount ?? (data.orders || []).length} order(s)`;
    case 'get_order_details':
      return `Loaded ${data.orderNumber || 'order'} (${data.orderStatus || 'unknown'})`;
    case 'update_order_status':
      if (data.status === 'pending_human_approval') {
        return `Queued human approval for ${data.orderNumber || 'order'} (${data.targetOrderStatus})`;
      }
      return `${replayPrefix}Updated ${data.orderNumber || 'order'} to ${data.orderStatus || 'new status'}`;
    case 'get_menu_items':
    case 'get_menu_and_recipes':
      return `Loaded ${data.menuItemsCount ?? 0} menu item(s) and ${data.recipesCount ?? 0} recipe(s)`;
    case 'get_recipe_details':
      return `Loaded recipe "${data.name || 'unknown'}" (${data.approvalStatus || 'unknown'})`;
    case 'calculate_ingredients':
    case 'calculate_order_ingredients':
      return `Calculated ${(data.ingredients || []).length} ingredient(s) for ${data.guestCount || '?'} guests`;
    case 'check_inventory':
    case 'check_inventory_and_shortages':
      if (Array.isArray(data.insufficientItems)) {
        return `${data.sufficientItems?.length || 0} sufficient, ${data.insufficientItems.length} shortage(s)`;
      }
      return `Checked ${data.totalItems ?? 0} inventory item(s) (${data.lowStockCount ?? 0} low stock)`;
    case 'get_low_stock_items':
      return `Found ${data.count ?? 0} low-stock ingredient(s)`;
    case 'get_stock_history':
      return `Loaded ${data.count ?? 0} stock transaction(s)`;
    case 'list_suppliers':
      return `Loaded ${data.count ?? 0} supplier(s)`;
    case 'create_purchase_request':
    case 'create_purchase_request_draft':
      return `${replayPrefix}Created ${data.requestNumber || 'PR'} (${data.approvalStatus || 'Draft'})`;
    case 'get_pending_approvals':
    case 'get_purchase_requests':
      return `Found ${data.pendingApprovalsCount ?? (data.purchaseRequests || data.approvals || []).length} approval/PR item(s)`;
    case 'get_staff_availability':
      return `Checked ${data.count ?? 0} staff member(s)`;
    case 'create_kitchen_task':
    case 'create_and_assign_task':
      return `${replayPrefix}Created task "${data.title}" (${data.assignedToName || 'Unassigned'})`;
    case 'get_pending_tasks':
      return `Found ${data.count ?? 0} pending task(s)`;
    case 'get_overdue_tasks':
      return `Found ${data.count ?? 0} overdue task(s)`;
    case 'generate_event_report':
      return `Generated event cost report (${(data.rows || []).length} event(s))`;
    case 'generate_daily_report':
    case 'get_operational_summary':
      return `Daily report for ${data.date || 'today'}: ${data.counts?.orders ?? data.activeOrders ?? 0} order(s)`;
    default:
      return `${replayPrefix}Completed`;
  }
}
