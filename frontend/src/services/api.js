import axios from 'axios';
import { getCurrentSupabaseAccessToken } from '../lib/supabase';

const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || '/api';

export const apiClient = axios.create({
  baseURL: apiBaseUrl,
  timeout: 15000,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.request.use(async (config) => {
  if (!config.headers?.Authorization) {
    const token = await getCurrentSupabaseAccessToken();
    if (token) {
      config.headers = config.headers || {};
      config.headers.Authorization = `Bearer ${token}`;
    }
  }
  return config;
});

const PUBLIC_AUTH_PATHS = [
  '/auth/me',
  '/auth/login',
  '/auth/register',
  '/auth/accept-invite',
  '/auth/config',
  '/auth/demo-config',
];

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const statusCode = error.response?.status || 0;
    const serverPayload = error.response?.data;
    const requestUrl = error.config?.url || '';
    const isPublicAuthProbe = PUBLIC_AUTH_PATHS.some((p) => requestUrl.includes(p));

    if (statusCode === 401 && !isPublicAuthProbe && typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('caterflow:session-expired', {
          detail: {
            code: serverPayload?.code || 'UNAUTHORIZED',
            message: serverPayload?.message || 'Session expired. Please sign in again.',
          },
        })
      );
    }

    const normalizedError = new Error(
      serverPayload?.message || error.message || 'Network or server error occurred'
    );
    normalizedError.statusCode = statusCode;
    normalizedError.code = serverPayload?.code || error.code || 'API_ERROR';
    normalizedError.details = serverPayload?.details || [];
    normalizedError.isTimeout =
      error.code === 'ECONNABORTED' ||
      String(error.message || '').toLowerCase().includes('timeout');
    normalizedError.isNetworkUncertain =
      !error.response &&
      (normalizedError.isTimeout ||
        error.code === 'ERR_NETWORK' ||
        error.message === 'Network Error');
    return Promise.reject(normalizedError);
  }
);

function buildWriteConfig(options = {}) {
  const config = {};
  if (options.timeout) {
    config.timeout = options.timeout;
  }
  if (options.idempotencyKey) {
    config.headers = {
      ...(options.headers || {}),
      'Idempotency-Key': options.idempotencyKey,
    };
  }
  return config;
}

function unwrap(promise) {
  return promise.then((res) => res.data);
}

export const healthApi = {
  check: () => unwrap(apiClient.get('/health')),
};

export const authApi = {
  config: () => unwrap(apiClient.get('/auth/config')),
  demoConfig: () => unwrap(apiClient.get('/auth/demo-config')),
  demoLogin: (payload) => unwrap(apiClient.post('/auth/demo-login', payload)),
  register: (payload) => unwrap(apiClient.post('/auth/register', payload)),
  login: (payload) => unwrap(apiClient.post('/auth/login', payload)),
  acceptInvite: (payload) => unwrap(apiClient.post('/auth/accept-invite', payload)),
  logout: () => unwrap(apiClient.post('/auth/logout')),
  me: () => unwrap(apiClient.get('/auth/me')),
};

export const businessApi = {
  getProfile: () => unwrap(apiClient.get('/business')),
  updateProfile: (payload) => unwrap(apiClient.put('/business', payload)),
  listStaff: (params) => unwrap(apiClient.get('/business/staff', { params })),
  createStaff: (payload) => unwrap(apiClient.post('/business/staff', payload)),
  updateStaff: (id, payload) => unwrap(apiClient.patch(`/business/staff/${id}`, payload)),
  updateStaffProfile: (id, payload) =>
    unwrap(apiClient.put(`/business/staff/${id}/profile`, payload)),
  listInvitations: () => unwrap(apiClient.get('/business/invitations')),
  createInvitation: (payload) => unwrap(apiClient.post('/business/invitations', payload)),
};

export const customersApi = {
  list: () => unwrap(apiClient.get('/customers')),
  create: (payload) => unwrap(apiClient.post('/customers', payload)),
  update: (id, payload) => unwrap(apiClient.put(`/customers/${id}`, payload)),
  remove: (id) => unwrap(apiClient.delete(`/customers/${id}`)),
};

