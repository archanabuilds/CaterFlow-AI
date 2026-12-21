import { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Calendar,
  CalendarDays,
  CalendarRange,
  CheckSquare,
  Download,
  FilterX,
  IndianRupee,
  PackageCheck,
  Printer,
  RefreshCw,
  ShoppingCart,
  Trash2,
  UtensilsCrossed,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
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
  Input,
  Modal,
  Select,
  Skeleton,
  StatCard,
  Table,
  Tabs,
} from '../components/ui';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import { reportsApi } from '../services/api';
import { openPrintableHtml, triggerBlobDownload } from '../utils/exportHelpers';
import {
  formatCurrency,
  formatDate,
  formatLabel,
  getStatusBadgeVariant,
} from '../utils/formatters';

const REPORT_TABS = [
  { id: 'monthly', label: 'Monthly Summary', icon: Calendar },
  { id: 'weekly', label: 'Weekly Ops', icon: CalendarRange },
  { id: 'daily', label: 'Daily Ops', icon: CalendarDays },
  { id: 'event-costs', label: 'Event Costs', icon: UtensilsCrossed },
  { id: 'ingredient-usage', label: 'Ingredient Usage', icon: PackageCheck },
  { id: 'wastage', label: 'Wastage', icon: Trash2 },
  { id: 'procurement-spending', label: 'Procurement', icon: ShoppingCart },
  { id: 'task-completion', label: 'Tasks', icon: CheckSquare },
  { id: 'payments', label: 'Payments', icon: IndianRupee },
];

const INITIAL_FILTERS = {
  startDate: '',
  endDate: '',
  date: '',
  eventType: 'all',
  orderStatus: 'all',
  paymentStatus: 'all',
};

