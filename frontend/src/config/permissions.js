export const ROLE_LABELS = {
  owner: 'Owner',
  manager: 'Manager',
  kitchen_staff: 'Kitchen Staff',
  inventory_staff: 'Inventory Staff',
};

export const ROUTE_PERMISSIONS = {
  '/dashboard': ['owner', 'manager', 'kitchen_staff', 'inventory_staff'],
  '/ai-agent': ['owner', 'manager'],
  '/orders': ['owner', 'manager'],
  '/menu-recipes': ['owner', 'manager', 'kitchen_staff'],
  '/packages': ['owner', 'manager', 'kitchen_staff'],
  '/bulk-discounts': ['owner', 'manager'],
  '/inventory': ['owner', 'manager', 'inventory_staff'],
  '/procurement': ['owner', 'manager', 'inventory_staff'],
  '/staff-tasks': ['owner', 'manager', 'kitchen_staff'],
  '/event-calendar': ['owner', 'manager', 'kitchen_staff'],
  '/reports': ['owner', 'manager'],
  '/settings': ['owner'],
};

export function canAccessRoute(role, path) {
  if (!role) return false;
  if (path === '/') return true;
  const allowed = ROUTE_PERMISSIONS[path];
  if (!allowed) return false;
  return allowed.includes(role);
}

export const PERMISSIONS = {
  canManageUsers: (role) => role === 'owner',
  canEditBusinessSettings: (role) => role === 'owner',
  canApprovePurchases: (role) => role === 'owner',
  canViewReports: (role) => ['owner', 'manager'].includes(role),
  canManageOrders: (role) => ['owner', 'manager'].includes(role),
  canEditMenuRecipes: (role) => ['owner', 'manager'].includes(role),
  canCreateAssignTasks: (role) => ['owner', 'manager'].includes(role),
  canAccessInventory: (role) => ['owner', 'manager', 'inventory_staff'].includes(role),
  canAccessProcurement: (role) => ['owner', 'manager', 'inventory_staff'].includes(role),
  canAccessAgent: (role) => ['owner', 'manager'].includes(role),
  canApproveAgentActions: (role) => role === 'owner',
};
