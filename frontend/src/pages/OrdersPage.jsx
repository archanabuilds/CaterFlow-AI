import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { BellRing, Calculator, Eye, MessageSquare, PackageSearch, Pencil, Plus, Send, ShoppingCart, Trash2 } from 'lucide-react';
import { PageHeader } from '../components/layout';
import {
  Badge,
  Button,
  Card,
  CardBody,
  ConfirmDialog,
  DetailDrawer,
  ErrorState,
  FoodImage,
  FormField,
  Input,
  Modal,
  SearchField,
  Select,
  Table,
  Textarea,
} from '../components/ui';
import { PERMISSIONS } from '../config/permissions';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import { customersApi, inventoryApi, menuApi, ordersApi } from '../services/api';
import {
  formatCurrency,
  formatDate,
  formatLabel,
  getStatusBadgeVariant,
} from '../utils/formatters';

const ORDER_STATUSES = [
  'Enquiry',
  'Quotation',
  'Confirmed',
  'Preparing',
  'Ready',
  'Completed',
  'Cancelled',
];

const ALLOWED_TRANSITIONS = {
  Enquiry: ['Quotation', 'Confirmed', 'Cancelled'],
  Quotation: ['Confirmed', 'Cancelled'],
  Confirmed: ['Preparing', 'Cancelled'],
  Preparing: ['Ready', 'Cancelled'],
  Ready: ['Completed', 'Cancelled'],
  Completed: [],
  Cancelled: [],
};

const EMPTY_FORM = {
  customerId: '',
  customerName: '',
  phone: '',
  eventType: '',
  eventDate: '',
  eventTime: '12:30',
  venue: '',
  guestCount: '',
  mealType: 'Lunch',
  selectedMenu: [],
  dietaryRequirements: '',
  specialInstructions: '',
  quotation: '',
  advancePayment: '0',
  paymentStatus: 'unpaid',
  orderStatus: 'Enquiry',
};