export default function ReportsPage() {
  const { isDemoMode } = useAuth();
  const { addToast } = useToast();

  const [activeTab, setActiveTab] = useState('monthly');
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [reportData, setReportData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState('');
  const [printPreview, setPrintPreview] = useState({ open: false, title: '', html: '', data: null });

  const loadReport = useCallback(async (tab, activeFilters) => {
    setLoading(true);
    setError('');
    try {
      let res;
      switch (tab) {
        case 'daily':
          res = await reportsApi.daily(activeFilters);
          break;
        case 'weekly':
          res = await reportsApi.weekly(activeFilters);
          break;
        case 'monthly':
          res = await reportsApi.monthly(activeFilters);
          break;
        case 'event-costs':
          res = await reportsApi.eventCosts(activeFilters);
          break;
        case 'ingredient-usage':
          res = await reportsApi.ingredientUsage(activeFilters);
          break;
        case 'wastage':
          res = await reportsApi.wastage(activeFilters);
          break;
        case 'procurement-spending':
          res = await reportsApi.procurementSpending(activeFilters);
          break;
        case 'task-completion':
          res = await reportsApi.taskCompletion(activeFilters);
          break;
        case 'payments':
          res = await reportsApi.payments(activeFilters);
          break;
        default:
          res = await reportsApi.monthly(activeFilters);
      }
      setReportData(res?.data || null);
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'Unable to load report.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReport(activeTab, filters);
  }, [activeTab, filters, loadReport]);

  const handleFilterChange = (key, value) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
  };

  const resetFilters = () => setFilters(INITIAL_FILTERS);

  const handleExportOrdersCsv = async () => {
    setExporting('orders');
    try {
      const response = await reportsApi.exportOrdersCsv(filters);
      triggerBlobDownload(response.data, 'caterflow-orders-export.csv');
      addToast({ title: 'Orders CSV downloaded', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'CSV export failed',
        message: err?.response?.data?.message || err.message,
        variant: 'error',
      });
    } finally {
      setExporting('');
    }
  };

  const handleExportInventoryCsv = async () => {
    setExporting('inventory');
    try {
      const response = await reportsApi.exportInventoryCsv();
      triggerBlobDownload(response.data, 'caterflow-inventory-export.csv');
      addToast({ title: 'Inventory CSV downloaded', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'CSV export failed',
        message: err?.response?.data?.message || err.message,
        variant: 'error',
      });
    } finally {
      setExporting('');
    }
  };

  const handleOpenPrintableEvents = async () => {
    setExporting('print-events');
    try {
      const res = await reportsApi.printableEvents(filters);
      const payload = res?.data;
      setPrintPreview({
        open: true,
        title: 'Printable Event Cost & Operations Report',
        html: payload?.html || '',
        data: payload,
      });
    } catch (err) {
      addToast({
        title: 'Unable to prepare printable report',
        message: err?.response?.data?.message || err.message,
        variant: 'error',
      });
    } finally {
      setExporting('');
    }
  };

  const financials = reportData?.financials || null;
  const hasFilters = Boolean(
    filters.startDate ||
      filters.endDate ||
      filters.date ||
      filters.eventType !== 'all' ||
      filters.orderStatus !== 'all' ||
      filters.paymentStatus !== 'all'
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}>
      <PageHeader
        title="Business Reports & Exports"
        subtitle="Real-time operational reports separating quoted value, recorded revenue, estimated recipe costs, and actual recorded expenses."
        breadcrumbs={[{ label: 'CaterFlow AI', to: '/dashboard' }, { label: 'Reports' }]}
        actions={
          <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
            <Button
              variant="outline"
              size="sm"
              leftIcon={<RefreshCw size={14} />}
              onClick={() => loadReport(activeTab, filters)}
              disabled={loading}
            >
              Refresh
            </Button>
            <Button
              variant="outline"
              size="sm"
              leftIcon={<Download size={14} />}
              onClick={handleExportOrdersCsv}
              loading={exporting === 'orders'}
            >
              Orders CSV
            </Button>
            <Button
              variant="outline"
              size="sm"
              leftIcon={<Download size={14} />}
              onClick={handleExportInventoryCsv}
              loading={exporting === 'inventory'}
            >
              Inventory CSV
            </Button>
            <Button
              size="sm"
              leftIcon={<Printer size={14} />}
              onClick={handleOpenPrintableEvents}
              loading={exporting === 'print-events'}
            >
              Print Event Report
            </Button>
          </div>
        }
      />

      {(isDemoMode || reportData?.isDemo) && (
        <div
          role="status"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 14px',
            borderRadius: 'var(--radius-md)',
            background: '#fffbeb',
            border: '1px solid #fde68a',
            fontSize: 'var(--text-sm)',
            color: '#92400e',
          }}
        >
          <span>
            <strong>DEMO MODE REPORTS:</strong> Calculated directly from the active demo dataset. CSV exports and print views are labeled accordingly.
          </span>
          <Badge variant="warning">DEMO</Badge>
        </div>
      )}

      {/* Backend-Enforced Filters */}
      <Card>
        <CardBody>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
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
            {activeTab === 'daily' && (
              <div>
                <label style={{ display: 'block', fontSize: 'var(--text-xs)', fontWeight: 600, marginBottom: 4 }}>
                  Specific Day
                </label>
                <Input
                  type="date"
                  value={filters.date}
                  onChange={(e) => handleFilterChange('date', e.target.value)}
                />
              </div>
            )}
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
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button
                variant="outline"
                size="sm"
                leftIcon={<FilterX size={14} />}
                onClick={resetFilters}
                disabled={!hasFilters}
              >
                Clear Filters
              </Button>
            </div>
          </div>
        </CardBody>
      </Card>

      {/* Report Tabs */}
      <Tabs tabs={REPORT_TABS} activeTab={activeTab} onChange={setActiveTab} />

      {/* Strict Financial Separation Strip when applicable */}
      {financials && !error && (
        <div className="cf-kpi-grid">
          <StatCard
            label="Quoted Amount"
            value={formatCurrency(financials.quotedAmount)}
            meta="Non-cancelled order quotations"
            icon={BarChart3}
          />
          <StatCard
            label="Recorded Revenue"
            value={formatCurrency(financials.recordedRevenue)}
            meta={`Outstanding: ${formatCurrency(financials.outstandingPayments)}`}
            icon={IndianRupee}
          />
          <StatCard
            label="Expenses (Est. vs Actual)"
            value={
              financials.estimatedExpenses !== null
                ? `${formatCurrency(financials.estimatedExpenses)} (Est.)`
                : 'No recipe est.'
            }
            meta={`Actual recorded: ${formatCurrency(financials.actualRecordedExpenses)} (Procurement + Wastage)`}
            tone="warning"
          />
          <StatCard
            label="Profit (Est. vs Actual)"
            value={
              financials.actualProfitAvailable
                ? formatCurrency(financials.actualProfit)
                : 'Insufficient recorded data'
            }
            meta={
              financials.estimatedProfit !== null
                ? `Estimated margin: ${formatCurrency(financials.estimatedProfit)} (Estimate)`
                : financials.actualProfitNote
            }
            tone={financials.actualProfitAvailable ? 'default' : 'warning'}
          />
        </div>
      )}

      {/* Report Body */}
      {error ? (
        <Card>
          <CardBody>
            <ErrorState
              title="Report could not be loaded"
              message={error}
              onRetry={() => loadReport(activeTab, filters)}
            />
          </CardBody>
        </Card>
      ) : loading ? (
        <Card>
          <CardBody>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
              <Skeleton width="40%" height="20px" />
              <Skeleton width="100%" height="220px" />
            </div>
          </CardBody>
        </Card>
      ) : (
        <ReportSection tab={activeTab} data={reportData} />
      )}

      {/* Printable Event Report Modal */}
      <Modal
        isOpen={printPreview.open}
        onClose={() => setPrintPreview({ open: false, title: '', html: '', data: null })}
        title={printPreview.title}
        size="lg"
        footer={
          <div style={{ display: 'flex', gap: 'var(--space-2)', justifyContent: 'flex-end' }}>
            <Button
              variant="outline"
              onClick={() => setPrintPreview({ open: false, title: '', html: '', data: null })}
            >
              Close
            </Button>
            <Button
              leftIcon={<Printer size={14} />}
              onClick={() => {
                const opened = openPrintableHtml(printPreview.html, printPreview.title);
                if (!opened) {
                  addToast({
                    title: 'Popup blocked',
                    message: 'Allow popups to open the browser print window.',
                    variant: 'error',
                  });
                }
              }}
            >
              Open Print View
            </Button>
          </div>
        }
      >
        <div style={{ maxHeight: '60vh', overflow: 'auto', border: '1px solid var(--border-subtle)', borderRadius: 'var(--radius-md)', padding: 'var(--space-3)', background: '#fff' }}>
          <div dangerouslySetInnerHTML={{ __html: printPreview.html }} />
        </div>
      </Modal>
    </div>
  );
}