export const ordersApi = {
  list: (params) => unwrap(apiClient.get('/orders', { params })),
  getOne: (id) => unwrap(apiClient.get(`/orders/${id}`)),
  create: (payload, options = {}) =>
    unwrap(apiClient.post('/orders', payload, buildWriteConfig({ timeout: 25000, ...options }))),
  update: (id, payload) => unwrap(apiClient.put(`/orders/${id}`, payload)),
  updateStatus: (id, orderStatus, reason = '') =>
    unwrap(apiClient.patch(`/orders/${id}/status`, { orderStatus, reason })),
  cancel: (id, reason = '') => unwrap(apiClient.post(`/orders/${id}/cancel`, { reason })),
  updatePayment: (id, payload) => unwrap(apiClient.patch(`/orders/${id}/payment`, payload)),
  overrideDiscount: (id, payload) =>
    unwrap(apiClient.patch(`/orders/${id}/discount-override`, payload)),
  enquiryAction: (id, payload) =>
    unwrap(apiClient.patch(`/orders/${id}/enquiry-action`, payload)),
  calculateIngredients: (id, payload = {}) =>
    unwrap(apiClient.post(`/orders/${id}/calculate-ingredients`, payload)),
};

export const menuApi = {
  list: (params) => unwrap(apiClient.get('/menu', { params })),
  getOne: (id) => unwrap(apiClient.get(`/menu/${id}`)),
  create: (payload) => unwrap(apiClient.post('/menu', payload)),
  update: (id, payload) => unwrap(apiClient.put(`/menu/${id}`, payload)),
  updateVisibility: (id, payload) => unwrap(apiClient.patch(`/menu/${id}/visibility`, payload)),
  getCategories: () => unwrap(apiClient.get('/menu/categories')),
  updateCategories: (categories) => unwrap(apiClient.put('/menu/categories', { categories })),
  archive: (id, isArchived = true) =>
    unwrap(apiClient.patch(`/menu/${id}/archive`, { isArchived })),
};

export const packagesApi = {
  list: (params) => unwrap(apiClient.get('/packages', { params })),
  getOne: (id) => unwrap(apiClient.get(`/packages/${id}`)),
  create: (payload) => unwrap(apiClient.post('/packages', payload)),
  update: (id, payload) => unwrap(apiClient.put(`/packages/${id}`, payload)),
  updateStatus: (id, payload) => unwrap(apiClient.patch(`/packages/${id}/status`, payload)),
  replaceItems: (id, items) => unwrap(apiClient.put(`/packages/${id}/items`, { items })),
  addItem: (id, payload) => unwrap(apiClient.post(`/packages/${id}/items`, payload)),
  removeItem: (id, menuItemId) => unwrap(apiClient.delete(`/packages/${id}/items/${menuItemId}`)),
};

function unwrapData(promise) {
  return unwrap(promise).then((payload) => payload?.data ?? payload);
}

export const publicApi = {
  getBusiness: (params) => unwrapData(apiClient.get('/public/business', { params })),
  listPackages: (params) => unwrapData(apiClient.get('/public/packages', { params })),
  getPackage: (id, params) => unwrapData(apiClient.get(`/public/packages/${id}`, { params })),
  getPackageCustomization: (id, params) =>
    unwrapData(apiClient.get(`/public/packages/${id}/customization`, { params })),
  calculateCustomPrice: (payload, signal) =>
    unwrapData(apiClient.post('/public/pricing/calculate', payload, signal ? { signal } : {})),
  validateCustomSelection: (payload) =>
    unwrapData(apiClient.post('/public/pricing/validate', payload)),
  saveQuotation: (payload) => unwrapData(apiClient.post('/public/quotations', payload)),
  getQuotation: (id, params) => unwrapData(apiClient.get(`/public/quotations/${id}`, { params })),
  submitOrder: (payload) => unwrapData(apiClient.post('/public/orders', payload)),
  trackOrder: (params) => unwrapData(apiClient.get('/public/orders/track', { params })),
  getCatalogue: (params) => unwrapData(apiClient.get('/public/catalogue', { params })),
  listCategories: (params) => unwrapData(apiClient.get('/public/categories', { params })),
  listDiscountTiers: (params) => unwrapData(apiClient.get('/public/discounts', { params })),
  agentStatus: () => unwrapData(apiClient.get('/public/agent/status')),
  agentChat: (payload) => unwrapData(apiClient.post('/public/agent/chat', payload)),
  agentConfirmOrder: (payload) => unwrapData(apiClient.post('/public/agent/confirm-order', payload)),
  getAgentConversation: (id, params) =>
    unwrapData(apiClient.get(`/public/agent/conversations/${id}`, { params })),
};