export default function OrdersPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const canManageOrders = PERMISSIONS.canManageOrders(user?.role);
  const { addToast } = useToast();

  const [orders, setOrders] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState(() => searchParams.get('source') || 'all');
  const [paymentFilter, setPaymentFilter] = useState('all');
  const [mealFilter, setMealFilter] = useState('all');

  const [formOpen, setFormOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState(null);
  const [formData, setFormData] = useState(EMPTY_FORM);
  const [formErrors, setFormErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const [selectedOrderId, setSelectedOrderId] = useState(() => searchParams.get('orderId') || null);

  useEffect(() => {
    const paramSource = searchParams.get('source');
    const paramOrderId = searchParams.get('orderId');
    if (paramSource) setSourceFilter(paramSource);
    if (paramOrderId) setSelectedOrderId(paramOrderId);
  }, [searchParams]);
  const [cancelTarget, setCancelTarget] = useState(null);

  // Payment quick update inside drawer
  const [paymentInput, setPaymentInput] = useState('');

  // Discount override modal inside drawer
  const [overrideModalOpen, setOverrideModalOpen] = useState(false);
  const [overrideAmountInput, setOverrideAmountInput] = useState('');
  const [overrideReasonInput, setOverrideReasonInput] = useState('');
  const [savingOverride, setSavingOverride] = useState(false);

  // Enquiry review action modal inside drawer
  const [enquiryModal, setEnquiryModal] = useState(null); // { action, proposedQuotation, customerMessage, note }
  const [savingEnquiryAction, setSavingEnquiryAction] = useState(false);

  // Ingredient calculation & inventory check preview state
  const [calcLoading, setCalcLoading] = useState(false);
  const [calcResult, setCalcResult] = useState(null);
  const [calcError, setCalcError] = useState(null);
  const [stockCheckLoading, setStockCheckLoading] = useState(false);
  const [stockCheckResult, setStockCheckResult] = useState(null);

  const loadOrdersAndCatalog = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [ordersRes, customersRes, menuRes] = await Promise.all([
        ordersApi.list(),
        customersApi.list(),
        menuApi.list({ includeArchived: 'false' }),
      ]);
      setOrders(ordersRes.data || []);
      setCustomers(customersRes.data || []);
      setMenuItems(menuRes.data || []);
    } catch (err) {
      setLoadError(err.message || 'Failed to load orders.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOrdersAndCatalog();
  }, [loadOrdersAndCatalog]);

  const selectedOrder = useMemo(
    () => orders.find((o) => o.id === selectedOrderId) || null,
    [orders, selectedOrderId]
  );

  useEffect(() => {
    if (selectedOrder) {
      setPaymentInput(String(selectedOrder.advancePayment ?? 0));
      setCalcResult(null);
      setCalcError(null);
      setStockCheckResult(null);
      setOverrideModalOpen(false);
      setEnquiryModal(null);
    }
  }, [selectedOrder]);

  const handleQuickEnquiryAction = async (action, extra = {}) => {
    if (!selectedOrder) return;
    setSavingEnquiryAction(true);
    try {
      await ordersApi.enquiryAction(selectedOrder.id, { action, ...extra });
      addToast({
        title: 'Enquiry updated',
        message: `${selectedOrder.orderNumber} updated and customer tracking notified.`,
        variant: 'success',
      });
      setEnquiryModal(null);
      await loadOrdersAndCatalog();
    } catch (err) {
      addToast({ title: 'Enquiry action failed', message: err.message, variant: 'error' });
    } finally {
      setSavingEnquiryAction(false);
    }
  };

  const handleSaveDiscountOverride = async (e) => {
    e.preventDefault();
    if (!selectedOrder) return;
    if (!overrideReasonInput.trim() || overrideReasonInput.trim().length < 3) {
      addToast({
        title: 'Audit reason required',
        message: 'Enter a clear reason before overriding an order discount.',
        variant: 'error',
      });
      return;
    }
    setSavingOverride(true);
    try {
      await ordersApi.overrideDiscount(selectedOrder.id, {
        discountAmount: Number(overrideAmountInput || 0),
        reason: overrideReasonInput.trim(),
      });
      addToast({
        title: 'Discount override saved',
        message: `Updated discount & final quotation for ${selectedOrder.orderNumber}.`,
        variant: 'success',
      });
      setOverrideModalOpen(false);
      await loadOrdersAndCatalog();
    } catch (err) {
      addToast({ title: 'Override failed', message: err.message, variant: 'error' });
    } finally {
      setSavingOverride(false);
    }
  };

  const pendingPortalEnquiries = useMemo(
    () =>
      orders.filter(
        (o) =>
          (o.orderSource || 'ADMIN') === 'CUSTOMER_PORTAL' &&
          (o.orderStatus === 'Enquiry' || o.enquiryStatus === 'pending_review')
      ),
    [orders]
  );

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((order) => {
      const matchesSearch =
        !q ||
        (order.orderNumber || '').toLowerCase().includes(q) ||
        (order.customerName || '').toLowerCase().includes(q) ||
        (order.venue || '').toLowerCase().includes(q) ||
        (order.phone || '').toLowerCase().includes(q);
      const matchesStatus = statusFilter === 'all' || order.orderStatus === statusFilter;
      const matchesSource =
        sourceFilter === 'all' || (order.orderSource || 'ADMIN') === sourceFilter;
      const matchesPayment = paymentFilter === 'all' || order.paymentStatus === paymentFilter;
      const matchesMeal = mealFilter === 'all' || order.mealType === mealFilter;
      return matchesSearch && matchesStatus && matchesSource && matchesPayment && matchesMeal;
    });
  }, [orders, search, statusFilter, sourceFilter, paymentFilter, mealFilter]);

  const openAddModal = () => {
    setEditingOrder(null);
    setFormData(EMPTY_FORM);
    setFormErrors({});
    setFormOpen(true);
  };

  const openEditModal = (order) => {
    setEditingOrder(order);
    setFormData({
      customerId: order.customer?.id || order.customerId || '',
      customerName: order.customerName,
      phone: order.phone,
      eventType: order.eventType,
      eventDate: order.eventDate,
      eventTime: order.eventTime,
      venue: order.venue,
      guestCount: String(order.guestCount),
      mealType: order.mealType,
      selectedMenu: (order.selectedMenu || []).map((m) => ({
        menuItemId: m.menuItemId || null,
        name: m.name,
        servingFactor: m.servingFactor || 1,
      })),
      dietaryRequirements: order.dietaryRequirements || '',
      specialInstructions: order.specialInstructions || '',
      quotation: String(order.quotation),
      advancePayment: String(order.advancePayment),
      paymentStatus: order.paymentStatus,
      orderStatus: order.orderStatus,
    });
    setFormErrors({});
    setFormOpen(true);
  };

  const handleCustomerPick = (customerId) => {
    const match = customers.find((c) => c.id === customerId);
    if (!match) {
      setFormData((prev) => ({ ...prev, customerId: '' }));
      return;
    }
    setFormData((prev) => ({
      ...prev,
      customerId: match.id,
      customerName: match.name,
      phone: match.phone,
      dietaryRequirements: prev.dietaryRequirements || match.dietaryNotes || '',
    }));
  };

  const handleToggleDish = (dish) => {
    setFormData((prev) => {
      const exists = prev.selectedMenu.some(
        (m) => (m.menuItemId && m.menuItemId === dish.id) || m.name === dish.name
      );
      return {
        ...prev,
        selectedMenu: exists
          ? prev.selectedMenu.filter(
              (m) => !(m.menuItemId === dish.id || m.name === dish.name)
            )
          : [
              ...prev.selectedMenu,
              {
                menuItemId: dish.id,
                name: dish.name,
                servingFactor: dish.servingRuleRatio || 1,
              },
            ],
      };
    });
  };

  const validateForm = () => {
    const errors = {};
    if (!formData.customerName.trim()) errors.customerName = 'Customer name is required.';
    if (!formData.phone.trim() || formData.phone.trim().length < 6) {
      errors.phone = 'Valid phone number is required.';
    }
    if (!formData.eventType.trim()) errors.eventType = 'Event type is required.';
    if (!formData.eventDate) errors.eventDate = 'Event date is required.';
    if (!formData.eventTime) errors.eventTime = 'Event time is required.';
    if (!formData.venue.trim()) errors.venue = 'Venue is required.';
    if (!Number(formData.guestCount) || Number(formData.guestCount) <= 0) {
      errors.guestCount = 'Guest count must be greater than 0.';
    }
    if (!formData.selectedMenu.length) {
      errors.selectedMenu = 'Select at least one menu dish.';
    }
    if (Number(formData.quotation) < 0 || formData.quotation === '') {
      errors.quotation = 'Quotation is required.';
    }
    if (Number(formData.advancePayment) < 0) {
      errors.advancePayment = 'Advance payment cannot be negative.';
    }
    if (Number(formData.advancePayment) > Number(formData.quotation)) {
      errors.advancePayment = 'Advance payment cannot exceed quotation.';
    }
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validateForm()) return;

    const payload = {
      customerId: formData.customerId || null,
      customerName: formData.customerName.trim(),
      phone: formData.phone.trim(),
      eventType: formData.eventType.trim(),
      eventDate: formData.eventDate,
      eventTime: formData.eventTime,
      venue: formData.venue.trim(),
      guestCount: Number(formData.guestCount),
      mealType: formData.mealType,
      selectedMenu: formData.selectedMenu,
      dietaryRequirements: formData.dietaryRequirements.trim(),
      specialInstructions: formData.specialInstructions.trim(),
      quotation: Number(formData.quotation),
      advancePayment: Number(formData.advancePayment || 0),
      paymentStatus: formData.paymentStatus,
      orderStatus: formData.orderStatus,
    };

    setSaving(true);
    try {
      if (editingOrder) {
        await ordersApi.update(editingOrder.id, payload);
        addToast({
          title: 'Order updated',
          message: `${editingOrder.orderNumber} saved.`,
          variant: 'success',
        });
      } else {
        const res = await ordersApi.create(payload);
        addToast({
          title: 'Order created',
          message: `${res.data.orderNumber} booked for ${res.data.customerName}.`,
          variant: 'success',
        });
      }
      setFormOpen(false);
      await loadOrdersAndCatalog();
    } catch (err) {
      addToast({ title: 'Order save failed', message: err.message, variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleStatusTransition = async (orderId, nextStatus) => {
    try {
      await ordersApi.updateStatus(orderId, nextStatus);
      addToast({
        title: 'Status transitioned',
        message: `Order updated to ${nextStatus}.`,
        variant: 'success',
      });
      await loadOrdersAndCatalog();
    } catch (err) {
      addToast({ title: 'Transition blocked', message: err.message, variant: 'error' });
    }
  };

  const handleRecordPayment = async () => {
    if (!selectedOrder) return;
    try {
      await ordersApi.updatePayment(selectedOrder.id, {
        advancePayment: Number(paymentInput || 0),
      });
      addToast({
        title: 'Payment recorded',
        message: `Updated payment for ${selectedOrder.orderNumber}.`,
        variant: 'success',
      });
      await loadOrdersAndCatalog();
    } catch (err) {
      addToast({ title: 'Payment update failed', message: err.message, variant: 'error' });
    }
  };

  const handleCalculateIngredients = async () => {
    if (!selectedOrder) return;
    setCalcLoading(true);
    setCalcError(null);
    try {
      const res = await ordersApi.calculateIngredients(selectedOrder.id, {});
      setCalcResult(res.data);
    } catch (err) {
      setCalcResult(null);
      setCalcError({
        message: err.message,
        details: err.details || {},
      });
    } finally {
      setCalcLoading(false);
    }
  };

  const handleCheckInventory = async () => {
    if (!selectedOrder) return;
    setStockCheckLoading(true);
    setCalcError(null);
    try {
      const res = await inventoryApi.checkOrderRequirements(selectedOrder.id);
      setStockCheckResult(res.data);
    } catch (err) {
      setStockCheckResult(null);
      setCalcError({
        message: err.message,
        details: err.details || {},
      });
    } finally {
      setStockCheckLoading(false);
    }
  };

  const renderSourceBadge = (source) => {
    if (source === 'CUSTOMER_PORTAL') {
      return <Badge variant="info">Customer portal</Badge>;
    }
    if (source === 'AI_AGENT') {
      return <Badge variant="warning">AI-assisted</Badge>;
    }
    return <Badge variant="neutral">Admin-created</Badge>;
  };

  const columns = [
    {
      key: 'orderNumber',
      header: 'Order #',
      render: (row) => (
        <div>
          <div style={{ fontWeight: 'var(--font-semibold)' }}>{row.orderNumber}</div>
          <div style={{ marginTop: 4 }}>{renderSourceBadge(row.orderSource || 'ADMIN')}</div>
        </div>
      ),
    },
    {
      key: 'customerName',
      header: 'Customer',
      render: (row) => (
        <div>
          <div style={{ fontWeight: 'var(--font-semibold)' }}>{row.customerName}</div>
          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
            {row.phone}
          </div>
        </div>
      ),
    },
    {
      key: 'eventType',
      header: 'Event & Venue',
      render: (row) => (
        <div>
          <div>{row.eventType}</div>
          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
            {row.venue}
          </div>
        </div>
      ),
    },
    {
      key: 'eventDate',
      header: 'Date / Meal',
      render: (row) => (
        <div>
          <div>
            {formatDate(row.eventDate)} ({row.eventTime})
          </div>
          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
            {row.mealType} • {row.guestCount} guests
          </div>
        </div>
      ),
    },
    {
      key: 'quotation',
      header: 'Payment',
      render: (row) => (
        <div>
          <div style={{ fontWeight: 'var(--font-medium)' }}>{formatCurrency(row.quotation)}</div>
          <Badge variant={getStatusBadgeVariant(row.paymentStatus)}>
            {formatLabel(row.paymentStatus)}
          </Badge>
        </div>
      ),
    },
    {
      key: 'orderStatus',
      header: 'Status',
      render: (row) => (
        <Badge variant={getStatusBadgeVariant(row.orderStatus)} dot>
          {row.orderStatus}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (row) => (
        <div className="cf-row-wrap" style={{ gap: 'var(--space-1)' }}>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            aria-label={`View ${row.orderNumber}`}
            onClick={(e) => {
              e.stopPropagation();
              setSelectedOrderId(row.id);
            }}
          >
            <Eye size={15} />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            aria-label={`Edit ${row.orderNumber}`}
            onClick={(e) => {
              e.stopPropagation();
              openEditModal(row);
            }}
          >
            <Pencil size={15} />
          </Button>
          {row.orderStatus !== 'Cancelled' && row.orderStatus !== 'Completed' && (
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              aria-label={`Cancel ${row.orderNumber}`}
              onClick={(e) => {
                e.stopPropagation();
                setCancelTarget(row);
              }}
            >
              <Trash2 size={15} color="var(--color-danger)" />
            </Button>
          )}
        </div>
      ),
    },
  ];

  if (loadError) {
    return (
      <div className="cf-stack">
        <PageHeader
          title="Orders"
          subtitle="Manage catering orders, customer associations, statuses, and ingredient calculations."
          breadcrumbs={[{ label: 'CaterFlow AI', to: '/dashboard' }, { label: 'Orders' }]}
        />
        <Card>
          <CardBody>
            <ErrorState title="Could not load orders" message={loadError} onRetry={loadOrdersAndCatalog} />
          </CardBody>
        </Card>
      </div>
    );
  }

  return (
    <div className="cf-stack">
      <PageHeader
        title="Orders"
        subtitle="Create catering orders, manage lifecycle transitions, track payments, and preview ingredients."
        breadcrumbs={[{ label: 'CaterFlow AI', to: '/dashboard' }, { label: 'Orders' }]}
        actions={
          <Button variant="primary" leftIcon={<Plus size={16} />} onClick={openAddModal}>
            Add Order
          </Button>
        }
      />

      {pendingPortalEnquiries.length > 0 && (
        <div
          role="status"
          style={{
            padding: 'var(--space-3) var(--space-4)',
            borderRadius: 'var(--radius-lg)',
            background: 'var(--color-info-bg)',
            border: '1px solid var(--color-info-border)',
            color: 'var(--color-info)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)', fontWeight: 600 }}>
            <BellRing size={16} />
            {pendingPortalEnquiries.length} new customer portal{' '}
            {pendingPortalEnquiries.length === 1 ? 'enquiry' : 'enquiries'} awaiting admin review.
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setSourceFilter('CUSTOMER_PORTAL');
              setStatusFilter('Enquiry');
            }}
          >
            Filter Portal Enquiries
          </Button>
        </div>
      )}

      <Card>
        <CardBody>
          <div className="cf-toolbar">
            <div className="cf-toolbar__filters">
              <div style={{ minWidth: 240, flex: '1 1 240px' }}>
                <SearchField
                  id="orders-search"
                  label="Search orders"
                  placeholder="Search customer, order #, venue, phone..."
                  value={search}
                  onChange={setSearch}
                />
              </div>
              <Select
                aria-label="Filter by order status"
                style={{ width: 165 }}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">All Statuses</option>
                {ORDER_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Filter by order source"
                style={{ width: 170 }}
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
              >
                <option value="all">All Sources</option>
                <option value="CUSTOMER_PORTAL">Customer Portal</option>
                <option value="ADMIN">Admin-Created</option>
                <option value="AI_AGENT">AI-Assisted</option>
              </Select>
              <Select
                aria-label="Filter by payment status"
                style={{ width: 155 }}
                value={paymentFilter}
                onChange={(e) => setPaymentFilter(e.target.value)}
              >
                <option value="all">All Payments</option>
                <option value="unpaid">Unpaid</option>
                <option value="partial">Partial</option>
                <option value="paid">Paid</option>
              </Select>
              <Select
                aria-label="Filter by meal type"
                style={{ width: 150 }}
                value={mealFilter}
                onChange={(e) => setMealFilter(e.target.value)}
              >
                <option value="all">All Meals</option>
                <option value="Breakfast">Breakfast</option>
                <option value="Lunch">Lunch</option>
                <option value="Dinner">Dinner</option>
                <option value="Snacks / High Tea">Snacks / High Tea</option>
              </Select>
            </div>
          </div>
        </CardBody>
      </Card>

      <Table
        loading={loading}
        keyField="id"
        columns={columns}
        data={filteredOrders}
        onRowClick={(row) => setSelectedOrderId(row.id)}
        emptyTitle="No orders found"
        emptyDescription="Create your first catering order using Add Order above."
      />

      {/* Add / Edit Order Modal */}
      <Modal
        isOpen={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingOrder ? `Edit Order — ${editingOrder.orderNumber}` : 'New Catering Order'}
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={saving} onClick={handleSubmit}>
              {editingOrder ? 'Save Changes' : 'Create Order'}
            </Button>
          </>
        }
      >
        <form onSubmit={handleSubmit} className="cf-stack" style={{ gap: 'var(--space-4)' }}>
          {customers.length > 0 && (
            <FormField id="ord-cust-select" label="Associate Existing Customer (optional)">
              <Select
                id="ord-cust-select"
                value={formData.customerId}
                onChange={(e) => handleCustomerPick(e.target.value)}
              >
                <option value="">-- Enter new or select existing customer --</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.phone})
                  </option>
                ))}
              </Select>
            </FormField>
          )}

          <div className="cf-form-grid">
            <FormField id="ord-customer" label="Customer Name" required error={formErrors.customerName}>
              <Input
                id="ord-customer"
                value={formData.customerName}
                error={Boolean(formErrors.customerName)}
                onChange={(e) => setFormData({ ...formData, customerName: e.target.value })}
              />
            </FormField>
            <FormField id="ord-phone" label="Phone" required error={formErrors.phone}>
              <Input
                id="ord-phone"
                value={formData.phone}
                error={Boolean(formErrors.phone)}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
              />
            </FormField>
            <FormField id="ord-eventType" label="Event Type" required error={formErrors.eventType}>
              <Input
                id="ord-eventType"
                value={formData.eventType}
                error={Boolean(formErrors.eventType)}
                onChange={(e) => setFormData({ ...formData, eventType: e.target.value })}
                placeholder="Wedding Reception, Corporate Lunch..."
              />
            </FormField>
            <FormField id="ord-mealType" label="Meal Type" required>
              <Select
                id="ord-mealType"
                value={formData.mealType}
                onChange={(e) => setFormData({ ...formData, mealType: e.target.value })}
              >
                <option value="Breakfast">Breakfast</option>
                <option value="Lunch">Lunch</option>
                <option value="Dinner">Dinner</option>
                <option value="Snacks / High Tea">Snacks / High Tea</option>
              </Select>
            </FormField>
            <FormField id="ord-date" label="Event Date" required error={formErrors.eventDate}>
              <Input
                id="ord-date"
                type="date"
                value={formData.eventDate}
                error={Boolean(formErrors.eventDate)}
                onChange={(e) => setFormData({ ...formData, eventDate: e.target.value })}
              />
            </FormField>
            <FormField id="ord-time" label="Event Time" required error={formErrors.eventTime}>
              <Input
                id="ord-time"
                type="time"
                value={formData.eventTime}
                error={Boolean(formErrors.eventTime)}
                onChange={(e) => setFormData({ ...formData, eventTime: e.target.value })}
              />
            </FormField>
            <FormField id="ord-venue" label="Venue" required error={formErrors.venue}>
              <Input
                id="ord-venue"
                value={formData.venue}
                error={Boolean(formErrors.venue)}
                onChange={(e) => setFormData({ ...formData, venue: e.target.value })}
              />
            </FormField>
            <FormField id="ord-guests" label="Guest Count" required error={formErrors.guestCount}>
              <Input
                id="ord-guests"
                type="number"
                min="1"
                value={formData.guestCount}
                error={Boolean(formErrors.guestCount)}
                onChange={(e) => setFormData({ ...formData, guestCount: e.target.value })}
              />
            </FormField>
          </div>

          <FormField id="ord-menu" label="Selected Menu Dishes" required error={formErrors.selectedMenu}>
            {menuItems.length === 0 ? (
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                No active menu items found. Add dishes in Menu & Recipes first.
              </div>
            ) : (
              <div className="cf-row-wrap" style={{ gap: 'var(--space-2)' }}>
                {menuItems.map((dish) => {
                  const selected = formData.selectedMenu.some(
                    (m) => m.menuItemId === dish.id || m.name === dish.name
                  );
                  return (
                    <Button
                      key={dish.id}
                      type="button"
                      size="sm"
                      variant={selected ? 'primary' : 'outline'}
                      onClick={() => handleToggleDish(dish)}
                    >
                      {dish.name}
                    </Button>
                  );
                })}
              </div>
            )}
          </FormField>

          <div className="cf-form-grid">
            <FormField id="ord-quotation" label="Quotation (₹)" required error={formErrors.quotation}>
              <Input
                id="ord-quotation"
                type="number"
                min="0"
                value={formData.quotation}
                error={Boolean(formErrors.quotation)}
                onChange={(e) => setFormData({ ...formData, quotation: e.target.value })}
              />
            </FormField>
            <FormField id="ord-advance" label="Advance Payment (₹)" error={formErrors.advancePayment}>
              <Input
                id="ord-advance"
                type="number"
                min="0"
                value={formData.advancePayment}
                error={Boolean(formErrors.advancePayment)}
                onChange={(e) => setFormData({ ...formData, advancePayment: e.target.value })}
              />
            </FormField>
            {!editingOrder && (
              <FormField id="ord-status" label="Initial Status">
                <Select
                  id="ord-status"
                  value={formData.orderStatus}
                  onChange={(e) => setFormData({ ...formData, orderStatus: e.target.value })}
                >
                  <option value="Enquiry">Enquiry</option>
                  <option value="Quotation">Quotation</option>
                  <option value="Confirmed">Confirmed</option>
                </Select>
              </FormField>
            )}
          </div>

          <FormField id="ord-dietary" label="Dietary Requirements">
            <Input
              id="ord-dietary"
              value={formData.dietaryRequirements}
              onChange={(e) => setFormData({ ...formData, dietaryRequirements: e.target.value })}
            />
          </FormField>

          <FormField id="ord-instructions" label="Special Instructions">
            <Textarea
              id="ord-instructions"
              value={formData.specialInstructions}
              onChange={(e) => setFormData({ ...formData, specialInstructions: e.target.value })}
            />
          </FormField>
        </form>
      </Modal>

      {/* Order Details & Ingredient Calculation Drawer */}
      <DetailDrawer
        isOpen={Boolean(selectedOrder)}
        onClose={() => setSelectedOrderId(null)}
        title={selectedOrder ? `${selectedOrder.orderNumber} — ${selectedOrder.customerName}` : ''}
        subtitle={selectedOrder ? `${selectedOrder.eventType} • ${selectedOrder.venue}` : ''}
        footer={
          selectedOrder && (
            <>
              {selectedOrder.orderStatus !== 'Cancelled' &&
                selectedOrder.orderStatus !== 'Completed' && (
                  <Button variant="danger" onClick={() => setCancelTarget(selectedOrder)}>
                    Cancel Order
                  </Button>
                )}
              <Button
                variant="outline"
                onClick={() => {
                  const target = selectedOrder;
                  setSelectedOrderId(null);
                  openEditModal(target);
                }}
              >
                Edit Order
              </Button>
            </>
          )
        }
      >
        {selectedOrder && (
          <div className="cf-stack" style={{ gap: 'var(--space-5)' }}>
            <div className="cf-row-wrap" style={{ gap: 8 }}>
              <Badge variant={getStatusBadgeVariant(selectedOrder.orderStatus)} dot>
                Order: {selectedOrder.orderStatus}
              </Badge>
              <Badge variant={getStatusBadgeVariant(selectedOrder.paymentStatus)}>
                Payment: {formatLabel(selectedOrder.paymentStatus)}
              </Badge>
              {renderSourceBadge(selectedOrder.orderSource || 'ADMIN')}
              {selectedOrder.enquiryStatus && selectedOrder.enquiryStatus !== 'none' && (
                <Badge variant="info">Review: {formatLabel(selectedOrder.enquiryStatus)}</Badge>
              )}
            </div>

            {/* Admin Enquiry Review Workflow */}
            {canManageOrders &&
              ['Enquiry', 'Quotation'].includes(selectedOrder.orderStatus) && (
                <div
                  style={{
                    padding: 'var(--space-3)',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--color-primary-border)',
                    background: 'var(--color-primary-soft)',
                  }}
                >
                  <div className="cf-detail-item__label" style={{ marginBottom: 8 }}>
                    Enquiry &amp; Quotation Workflow
                  </div>
                  <div className="cf-row-wrap" style={{ gap: 8 }}>
                    {selectedOrder.orderStatus === 'Enquiry' && (
                      <Button
                        size="sm"
                        variant="outline"
                        loading={savingEnquiryAction}
                        onClick={() => handleQuickEnquiryAction('accept_enquiry')}
                      >
                        Accept Enquiry
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      leftIcon={<MessageSquare size={14} />}
                      onClick={() =>
                        setEnquiryModal({
                          action: 'request_info',
                          customerMessage: '',
                          note: '',
                          proposedQuotation: String(selectedOrder.quotation),
                        })
                      }
                    >
                      Request Info
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      leftIcon={<Send size={14} />}
                      onClick={() =>
                        setEnquiryModal({
                          action: 'send_quotation',
                          customerMessage: '',
                          note: '',
                          proposedQuotation: String(selectedOrder.quotation),
                        })
                      }
                    >
                      {selectedOrder.orderStatus === 'Enquiry'
                        ? 'Review & Send Quotation'
                        : 'Update & Resend Quotation'}
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() =>
                        setEnquiryModal({
                          action: 'reject_enquiry',
                          customerMessage: '',
                          note: '',
                          proposedQuotation: String(selectedOrder.quotation),
                        })
                      }
                    >
                      Reject Enquiry
                    </Button>
                  </div>
                </div>
              )}

            {/* Allowed Status Transitions */}
            <div>
              <div className="cf-detail-item__label" style={{ marginBottom: 6 }}>
                Allowed Lifecycle Transitions
              </div>
              {(ALLOWED_TRANSITIONS[selectedOrder.orderStatus] || []).length === 0 ? (
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                  Order is in terminal status ({selectedOrder.orderStatus}).
                </div>
              ) : (
                <div className="cf-row-wrap" style={{ gap: 'var(--space-2)' }}>
                  {(ALLOWED_TRANSITIONS[selectedOrder.orderStatus] || []).map((nextSt) => (
                    <Button
                      key={nextSt}
                      size="sm"
                      variant={nextSt === 'Cancelled' ? 'danger' : 'outline'}
                      onClick={() =>
                        nextSt === 'Cancelled'
                          ? setCancelTarget(selectedOrder)
                          : handleStatusTransition(selectedOrder.id, nextSt)
                      }
                    >
                      Move to {nextSt}
                    </Button>
                  ))}
                </div>
              )}
            </div>

            <div className="cf-detail-grid">
              <div>
                <div className="cf-detail-item__label">Customer Contact</div>
                <div className="cf-detail-item__value">
                  {selectedOrder.phone}
                  {selectedOrder.email ? ` • ${selectedOrder.email}` : ''}
                </div>
              </div>
              <div>
                <div className="cf-detail-item__label">Submitted / Package</div>
                <div className="cf-detail-item__value">
                  {selectedOrder.createdAt ? formatDate(selectedOrder.createdAt) : '—'}
                  {selectedOrder.packageName ? ` • ${selectedOrder.packageName}` : ''}
                </div>
              </div>
              <div>
                <div className="cf-detail-item__label">Date &amp; Time</div>
                <div className="cf-detail-item__value">
                  {formatDate(selectedOrder.eventDate)} at {selectedOrder.eventTime}
                </div>
              </div>
              <div>
                <div className="cf-detail-item__label">Guest Count &amp; Meal</div>
                <div className="cf-detail-item__value">
                  {selectedOrder.guestCount} guests ({selectedOrder.mealType})
                </div>
              </div>
              <div>
                <div className="cf-detail-item__label">Quotation / Paid</div>
                <div className="cf-detail-item__value">
                  {formatCurrency(selectedOrder.quotation)} /{' '}
                  {formatCurrency(selectedOrder.advancePayment)}
                </div>
              </div>
            </div>

            {selectedOrder.specialInstructions && (
              <div
                style={{
                  padding: 'var(--space-2) var(--space-3)',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--color-bg-subtle)',
                  fontSize: 'var(--text-xs)',
                }}
              >
                <strong>Customer Special Instructions:</strong> {selectedOrder.specialInstructions}
              </div>
            )}

            {/* Pricing & Bulk Discount Breakdown */}
            {(() => {
              const discSnap = selectedOrder.appliedDiscountSnapshot || null;
              const origSubtotal =
                selectedOrder.originalSubtotal ??
                selectedOrder.pricingSnapshot?.breakdown?.originalSubtotal ??
                selectedOrder.quotation;
              const discAmt =
                selectedOrder.discountAmount ??
                selectedOrder.pricingSnapshot?.breakdown?.discountAmount ??
                0;
              return (
                <div
                  style={{
                    padding: 'var(--space-3)',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--color-border)',
                    background: 'var(--color-bg-subtle)',
                  }}
                >
                  <div
                    className="cf-row-wrap"
                    style={{ justifyContent: 'space-between', marginBottom: 8 }}
                  >
                    <strong style={{ fontSize: 'var(--text-sm)' }}>
                      Pricing &amp; Bulk Discount Breakdown
                    </strong>
                    {canManageOrders &&
                      selectedOrder.orderStatus !== 'Cancelled' &&
                      selectedOrder.orderStatus !== 'Completed' && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setOverrideAmountInput(String(discAmt));
                            setOverrideReasonInput('');
                            setOverrideModalOpen(true);
                          }}
                        >
                          Override Discount
                        </Button>
                      )}
                  </div>
                  <div className="cf-detail-grid" style={{ gap: 8 }}>
                    <div>
                      <div className="cf-detail-item__label">Original Subtotal</div>
                      <div className="cf-detail-item__value">{formatCurrency(origSubtotal)}</div>
                    </div>
                    <div>
                      <div className="cf-detail-item__label">Applied Discount Rule</div>
                      <div className="cf-detail-item__value">
                        {discSnap?.ruleName || 'No automatic bulk discount'}
                        {discSnap?.isManualOverride && (
                          <Badge variant="warning" style={{ marginLeft: 6 }}>
                            Manual Override
                          </Badge>
                        )}
                      </div>
                    </div>
                    <div>
                      <div className="cf-detail-item__label">Discount Value / Amount</div>
                      <div className="cf-detail-item__value" style={{ color: 'var(--color-success)' }}>
                        {discSnap
                          ? `${
                              discSnap.discountType === 'percentage'
                                ? `${discSnap.discountValue}%`
                                : formatCurrency(discSnap.discountValue)
                            } (-${formatCurrency(discAmt)})`
                          : formatCurrency(discAmt)}
                      </div>
                    </div>
                    <div>
                      <div className="cf-detail-item__label">Final Quoted Amount</div>
                      <div className="cf-detail-item__value">
                        <strong>{formatCurrency(selectedOrder.quotation)}</strong>
                      </div>
                    </div>
                  </div>
                  {discSnap?.overrideReason && (
                    <div style={{ marginTop: 6, fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                      Audit Reason: {discSnap.overrideReason}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Payment Tracker */}
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-end',
                gap: 'var(--space-2)',
              }}
            >
              <div style={{ flex: 1 }}>
                <FormField id="drawer-payment-input" label="Update Paid Amount (₹)">
                  <Input
                    id="drawer-payment-input"
                    type="number"
                    min="0"
                    max={selectedOrder.quotation}
                    value={paymentInput}
                    onChange={(e) => setPaymentInput(e.target.value)}
                  />
                </FormField>
              </div>
              <Button variant="outline" onClick={handleRecordPayment}>
                Save Payment
              </Button>
            </div>

            <div>
              <div className="cf-detail-item__label" style={{ marginBottom: 8 }}>
                Selected Menu ({selectedOrder.selectedMenu?.length || 0} dishes)
              </div>
              <div className="cf-row-wrap" style={{ gap: 'var(--space-2)' }}>
                {(selectedOrder.selectedMenu || []).map((dish, idx) => {
                  const matchedMenu = menuItems.find(
                    (m) =>
                      String(m.id) === String(dish.menuItemId) ||
                      String(m.name || '').toLowerCase() === String(dish.name || '').toLowerCase()
                  );
                  return (
                    <div
                      key={`${dish.name}-${idx}`}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '4px 10px 4px 4px',
                        border: '1px solid var(--color-border)',
                        borderRadius: 'var(--radius-md)',
                        background: 'var(--color-bg-surface)',
                        fontSize: 'var(--text-xs)',
                      }}
                    >
                      <FoodImage
                        src={dish.imageUrl || matchedMenu?.imageUrl}
                        alt={dish.name}
                        kind="dish"
                        compact
                        style={{ width: 28, height: 28 }}
                      />
                      <span style={{ fontWeight: 500 }}>{dish.name}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Deterministic Ingredient Requirement Preview */}
            <div
              style={{
                paddingTop: 'var(--space-4)',
                borderTop: '1px solid var(--color-border)',
              }}
            >
              <div
                className="cf-row-wrap"
                style={{ justifyContent: 'space-between', marginBottom: 'var(--space-3)' }}
              >
                <div>
                  <div style={{ fontWeight: 'var(--font-semibold)', fontSize: 'var(--text-sm)' }}>
                    Ingredient Requirement Preview
                  </div>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                    Deterministic scaling from approved recipes only
                  </div>
                </div>
                <div className="cf-row-wrap" style={{ gap: 'var(--space-2)' }}>
                  <Button
                    variant="outline"
                    size="sm"
                    loading={calcLoading}
                    leftIcon={<Calculator size={14} />}
                    onClick={handleCalculateIngredients}
                  >
                    Calculate
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={stockCheckLoading}
                    leftIcon={<PackageSearch size={14} />}
                    onClick={handleCheckInventory}
                  >
                    Check Stock
                  </Button>
                </div>
              </div>

              {calcError && (
                <div
                  role="alert"
                  style={{
                    padding: 'var(--space-3)',
                    borderRadius: 'var(--radius-md)',
                    backgroundColor: 'var(--color-warning-bg)',
                    border: '1px solid var(--color-warning-border)',
                    fontSize: 'var(--text-xs)',
                  }}
                >
                  <div style={{ fontWeight: 600, color: 'var(--color-warning)', marginBottom: 6 }}>
                    {calcError.message}
                  </div>
                  {(calcError.details?.missingRecipes || []).map((item, idx) => (
                    <div key={`m-${idx}`}>• Missing recipe for: {item.dishName}</div>
                  ))}
                  {(calcError.details?.unapprovedRecipes || []).map((item, idx) => (
                    <div key={`u-${idx}`}>
                      • Unapproved recipe: {item.recipeName} ({item.approvalStatus})
                    </div>
                  ))}
                  <div style={{ marginTop: 8 }}>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => navigate('/menu-recipes')}
                    >
                      Open Menu & Recipes
                    </Button>
                  </div>
                </div>
              )}

              {calcResult && (
                <div className="cf-stack" style={{ gap: 'var(--space-3)' }}>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                    Scaled for <strong>{calcResult.guestCount} guests</strong> across{' '}
                    <strong>{calcResult.dishes.length} approved recipe(s)</strong>:
                  </div>
                  <Table
                    keyField="name"
                    columns={[
                      { key: 'name', header: 'Ingredient' },
                      {
                        key: 'required',
                        header: 'Required',
                        render: (r) => (
                          <strong>
                            {r.requiredQuantity} {r.unit}
                          </strong>
                        ),
                      },
                      {
                        key: 'breakdown',
                        header: 'Dishes',
                        render: (r) =>
                          r.breakdown
                            .map((b) => `${b.dishName}: ${b.quantity} ${b.unit}`)
                            .join(' + '),
                      },
                    ]}
                    data={calcResult.ingredients}
                  />
                </div>
              )}

              {stockCheckResult && (
                <div className="cf-stack" style={{ gap: 'var(--space-3)', marginTop: 'var(--space-3)' }}>
                  <div className="cf-row-wrap" style={{ justifyContent: 'space-between' }}>
                    <Badge variant={stockCheckResult.hasShortages ? 'danger' : 'success'} dot>
                      {stockCheckResult.hasShortages
                        ? `${stockCheckResult.insufficientItems.length} Shortage(s) Detected`
                        : 'All Ingredients Sufficient'}
                    </Badge>
                    {stockCheckResult.hasShortages && (
                      <Button
                        size="sm"
                        variant="primary"
                        leftIcon={<ShoppingCart size={14} />}
                        onClick={() =>
                          navigate('/procurement', {
                            state: {
                              prefillShortage: {
                                orderId: selectedOrder.id,
                                orderNumber: selectedOrder.orderNumber,
                                items: stockCheckResult.insufficientItems.filter(
                                  (it) => it.ingredientId
                                ),
                              },
                            },
                          })
                        }
                      >
                        Prepare Purchase Request
                      </Button>
                    )}
                  </div>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                    {stockCheckResult.reservationPolicy?.description}
                  </div>
                  <Table
                    keyField="name"
                    columns={[
                      { key: 'name', header: 'Ingredient' },
                      {
                        key: 'req',
                        header: 'Required',
                        render: (r) => `${r.requiredQuantity} ${r.unit}`,
                      },
                      {
                        key: 'avail',
                        header: 'Available',
                        render: (r) => `${r.availableStock} ${r.unit}`,
                      },
                      {
                        key: 'short',
                        header: 'Shortfall',
                        render: (r) =>
                          r.shortfall > 0 ? (
                            <Badge variant="danger">
                              -{r.shortfall} {r.unit}
                            </Badge>
                          ) : (
                            <Badge variant="success">OK</Badge>
                          ),
                      },
                    ]}
                    data={[
                      ...stockCheckResult.insufficientItems,
                      ...stockCheckResult.sufficientItems,
                    ]}
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </DetailDrawer>

      {/* Cancel Order Confirmation */}
      <ConfirmDialog
        isOpen={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        onConfirm={async () => {
          try {
            await ordersApi.cancel(cancelTarget.id, 'Cancelled by user');
            addToast({
              title: 'Order cancelled',
              message: `${cancelTarget.orderNumber} marked Cancelled.`,
              variant: 'warning',
            });
            setCancelTarget(null);
            await loadOrdersAndCatalog();
          } catch (err) {
            addToast({ title: 'Cancel failed', message: err.message, variant: 'error' });
          }
        }}
        title="Cancel Catering Order"
        message={
          cancelTarget
            ? `Are you sure you want to cancel ${cancelTarget.orderNumber} for ${cancelTarget.customerName}?`
            : ''
        }
        confirmLabel="Yes, Cancel Order"
        variant="danger"
      />

      {/* Manual Discount Override Modal */}
      <Modal
        isOpen={overrideModalOpen}
        onClose={() => setOverrideModalOpen(false)}
        title={`Override Order Discount — ${selectedOrder?.orderNumber || ''}`}
        footer={
          <>
            <Button variant="outline" onClick={() => setOverrideModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={savingOverride} onClick={handleSaveDiscountOverride}>
              Apply &amp; Audit Override
            </Button>
          </>
        }
      >
        <form onSubmit={handleSaveDiscountOverride} className="cf-stack" style={{ gap: 'var(--space-4)' }}>
          <div style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-secondary)' }}>
            Original Subtotal:{' '}
            <strong>
              {formatCurrency(
                selectedOrder?.originalSubtotal ??
                  selectedOrder?.pricingSnapshot?.breakdown?.originalSubtotal ??
                  selectedOrder?.quotation ??
                  0
              )}
            </strong>
          </div>
          <FormField id="ord-disc-amt" label="Override Discount Amount (₹)" required>
            <Input
              id="ord-disc-amt"
              type="number"
              min="0"
              step="1"
              value={overrideAmountInput}
              onChange={(e) => setOverrideAmountInput(e.target.value)}
            />
          </FormField>
          <FormField
            id="ord-disc-reason"
            label="Audit Reason"
            required
            hint="Recorded permanently in the business activity log."
          >
            <Textarea
              id="ord-disc-reason"
              value={overrideReasonInput}
              onChange={(e) => setOverrideReasonInput(e.target.value)}
              placeholder="e.g., VIP repeat client goodwill adjustment approved by owner"
            />
          </FormField>
        </form>
      </Modal>

      {/* Admin Enquiry Action Modal */}
      <Modal
        isOpen={Boolean(enquiryModal)}
        onClose={() => !savingEnquiryAction && setEnquiryModal(null)}
        title={
          enquiryModal?.action === 'send_quotation'
            ? `Send Formal Quotation — ${selectedOrder?.orderNumber || ''}`
            : enquiryModal?.action === 'request_info'
              ? `Request Customer Info — ${selectedOrder?.orderNumber || ''}`
              : `Reject Enquiry — ${selectedOrder?.orderNumber || ''}`
        }
        footer={
          enquiryModal && (
            <>
              <Button variant="outline" onClick={() => setEnquiryModal(null)}>
                Cancel
              </Button>
              <Button
                variant={enquiryModal.action === 'reject_enquiry' ? 'danger' : 'primary'}
                loading={savingEnquiryAction}
                onClick={() =>
                  handleQuickEnquiryAction(enquiryModal.action, {
                    ...(enquiryModal.action === 'send_quotation'
                      ? { proposedQuotation: Number(enquiryModal.proposedQuotation) }
                      : {}),
                    customerMessage: enquiryModal.customerMessage,
                    note: enquiryModal.note,
                  })
                }
              >
                {enquiryModal.action === 'send_quotation'
                  ? 'Send Quotation to Customer'
                  : enquiryModal.action === 'request_info'
                    ? 'Send Info Request'
                    : 'Reject & Cancel Enquiry'}
              </Button>
            </>
          )
        }
      >
        {enquiryModal && (
          <div className="cf-stack" style={{ gap: 'var(--space-4)' }}>
            {enquiryModal.action === 'send_quotation' && (
              <FormField
                id="enq-proposed-quote"
                label="Proposed Quotation Amount (₹)"
                hint="Any manual adjustment is recorded in the activity audit log."
              >
                <Input
                  id="enq-proposed-quote"
                  type="number"
                  min="0"
                  value={enquiryModal.proposedQuotation}
                  onChange={(e) =>
                    setEnquiryModal((prev) => ({ ...prev, proposedQuotation: e.target.value }))
                  }
                />
              </FormField>
            )}
            {enquiryModal.action === 'reject_enquiry' && (
              <FormField id="enq-reject-reason" label="Rejection Reason (Required)" required>
                <Textarea
                  id="enq-reject-reason"
                  value={enquiryModal.note}
                  onChange={(e) =>
                    setEnquiryModal((prev) => ({ ...prev, note: e.target.value }))
                  }
                  placeholder="e.g., Requested date fully booked at Rajahmundry kitchen"
                />
              </FormField>
            )}
            <FormField
              id="enq-cust-msg"
              label={
                enquiryModal.action === 'request_info'
                  ? 'Message to Customer (Required)'
                  : 'Optional Message for Customer Tracker'
              }
              required={enquiryModal.action === 'request_info'}
            >
              <Textarea
                id="enq-cust-msg"
                value={enquiryModal.customerMessage}
                onChange={(e) =>
                  setEnquiryModal((prev) => ({ ...prev, customerMessage: e.target.value }))
                }
                placeholder="Appears on the customer's verified tracking page..."
              />
            </FormField>
          </div>
        )}
      </Modal>
    </div>
  );
}