function ReportSection({ tab, data }) {
  if (!data) {
    return (
      <Card>
        <CardBody>
          <EmptyState title="No report data available" />
        </CardBody>
      </Card>
    );
  }

  if (tab === 'monthly') {
    const months = data.months || [];
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
        <Card>
          <CardHeader
            title="Monthly Business Summary"
            description="Quoted amount, recorded payments, outstanding balance, and recorded expenses grouped by month"
          />
          <CardBody>
            {months.length === 0 ? (
              <EmptyState title="No monthly data matches filters" />
            ) : (
              <div style={{ width: '100%', height: 280 }}>
                <ResponsiveContainer>
                  <BarChart data={months}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e1d8" />
                    <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                    <YAxis tickFormatter={(v) => `₹${Math.round(v / 1000)}k`} tick={{ fontSize: 12 }} />
                    <Tooltip formatter={(v) => formatCurrency(v)} />
                    <Legend />
                    <Bar dataKey="quotedAmount" name="Quoted" fill="#0284c7" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="recordedRevenue" name="Recorded Revenue" fill="#059669" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="recordedExpenses" name="Recorded Expenses" fill="#b91c1c" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <Table
              columns={[
                { key: 'month', header: 'Month' },
                { key: 'ordersCount', header: 'Orders' },
                { key: 'completedOrders', header: 'Completed' },
                { key: 'cancelledOrders', header: 'Cancelled' },
                { key: 'quotedAmount', header: 'Quoted', render: (r) => formatCurrency(r.quotedAmount) },
                { key: 'recordedRevenue', header: 'Recorded Revenue', render: (r) => formatCurrency(r.recordedRevenue) },
                { key: 'outstandingPayments', header: 'Outstanding', render: (r) => formatCurrency(r.outstandingPayments) },
                { key: 'recordedExpenses', header: 'Recorded Expenses', render: (r) => formatCurrency(r.recordedExpenses) },
              ]}
              data={months}
            />
          </CardBody>
        </Card>
      </div>
    );
  }

  if (tab === 'weekly') {
    const days = data.days || [];
    return (
      <Card>
        <CardHeader
          title="Weekly Operations Timeline"
          description="Daily breakdown of orders, events, recorded revenue, recorded expenses, and completed tasks"
        />
        <CardBody>
          {days.length === 0 ? (
            <EmptyState title="No operations data in range" />
          ) : (
            <Table
              columns={[
                { key: 'date', header: 'Date', render: (r) => formatDate(r.date) },
                { key: 'ordersCount', header: 'Orders' },
                { key: 'eventsCount', header: 'Events' },
                { key: 'tasksCompleted', header: 'Tasks Done' },
                { key: 'quotedAmount', header: 'Quoted', render: (r) => formatCurrency(r.quotedAmount) },
                { key: 'recordedRevenue', header: 'Recorded Revenue', render: (r) => formatCurrency(r.recordedRevenue) },
                { key: 'recordedExpenses', header: 'Recorded Expenses', render: (r) => formatCurrency(r.recordedExpenses) },
              ]}
              data={days}
            />
          )}
        </CardBody>
      </Card>
    );
  }

  if (tab === 'daily') {
    const counts = data.counts || {};
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
        <div className="cf-kpi-grid">
          <StatCard label={`Date: ${formatDate(data.date)}`} value={`${counts.orders || 0} orders`} />
          <StatCard label="Events Scheduled" value={counts.events || 0} />
          <StatCard
            label="Tasks Due / Done"
            value={`${counts.tasksCompleted || 0} / ${counts.tasksDue || 0}`}
          />
          <StatCard label="Stock Movements" value={counts.stockMovements || 0} />
        </div>
        <Card>
          <CardHeader title="Daily Orders" description={`Orders scheduled for ${formatDate(data.date)}`} />
          <CardBody>
            {(data.orders || []).length === 0 ? (
              <EmptyState title="No orders on this date" description="Pick another date using the Specific Day filter." />
            ) : (
              <Table
                columns={[
                  { key: 'orderNumber', header: 'Order #' },
                  { key: 'customerName', header: 'Customer' },
                  { key: 'eventType', header: 'Event Type' },
                  { key: 'guestCount', header: 'Guests', render: (r) => `${r.guestCount} pax` },
                  {
                    key: 'orderStatus',
                    header: 'Status',
                    render: (r) => <Badge variant={getStatusBadgeVariant(r.orderStatus)}>{r.orderStatus}</Badge>,
                  },
                ]}
                data={data.orders}
              />
            )}
          </CardBody>
        </Card>
      </div>
    );
  }

  if (tab === 'event-costs') {
    const rows = data.rows || [];
    return (
      <Card>
        <CardHeader
          title="Event-Wise Revenue, Estimated Recipe Cost & Actual Expenses"
          description="Estimated costs come exclusively from approved recipes (clearly tagged as Estimate). Actual profit is shown only when both actual recorded revenue and actual recorded expenses exist."
        />
        <CardBody>
          {rows.length === 0 ? (
            <EmptyState title="No events match current filters" />
          ) : (
            <Table
              columns={[
                { key: 'orderNumber', header: 'Order #' },
                {
                  key: 'customerName',
                  header: 'Event & Customer',
                  render: (r) => (
                    <div>
                      <div style={{ fontWeight: 600 }}>{r.customerName}</div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                        {r.eventType} • {formatDate(r.eventDate)} ({r.guestCount} pax)
                      </div>
                    </div>
                  ),
                },
                { key: 'quotedAmount', header: 'Quoted', render: (r) => formatCurrency(r.quotedAmount) },
                { key: 'recordedRevenue', header: 'Recorded Paid', render: (r) => formatCurrency(r.recordedRevenue) },
                {
                  key: 'estimatedExpenses',
                  header: 'Est. Recipe Cost',
                  render: (r) =>
                    r.estimatedExpenses !== null ? (
                      <span>{formatCurrency(r.estimatedExpenses)} <Badge variant="warning">Est.</Badge></span>
                    ) : (
                      <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                        {r.estimatedExpensesBasis}
                      </span>
                    ),
                },
                {
                  key: 'actualRecordedExpenses',
                  header: 'Actual Stock/Waste Exp.',
                  render: (r) => formatCurrency(r.actualRecordedExpenses),
                },
                {
                  key: 'actualProfit',
                  header: 'Profit',
                  render: (r) =>
                    r.actualProfitAvailable ? (
                      <Badge variant="success">{formatCurrency(r.actualProfit)} (Actual)</Badge>
                    ) : r.estimatedProfit !== null ? (
                      <Badge variant="warning">{formatCurrency(r.estimatedProfit)} (Est.)</Badge>
                    ) : (
                      <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Insufficient data</span>
                    ),
                },
              ]}
              data={rows}
            />
          )}
        </CardBody>
      </Card>
    );
  }

  if (tab === 'ingredient-usage') {
    const rows = data.rows || [];
    return (
      <Card>
        <CardHeader
          title="Ingredient Usage & Stock Position"
          description="Consumed (deductions), received (additions/PO receipts), wastage, and live available stock"
        />
        <CardBody>
          {rows.length === 0 ? (
            <EmptyState title="No ingredient usage records" />
          ) : (
            <Table
              columns={[
                { key: 'name', header: 'Ingredient' },
                { key: 'category', header: 'Category' },
                {
                  key: 'consumedQuantity',
                  header: 'Consumed',
                  render: (r) => `${r.consumedQuantity} ${r.unit}`,
                },
                {
                  key: 'receivedQuantity',
                  header: 'Received',
                  render: (r) => `${r.receivedQuantity} ${r.unit}`,
                },
                {
                  key: 'wastageQuantity',
                  header: 'Wastage',
                  render: (r) => `${r.wastageQuantity} ${r.unit}`,
                },
                {
                  key: 'availableStock',
                  header: 'Available',
                  render: (r) => `${r.availableStock} ${r.unit}`,
                },
                {
                  key: 'estimatedUsageCost',
                  header: 'Usage Cost',
                  render: (r) => formatCurrency(r.estimatedUsageCost),
                },
              ]}
              data={rows}
            />
          )}
        </CardBody>
      </Card>
    );
  }

  if (tab === 'wastage') {
    const entries = data.entries || [];
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
        <div className="cf-grid-2">
          <StatCard label="Wastage Incidents" value={data.totalIncidents || 0} tone="warning" />
          <StatCard
            label="Recorded Wastage Value"
            value={formatCurrency(data.totalWastageValue || 0)}
            tone="danger"
          />
        </div>
        <Card>
          <CardHeader title="Recorded Wastage Transactions" />
          <CardBody>
            {entries.length === 0 ? (
              <EmptyState title="No wastage recorded in range" />
            ) : (
              <Table
                columns={[
                  { key: 'ingredientName', header: 'Ingredient' },
                  { key: 'quantity', header: 'Qty', render: (r) => `${r.quantity} ${r.unit}` },
                  { key: 'costImpact', header: 'Cost Impact', render: (r) => formatCurrency(r.costImpact) },
                  { key: 'reason', header: 'Reason' },
                  { key: 'performedByName', header: 'Recorded By' },
                  { key: 'createdAt', header: 'Date', render: (r) => formatDate(r.createdAt) },
                ]}
                data={entries}
              />
            )}
          </CardBody>
        </Card>
      </div>
    );
  }

  if (tab === 'procurement-spending') {
    const bySupplier = data.bySupplier || [];
    const requests = data.requests || [];
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
        <div className="cf-kpi-grid">
          <StatCard label="Purchase Requests" value={data.totalRequests || 0} />
          <StatCard
            label="Estimated Pipeline (Active POs)"
            value={formatCurrency(data.totalEstimatedPipeline || 0)}
          />
          <StatCard
            label="Actual Recorded Received Spend"
            value={formatCurrency(data.totalActualReceivedSpend || 0)}
          />
        </div>
        <Card>
          <CardHeader title="Spending by Supplier" />
          <CardBody>
            {bySupplier.length === 0 ? (
              <EmptyState title="No supplier procurement activity in range" />
            ) : (
              <Table
                columns={[
                  { key: 'supplierName', header: 'Supplier' },
                  { key: 'requestsCount', header: 'Requests' },
                  {
                    key: 'estimatedSpend',
                    header: 'Estimated Spend',
                    render: (r) => formatCurrency(r.estimatedSpend),
                  },
                  {
                    key: 'actualRecordedSpend',
                    header: 'Recorded Received Spend',
                    render: (r) => formatCurrency(r.actualRecordedSpend),
                  },
                ]}
                data={bySupplier}
              />
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Purchase Requests" />
          <CardBody>
            {requests.length === 0 ? (
              <EmptyState title="No purchase requests in range" />
            ) : (
              <Table
                columns={[
                  { key: 'requestNumber', header: 'PR #' },
                  { key: 'supplierName', header: 'Supplier' },
                  { key: 'neededByDate', header: 'Needed By', render: (r) => formatDate(r.neededByDate) },
                  {
                    key: 'approvalStatus',
                    header: 'Status',
                    render: (r) => <Badge variant={getStatusBadgeVariant(r.approvalStatus)}>{r.approvalStatus}</Badge>,
                  },
                  { key: 'estimatedCost', header: 'Est. Cost', render: (r) => formatCurrency(r.estimatedCost) },
                  {
                    key: 'actualRecordedSpend',
                    header: 'Recorded Spend',
                    render: (r) => formatCurrency(r.actualRecordedSpend),
                  },
                ]}
                data={requests}
              />
            )}
          </CardBody>
        </Card>
      </div>
    );
  }

  if (tab === 'task-completion') {
    const summary = data.summary || {};
    const byAssignee = data.byAssignee || [];
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
        <div className="cf-kpi-grid">
          <StatCard label="Completion Rate" value={`${summary.completionRate || 0}%`} />
          <StatCard label="Completed Tasks" value={summary.completed || 0} />
          <StatCard label="In Progress / Pending" value={(summary.inProgress || 0) + (summary.pending || 0)} />
          <StatCard label="Overdue Tasks" value={summary.overdue || 0} tone={summary.overdue > 0 ? 'danger' : 'default'} />
        </div>
        <Card>
          <CardHeader title="Staff Task Completion Breakdown" />
          <CardBody>
            {byAssignee.length === 0 ? (
              <EmptyState title="No tasks in selected date range" />
            ) : (
              <Table
                columns={[
                  { key: 'assignee', header: 'Staff Member' },
                  { key: 'total', header: 'Total Tasks' },
                  { key: 'completed', header: 'Completed' },
                  { key: 'pending', header: 'Remaining' },
                  {
                    key: 'overdue',
                    header: 'Overdue',
                    render: (r) =>
                      r.overdue > 0 ? <Badge variant="danger">{r.overdue}</Badge> : '0',
                  },
                ]}
                data={byAssignee}
              />
            )}
          </CardBody>
        </Card>
      </div>
    );
  }

  if (tab === 'payments') {
    const byPaymentStatus = data.byPaymentStatus || [];
    const orders = data.orders || [];
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
        <div className="cf-kpi-grid">
          {byPaymentStatus.map((group) => (
            <StatCard
              key={group.paymentStatus}
              label={`Status: ${formatLabel(group.paymentStatus)} (${group.count})`}
              value={formatCurrency(group.recordedRevenue)}
              meta={`Quoted: ${formatCurrency(group.quotedAmount)} • Outstanding: ${formatCurrency(group.outstandingPayments)}`}
              tone={group.paymentStatus === 'unpaid' && group.outstandingPayments > 0 ? 'warning' : 'default'}
            />
          ))}
        </div>
        <Card>
          <CardHeader title="Order Payment Ledger" description="Cancelled orders carry ₹0 billing and ₹0 outstanding" />
          <CardBody>
            {orders.length === 0 ? (
              <EmptyState title="No orders match filters" />
            ) : (
              <Table
                columns={[
                  { key: 'orderNumber', header: 'Order #' },
                  { key: 'customerName', header: 'Customer' },
                  { key: 'eventDate', header: 'Event Date', render: (r) => formatDate(r.eventDate) },
                  {
                    key: 'orderStatus',
                    header: 'Order Status',
                    render: (r) => <Badge variant={getStatusBadgeVariant(r.orderStatus)}>{r.orderStatus}</Badge>,
                  },
                  {
                    key: 'paymentStatus',
                    header: 'Payment',
                    render: (r) => <Badge variant={getStatusBadgeVariant(r.paymentStatus)}>{formatLabel(r.paymentStatus)}</Badge>,
                  },
                  { key: 'quotedAmount', header: 'Quoted', render: (r) => formatCurrency(r.quotedAmount) },
                  { key: 'recordedRevenue', header: 'Recorded Paid', render: (r) => formatCurrency(r.recordedRevenue) },
                  { key: 'outstandingPayment', header: 'Outstanding', render: (r) => formatCurrency(r.outstandingPayment) },
                ]}
                data={orders}
              />
            )}
          </CardBody>
        </Card>
      </div>
    );
  }

  return null;
}
