import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Clock,
  FilterX,
  IndianRupee,
  ListChecks,
  PackageOpen,
  Plus,
  RefreshCw,
  Store,
  Wallet,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { PageHeader } from '../components/layout';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  ErrorState,
  FoodImage,
  Input,
  Select,
  Skeleton,
  StatCard,
  Table,
} from '../components/ui';
import { canAccessRoute } from '../config/permissions';
import { useAuth } from '../hooks/useAuth';
import { reportsApi } from '../services/api';
import {
  formatCurrency,
  formatDate,
  formatLabel,
  getStatusBadgeVariant,
} from '../utils/formatters';

const STATUS_COLORS = {
  enquiry: '#64748b',
  quotation: '#0284c7',
  confirmed: '#059669',
  preparing: '#d97706',
  ready: '#0d9488',
  completed: '#15803d',
  cancelled: '#b91c1c',
};

const INITIAL_FILTERS = {
  startDate: '',
  endDate: '',
  eventType: 'all',
  orderStatus: 'all',
  paymentStatus: 'all',
};

function normalizeStatusKey(raw = '') {
  return String(raw).trim().toLowerCase().replace(/\s+/g, '_');
}

export default function DashboardPage() {
  const navigate = useNavigate();
  const { user, isDemoMode } = useAuth();
  const role = user?.role;

  const canOrders = canAccessRoute(role, '/orders');
  const canInventory = canAccessRoute(role, '/inventory');
  const canTasks = canAccessRoute(role, '/staff-tasks');
  const canCalendar = canAccessRoute(role, '/event-calendar');
  const canReports = canAccessRoute(role, '/reports');

  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDashboard = useCallback(async (activeFilters) => {
    setLoading(true);
    setError('');
    try {
      const res = await reportsApi.dashboard(activeFilters);
      setDashboard(res?.data || null);
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'Unable to load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard(filters);
  }, [filters, loadDashboard]);

  const metrics = dashboard?.metrics || {};
  const financials = dashboard?.financials || null;
  const recentOrders = dashboard?.recentOrders || [];
  const upcomingEvents = dashboard?.upcomingEvents || [];
  const todaysTasks = dashboard?.todaysTasks || [];
  const lowStockAlerts = dashboard?.lowStockAlerts || [];
  const operationalAlerts = dashboard?.operationalAlerts || [];
  const revenueChart = dashboard?.revenueChart || [];
  const orderStatusChart = useMemo(
    () => (dashboard?.orderStatusChart || []).filter((entry) => entry.count > 0 || !filters.orderStatus || filters.orderStatus === 'all'),
    [dashboard, filters.orderStatus]
  );

  const hasActiveFilters = Boolean(
    filters.startDate ||
      filters.endDate ||
      filters.eventType !== 'all' ||
      filters.orderStatus !== 'all' ||
      filters.paymentStatus !== 'all'
  );

  const handleFilterChange = (field, value) => {
    setFilters((prev) => ({ ...prev, [field]: value }));
  };

  const resetFilters = () => {
    setFilters(INITIAL_FILTERS);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}>
      <PageHeader
        title="Dashboard"
        subtitle={
          isDemoMode || dashboard?.isDemo
            ? 'Demo operations & financial metrics computed from active Demo Mode records.'
            : 'Real-time catering operations, revenue, inventory, and kitchen readiness overview.'
        }
        breadcrumbs={[{ label: 'CaterFlow AI' }, { label: 'Dashboard' }]}
        actions={
          <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
            <Button
              variant="outline"
              size="sm"
              leftIcon={<Store size={15} />}
              onClick={() => navigate('/customer')}
            >
              View Customer Portal
            </Button>
            <Button
              variant="outline"
              size="sm"
              leftIcon={<RefreshCw size={15} />}
              onClick={() => loadDashboard(filters)}
              disabled={loading}
            >
              Refresh
            </Button>
            {canReports && (
              <Button
                variant="outline"
                size="sm"
                leftIcon={<BarChart3 size={15} />}
                onClick={() => navigate('/reports')}
              >
                Full Reports
              </Button>
            )}
            {canOrders && (
              <Button size="sm" leftIcon={<Plus size={15} />} onClick={() => navigate('/orders')}>
                New Order
              </Button>
            )}
          </div>
        }
      />

      {(isDemoMode || dashboard?.isDemo) && (
        <div
          role="status"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 'var(--space-2)',
            padding: '10px 14px',
            borderRadius: 'var(--radius-md)',
            background: '#fffbeb',
            border: '1px solid #fde68a',
            fontSize: 'var(--text-sm)',
            color: '#92400e',
          }}
        >
          <span>
            <strong>DEMO MODE DATA:</strong> All figures below reflect live demo session mutations until Supabase PostgreSQL is connected.
          </span>
          <Badge variant="warning">DEMO</Badge>
        </div>
      )}

      {/* Backend Filter Controls */}
      <Card>
        <CardBody>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))',
              gap: 'var(--space-3)',
              alignItems: 'end',
            }}
          >
            <div>
              <label style={{ display: 'block', fontSize: 'var(--text-xs)', fontWeight: 600, marginBottom: 4 }}>
                Start Date
              </label>
              <Input
                type="date"
                value={filters.startDate}
                onChange={(e) => handleFilterChange('startDate', e.target.value)}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 'var(--text-xs)', fontWeight: 600, marginBottom: 4 }}>
                End Date
              </label>
              <Input
                type="date"
                value={filters.endDate}
                onChange={(e) => handleFilterChange('endDate', e.target.value)}
              />
            </div>
            {canOrders && (
              <>
                <div>
                  <label style={{ display: 'block', fontSize: 'var(--text-xs)', fontWeight: 600, marginBottom: 4 }}>
                    Event Type
                  </label>
                  <Select
                    value={filters.eventType}
                    onChange={(e) => handleFilterChange('eventType', e.target.value)}
                  >
                    <option value="all">All Event Types</option>
                    <option value="Wedding">Wedding</option>
                    <option value="Corporate">Corporate</option>
                    <option value="Birthday">Birthday</option>
                    <option value="Engagement">Engagement</option>
                    <option value="Festival">Festival</option>
                  </Select>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 'var(--text-xs)', fontWeight: 600, marginBottom: 4 }}>
                    Order Status
                  </label>
                  <Select
                    value={filters.orderStatus}
                    onChange={(e) => handleFilterChange('orderStatus', e.target.value)}
                  >
                    <option value="all">All Statuses</option>
                    <option value="Enquiry">Enquiry</option>
                    <option value="Quotation">Quotation</option>
                    <option value="Confirmed">Confirmed</option>
                    <option value="Preparing">Preparing</option>
                    <option value="Ready">Ready</option>
                    <option value="Completed">Completed</option>
                    <option value="Cancelled">Cancelled</option>
                  </Select>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 'var(--text-xs)', fontWeight: 600, marginBottom: 4 }}>
                    Payment Status
                  </label>
                  <Select
                    value={filters.paymentStatus}
                    onChange={(e) => handleFilterChange('paymentStatus', e.target.value)}
                  >
                    <option value="all">All Payments</option>
                    <option value="paid">Paid</option>
                    <option value="partial">Partial</option>
                    <option value="unpaid">Unpaid</option>
                  </Select>
                </div>
              </>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button
                variant="outline"
                size="sm"
                leftIcon={<FilterX size={14} />}
                onClick={resetFilters}
                disabled={!hasActiveFilters}
              >
                Clear Filters
              </Button>
            </div>
          </div>
        </CardBody>
      </Card>

      {error ? (
        <Card>
          <CardBody>
            <ErrorState
              title="Dashboard could not be loaded"
              message={error}
              onRetry={() => loadDashboard(filters)}
            />
          </CardBody>
        </Card>
      ) : loading && !dashboard ? (
        <div className="cf-kpi-grid">
          {Array.from({ length: 8 }).map((_, idx) => (
            <Card key={idx}>
              <CardBody>
                <Skeleton width="55%" height="14px" />
                <div style={{ marginTop: 10 }}>
                  <Skeleton width="75%" height="26px" />
                </div>
              </CardBody>
            </Card>
          ))}
        </div>
      ) : (
        <>
          {/* 8 Core Role-Scoped Metrics */}
          <div className="cf-kpi-grid">
            {metrics.upcomingEventsCount !== null && (
              <StatCard
                label="Upcoming Events"
                value={metrics.upcomingEventsCount}
                meta="Active scheduled functions"
                icon={CalendarClock}
                onClick={canCalendar ? () => navigate('/event-calendar') : undefined}
              />
            )}
            {metrics.totalOrders !== null && (
              <StatCard
                label="Total Orders"
                value={metrics.totalOrders}
                meta={`${metrics.cancelledOrders || 0} cancelled excluded from billing`}
                icon={ClipboardList}
                onClick={canOrders ? () => navigate('/orders') : undefined}
              />
            )}
            {metrics.pendingOrders !== null && (
              <StatCard
                label="Pending Orders"
                value={metrics.pendingOrders}
                meta="Enquiry & quotation pipeline"
                icon={Clock}
                tone={metrics.pendingOrders > 0 ? 'warning' : 'default'}
                onClick={canOrders ? () => navigate('/orders') : undefined}
              />
            )}
            {metrics.completedOrders !== null && (
              <StatCard
                label="Completed Orders"
                value={metrics.completedOrders}
                meta="Delivered orders only"
                icon={CheckCircle2}
                onClick={canOrders ? () => navigate('/orders') : undefined}
              />
            )}
            {metrics.lowStockCount !== null && (
              <StatCard
                label="Low-Stock Ingredients"
                value={metrics.lowStockCount}
                meta="Available stock <= minimum"
                icon={PackageOpen}
                tone={metrics.lowStockCount > 0 ? 'danger' : 'default'}
                onClick={canInventory ? () => navigate('/inventory') : undefined}
              />
            )}
            {metrics.pendingTasksCount !== null && (
              <StatCard
                label="Pending Kitchen Tasks"
                value={metrics.pendingTasksCount}
                meta={role === 'kitchen_staff' ? 'Assigned to you' : 'Open prep tasks'}
                icon={ListChecks}
                tone={metrics.pendingTasksCount > 0 ? 'warning' : 'default'}
                onClick={canTasks ? () => navigate('/staff-tasks') : undefined}
              />
            )}
            {metrics.recordedRevenue !== null && (
              <StatCard
                label="Recorded Revenue"
                value={formatCurrency(metrics.recordedRevenue)}
                meta={`Quoted pipeline: ${formatCurrency(metrics.quotedAmount || 0)}`}
                icon={IndianRupee}
                onClick={canReports ? () => navigate('/reports') : undefined}
              />
            )}
            {metrics.outstandingPayments !== null && (
              <StatCard
                label="Outstanding Payments"
                value={formatCurrency(metrics.outstandingPayments)}
                meta="Quoted minus recorded payments"
                icon={Wallet}
                tone={metrics.outstandingPayments > 0 ? 'warning' : 'default'}
                onClick={canReports ? () => navigate('/reports') : undefined}
              />
            )}
          </div>

          {/* Revenue & Order Status Charts (Orders/Financial roles) */}
          {canOrders && (
            <div className="cf-grid-2">
              <Card>
                <CardHeader
                  title="Revenue vs Recorded Expenses"
                  description="Actual recorded customer payments compared against quoted value and recorded procurement/wastage expenses"
                />
                <CardBody>
                  {revenueChart.length === 0 ? (
                    <EmptyState
                      title="No revenue chart data"
                      description="No non-cancelled orders or recorded expenses match the current filter."
                    />
                  ) : (
                    <div style={{ width: '100%', height: 265 }}>
                      <ResponsiveContainer>
                        <AreaChart data={revenueChart}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e5e1d8" />
                          <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                          <YAxis
                            tickFormatter={(v) => `₹${Math.round(v / 1000)}k`}
                            tick={{ fontSize: 11 }}
                          />
                          <Tooltip formatter={(v) => formatCurrency(v)} />
                          <Legend />
                          <Area
                            type="monotone"
                            dataKey="quotedAmount"
                            name="Quoted Amount"
                            stroke="#0284c7"
                            fill="#bae6fd"
                            fillOpacity={0.35}
                          />
                          <Area
                            type="monotone"
                            dataKey="recordedRevenue"
                            name="Recorded Revenue"
                            stroke="#059669"
                            fill="#a7f3d0"
                            fillOpacity={0.6}
                          />
                          <Area
                            type="monotone"
                            dataKey="recordedExpenses"
                            name="Recorded Expenses"
                            stroke="#b91c1c"
                            fill="#fecaca"
                            fillOpacity={0.45}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </CardBody>
              </Card>

              <Card>
                <CardHeader
                  title="Order Status Breakdown"
                  description="Live counts across every workflow stage (Completed excludes Cancelled)"
                />
                <CardBody>
                  {orderStatusChart.every((s) => s.count === 0) ? (
                    <EmptyState
                      title="No orders in selected range"
                      description="Adjust date or status filters to inspect order distribution."
                    />
                  ) : (
                    <div style={{ width: '100%', height: 265 }}>
                      <ResponsiveContainer>
                        <BarChart data={orderStatusChart}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e5e1d8" />
                          <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                          <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                          <Tooltip />
                          <Bar dataKey="count" name="Orders" radius={[4, 4, 0, 0]}>
                            {orderStatusChart.map((entry) => (
                              <Cell
                                key={entry.status}
                                fill={STATUS_COLORS[normalizeStatusKey(entry.status)] || '#152921'}
                              />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </CardBody>
              </Card>
            </div>
          )}

          {/* Operational Alerts + Financial Snapshot / Low-Stock Alerts */}
          <div className="cf-grid-2">
            <Card>
              <CardHeader
                title="Operational Alerts"
                description="Real-time alerts from inventory, overdue tasks, calendar overlaps, and procurement"
              />
              <CardBody>
                {operationalAlerts.length === 0 ? (
                  <EmptyState
                    icon={CheckCircle2}
                    title="No active operational alerts"
                    description="Everything in your role scope looks clear."
                  />
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                    {operationalAlerts.map((alert) => (
                      <button
                        key={alert.id}
                        type="button"
                        onClick={() => alert.route && navigate(alert.route)}
                        style={{
                          textAlign: 'left',
                          padding: '10px 12px',
                          borderRadius: 'var(--radius-md)',
                          border: '1px solid var(--border-subtle)',
                          background: 'var(--bg-surface)',
                          cursor: alert.route ? 'pointer' : 'default',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 'var(--space-3)',
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 6 }}>
                            <AlertTriangle size={14} />
                            <span>{alert.title}</span>
                          </div>
                          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: 2 }}>
                            {alert.detail}
                          </div>
                        </div>
                        <Badge variant={alert.severity === 'danger' ? 'danger' : 'warning'}>
                          {formatLabel(alert.category)}
                        </Badge>
                      </button>
                    ))}
                  </div>
                )}
              </CardBody>
            </Card>

            {canInventory ? (
              <Card>
                <CardHeader
                  title="Low-Stock Alerts"
                  description="Ingredients where available stock (current - reserved) is at or below minimum threshold"
                  actions={
                    <Button variant="ghost" size="sm" onClick={() => navigate('/inventory')}>
                      Manage Inventory
                    </Button>
                  }
                />
                <CardBody>
                  {lowStockAlerts.length === 0 ? (
                    <EmptyState
                      icon={CheckCircle2}
                      title="All ingredient stocks healthy"
                      description="No active ingredients are below minimum stock."
                    />
                  ) : (
                    <Table
                      columns={[
                        {
                          key: 'name',
                          header: 'Ingredient',
                          render: (r) => (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                              <FoodImage
                                src={r.imageUrl}
                                alt={r.name}
                                kind="ingredient"
                                compact
                                style={{ width: 32, height: 32 }}
                              />
                              <span>{r.name}</span>
                            </div>
                          ),
                        },
                        {
                          key: 'availableStock',
                          header: 'Available',
                          render: (r) => (
                            <span style={{ fontWeight: 600, color: '#b91c1c' }}>
                              {r.availableStock} {r.unit}
                            </span>
                          ),
                        },
                        {
                          key: 'minimumStock',
                          header: 'Minimum',
                          render: (r) => `${r.minimumStock} ${r.unit}`,
                        },
                        {
                          key: 'reservedStock',
                          header: 'Reserved',
                          render: (r) => `${r.reservedStock} ${r.unit}`,
                        },
                      ]}
                      data={lowStockAlerts.slice(0, 6)}
                    />
                  )}
                </CardBody>
              </Card>
            ) : financials ? (
              <Card>
                <CardHeader
                  title="Financial Summary"
                  description="Clear separation of quoted vs recorded figures"
                />
                <CardBody>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-3)' }}>
                    <div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Quoted Amount</div>
                      <div style={{ fontSize: 'var(--text-lg)', fontWeight: 700 }}>{formatCurrency(financials.quotedAmount)}</div>
                    </div>
                    <div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Recorded Revenue</div>
                      <div style={{ fontSize: 'var(--text-lg)', fontWeight: 700, color: '#059669' }}>{formatCurrency(financials.recordedRevenue)}</div>
                    </div>
                    <div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Estimated Recipe Cost (Est.)</div>
                      <div style={{ fontSize: 'var(--text-lg)', fontWeight: 700 }}>
                        {financials.estimatedExpenses !== null ? formatCurrency(financials.estimatedExpenses) : 'N/A'}
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Actual Recorded Expenses</div>
                      <div style={{ fontSize: 'var(--text-lg)', fontWeight: 700 }}>{formatCurrency(financials.actualRecordedExpenses)}</div>
                    </div>
                  </div>
                </CardBody>
              </Card>
            ) : null}
          </div>

          {/* Upcoming Events & Today's Kitchen Tasks */}
          <div className="cf-grid-2">
            {(canOrders || role === 'kitchen_staff') && (
              <Card>
                <CardHeader
                  title="Upcoming Events"
                  description="Chronological schedule of upcoming catering events"
                  actions={
                    canCalendar && (
                      <Button variant="ghost" size="sm" onClick={() => navigate('/event-calendar')}>
                        Calendar
                      </Button>
                    )
                  }
                />
                <CardBody>
                  {upcomingEvents.length === 0 ? (
                    <EmptyState
                      title="No upcoming events"
                      description="No active future events match your selected filters."
                    />
                  ) : (
                    <Table
                      columns={[
                        { key: 'title', header: 'Event' },
                        { key: 'eventDate', header: 'Date', render: (e) => formatDate(e.eventDate) },
                        { key: 'guestCount', header: 'Guests', render: (e) => `${e.guestCount || 0} pax` },
                        {
                          key: 'status',
                          header: 'Status',
                          render: (e) => <Badge variant={getStatusBadgeVariant(e.status)}>{formatLabel(e.status)}</Badge>,
                        },
                      ]}
                      data={upcomingEvents}
                    />
                  )}
                </CardBody>
              </Card>
            )}

            {canTasks && (
              <Card>
                <CardHeader
                  title="Today's & Overdue Tasks"
                  description="Kitchen prep tasks due today or requiring immediate attention"
                  actions={
                    <Button variant="ghost" size="sm" onClick={() => navigate('/staff-tasks')}>
                      All Tasks
                    </Button>
                  }
                />
                <CardBody>
                  {todaysTasks.length === 0 ? (
                    <EmptyState
                      icon={CheckCircle2}
                      title="No tasks due today or overdue"
                      description="Kitchen preparation tasks are up to date."
                    />
                  ) : (
                    <Table
                      columns={[
                        {
                          key: 'title',
                          header: 'Task',
                          render: (t) => (
                            <div>
                              <div style={{ fontWeight: 600 }}>{t.title}</div>
                              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                                {t.assignedToName || 'Unassigned'}
                              </div>
                            </div>
                          ),
                        },
                        {
                          key: 'dueDate',
                          header: 'Due',
                          render: (t) => (
                            <span style={{ color: t.isOverdue ? '#b91c1c' : 'inherit', fontWeight: t.isOverdue ? 600 : 400 }}>
                              {formatDate(t.dueDate)} {t.isOverdue ? '(Overdue)' : ''}
                            </span>
                          ),
                        },
                        {
                          key: 'status',
                          header: 'Status',
                          render: (t) => <Badge variant={getStatusBadgeVariant(t.status)}>{t.status}</Badge>,
                        },
                      ]}
                      data={todaysTasks.slice(0, 6)}
                    />
                  )}
                </CardBody>
              </Card>
            )}
          </div>

          {/* Recent Orders */}
          {canOrders && (
            <Card>
              <CardHeader
                title="Recent Orders"
                description="Latest catering bookings showing quoted value, recorded payments, and balance due"
                actions={
                  <Button variant="ghost" size="sm" onClick={() => navigate('/orders')}>
                    View All Orders
                  </Button>
                }
              />
              <CardBody>
                {recentOrders.length === 0 ? (
                  <EmptyState
                    title="No matching orders"
                    description="No catering orders match the selected filters."
                  />
                ) : (
                  <Table
                    columns={[
                      { key: 'orderNumber', header: 'Order #' },
                      {
                        key: 'customerName',
                        header: 'Customer & Event',
                        render: (o) => (
                          <div>
                            <div style={{ fontWeight: 600 }}>{o.customerName}</div>
                            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                              {o.eventType} • {formatDate(o.eventDate)}
                            </div>
                          </div>
                        ),
                      },
                      { key: 'guestCount', header: 'Guests', render: (o) => `${o.guestCount} pax` },
                      {
                        key: 'quotation',
                        header: 'Quoted',
                        render: (o) => formatCurrency(o.quotation),
                      },
                      {
                        key: 'advancePayment',
                        header: 'Recorded Paid',
                        render: (o) => formatCurrency(o.advancePayment),
                      },
                      {
                        key: 'balanceDue',
                        header: 'Outstanding',
                        render: (o) =>
                          o.orderStatus === 'Cancelled' ? '₹0' : formatCurrency(o.balanceDue),
                      },
                      {
                        key: 'orderStatus',
                        header: 'Status',
                        render: (o) => (
                          <Badge variant={getStatusBadgeVariant(o.orderStatus)}>{o.orderStatus}</Badge>
                        ),
                      },
                    ]}
                    data={recentOrders}
                  />
                )}
              </CardBody>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
