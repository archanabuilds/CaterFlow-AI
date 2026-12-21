export const USER_ROLES = [
  'owner',
  'manager',
  'kitchen_staff',
  'inventory_staff',
];

export const STAFF_AVAILABILITY_STATUSES = ['available', 'busy', 'on_leave'];

export const ORDER_STATUSES = [
  'Enquiry',
  'Quotation',
  'Confirmed',
  'Preparing',
  'Ready',
  'Completed',
  'Cancelled',
];

export const ALLOWED_ORDER_TRANSITIONS = {
  Enquiry: ['Quotation', 'Confirmed', 'Cancelled'],
  Quotation: ['Confirmed', 'Cancelled'],
  Confirmed: ['Preparing', 'Cancelled'],
  Preparing: ['Ready', 'Cancelled'],
  Ready: ['Completed', 'Cancelled'],
  Completed: [],
  Cancelled: [],
};

export const RECIPE_APPROVAL_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'rejected',
];

export const PURCHASE_STATUSES = [
  'Draft',
  'Pending Approval',
  'Approved',
  'Rejected',
  'Ordered',
  'Partially Received',
  'Received',
  'Cancelled',
];

export const TASK_STATUSES = ['Pending', 'In Progress', 'Completed', 'Blocked'];