export const discountsApi = {
  list: (params) => unwrap(apiClient.get('/discounts', { params })),
  create: (payload) => unwrap(apiClient.post('/discounts', payload)),
  update: (id, payload) => unwrap(apiClient.put(`/discounts/${id}`, payload)),
  updateStatus: (id, isActive) => unwrap(apiClient.patch(`/discounts/${id}/status`, { isActive })),
  remove: (id) => unwrap(apiClient.delete(`/discounts/${id}`)),
  preview: (payload) => unwrap(apiClient.post('/discounts/preview', payload)),
};

export const recipesApi = {
  list: (params) => unwrap(apiClient.get('/recipes', { params })),
  getOne: (id) => unwrap(apiClient.get(`/recipes/${id}`)),
  create: (payload) => unwrap(apiClient.post('/recipes', payload)),
  update: (id, payload) => unwrap(apiClient.put(`/recipes/${id}`, payload)),
  decideApproval: (id, approvalStatus, approvalNotes = '') =>
    unwrap(apiClient.patch(`/recipes/${id}/approval`, { approvalStatus, approvalNotes })),
  calculateIngredients: (payload) =>
    unwrap(apiClient.post('/recipes/calculate-ingredients', payload)),
  remove: (id) => unwrap(apiClient.delete(`/recipes/${id}`)),
};

export const inventoryApi = {
  list: (params) => unwrap(apiClient.get('/inventory', { params })),
  lowStock: () => unwrap(apiClient.get('/inventory/low-stock')),
  listTransactions: (params) => unwrap(apiClient.get('/inventory/transactions', { params })),
  create: (payload, options = {}) =>
    unwrap(apiClient.post('/inventory', payload, buildWriteConfig({ timeout: 25000, ...options }))),
  update: (id, payload) => unwrap(apiClient.put(`/inventory/${id}`, payload)),
  adjustStock: (id, payload, options = {}) =>
    unwrap(
      apiClient.post(
        `/inventory/${id}/adjust`,
        payload,
        buildWriteConfig({ timeout: 25000, ...options })
      )
    ),
  checkOrderRequirements: (orderId) =>
    unwrap(apiClient.post(`/inventory/check-order/${orderId}`, {})),
  reserveOrderStock: (orderId) =>
    unwrap(apiClient.post(`/inventory/reserve-order/${orderId}`, {})),
};

export const suppliersApi = {
  list: () => unwrap(apiClient.get('/suppliers')),
  create: (payload) => unwrap(apiClient.post('/suppliers', payload)),
  update: (id, payload) => unwrap(apiClient.put(`/suppliers/${id}`, payload)),
  remove: (id) => unwrap(apiClient.delete(`/suppliers/${id}`)),
};

export const purchasesApi = {
  list: (params) => unwrap(apiClient.get('/purchases', { params })),
  history: () => unwrap(apiClient.get('/purchases/history')),
  getOne: (id) => unwrap(apiClient.get(`/purchases/${id}`)),
  create: (payload) => unwrap(apiClient.post('/purchases', payload)),
  submit: (id) => unwrap(apiClient.patch(`/purchases/${id}/submit`)),
  decideApproval: (id, approvalStatus, rejectionReason = '') =>
    unwrap(apiClient.patch(`/purchases/${id}/approval`, { approvalStatus, rejectionReason })),
  markOrdered: (id) => unwrap(apiClient.patch(`/purchases/${id}/order`)),
  cancel: (id) => unwrap(apiClient.patch(`/purchases/${id}/cancel`)),
  receiveGoods: (id, payload) => unwrap(apiClient.post(`/purchases/${id}/receive`, payload)),
};

export const tasksApi = {
  list: (params) => unwrap(apiClient.get('/tasks', { params })),
  listAssigned: () => unwrap(apiClient.get('/tasks/assigned')),
  listOverdue: () => unwrap(apiClient.get('/tasks/overdue')),
  create: (payload) => unwrap(apiClient.post('/tasks', payload)),
  update: (id, payload) => unwrap(apiClient.put(`/tasks/${id}`, payload)),
  assign: (id, assignedTo) => unwrap(apiClient.patch(`/tasks/${id}/assign`, { assignedTo })),
  updateStatus: (id, status, blockedReason = '') =>
    unwrap(apiClient.patch(`/tasks/${id}/status`, { status, blockedReason })),
  complete: (id) => unwrap(apiClient.post(`/tasks/${id}/complete`)),
  remove: (id) => unwrap(apiClient.delete(`/tasks/${id}`)),
  listTemplates: () => unwrap(apiClient.get('/tasks/templates')),
  createTemplate: (payload) => unwrap(apiClient.post('/tasks/templates', payload)),
  updateTemplate: (id, payload) => unwrap(apiClient.put(`/tasks/templates/${id}`, payload)),
  deleteTemplate: (id) => unwrap(apiClient.delete(`/tasks/templates/${id}`)),
};

export const eventsApi = {
  list: () => unwrap(apiClient.get('/events')),
  getOne: (id) => unwrap(apiClient.get(`/events/${id}`)),
  create: (payload) => unwrap(apiClient.post('/events', payload)),
  update: (id, payload) => unwrap(apiClient.put(`/events/${id}`, payload)),
  generateTasks: (id, payload) => unwrap(apiClient.post(`/events/${id}/generate-tasks`, payload)),
  remove: (id) => unwrap(apiClient.delete(`/events/${id}`)),
};

function cleanParams(params = {}) {
  const cleaned = {};
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '' && value !== 'all') {
      cleaned[key] = value;
    }
  });
  return cleaned;
}

export const reportsApi = {
  dashboard: (params) => unwrap(apiClient.get('/reports/dashboard', { params: cleanParams(params) })),
  summary: () => unwrap(apiClient.get('/reports/summary')),
  activity: () => unwrap(apiClient.get('/reports/activity')),
  daily: (params) => unwrap(apiClient.get('/reports/daily', { params: cleanParams(params) })),
  weekly: (params) => unwrap(apiClient.get('/reports/weekly', { params: cleanParams(params) })),
  monthly: (params) => unwrap(apiClient.get('/reports/monthly', { params: cleanParams(params) })),
  eventCosts: (params) => unwrap(apiClient.get('/reports/event-costs', { params: cleanParams(params) })),
  ingredientUsage: (params) =>
    unwrap(apiClient.get('/reports/ingredient-usage', { params: cleanParams(params) })),
  wastage: (params) => unwrap(apiClient.get('/reports/wastage', { params: cleanParams(params) })),
  procurementSpending: (params) =>
    unwrap(apiClient.get('/reports/procurement-spending', { params: cleanParams(params) })),
  taskCompletion: (params) =>
    unwrap(apiClient.get('/reports/task-completion', { params: cleanParams(params) })),
  payments: (params) => unwrap(apiClient.get('/reports/payments', { params: cleanParams(params) })),
  exportOrdersCsv: (params) =>
    apiClient.get('/reports/export/orders.csv', {
      params: cleanParams(params),
      responseType: 'blob',
    }),
  exportInventoryCsv: () =>
    apiClient.get('/reports/export/inventory.csv', {
      responseType: 'blob',
    }),
  printableEvents: (params) =>
    unwrap(apiClient.get('/reports/printable/events', { params: cleanParams(params) })),
  printableEvent: (id, params) =>
    unwrap(apiClient.get(`/reports/printable/events/${id}`, { params: cleanParams(params) })),
  printablePurchase: (id) => unwrap(apiClient.get(`/reports/printable/purchases/${id}`)),
};

export const agentApi = {
  status: () => unwrap(apiClient.get('/agent/status')),
  listConversations: () => unwrap(apiClient.get('/agent/conversations')),
  getConversation: (id) => unwrap(apiClient.get(`/agent/conversations/${id}`)),
  chat: (payload) => unwrap(apiClient.post('/agent/chat', payload, { timeout: 45000 })),
  listApprovals: (params) => unwrap(apiClient.get('/agent/approvals', { params })),
  decideApproval: (id, payload) =>
    unwrap(apiClient.post(`/agent/approvals/${id}/decision`, payload)),
};
