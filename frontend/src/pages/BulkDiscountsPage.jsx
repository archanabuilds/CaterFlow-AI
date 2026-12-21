import { useCallback, useEffect, useState } from 'react';
import { Calculator, Pencil, Percent, Plus, Power, Trash2 } from 'lucide-react';
import { PageHeader } from '../components/layout';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FormField,
  Input,
  Modal,
  Select,
  Table,
} from '../components/ui';
import { useToast } from '../hooks/useToast';
import { discountsApi, packagesApi } from '../services/api';
import { formatCurrency } from '../utils/formatters';

const EMPTY_RULE_FORM = {
  name: '',
  minGuests: '100',
  maxGuests: '',
  discountType: 'percentage',
  discountValue: '5',
  eligiblePackageTypesText: '',
  eligibleEventTypesText: '',
  startDate: '',
  endDate: '',
  isActive: true,
  priority: '10',
};

export default function BulkDiscountsPage() {
  const { addToast } = useToast();

  const [rules, setRules] = useState([]);
  const [packages, setPackages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState(null);
  const [form, setForm] = useState(EMPTY_RULE_FORM);
  const [formErrors, setFormErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);

  // Admin Rule Simulator
  const [simGuests, setSimGuests] = useState('500');
  const [simSubtotal, setSimSubtotal] = useState('150000');
  const [simPackageId, setSimPackageId] = useState('');
  const [simEventType, setSimEventType] = useState('');
  const [simResult, setSimResult] = useState(null);
  const [simLoading, setSimLoading] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [rulesRes, pkgsRes] = await Promise.all([
        discountsApi.list({ includeInactive: 'true' }),
        packagesApi.list({ includeInactive: 'true' }).catch(() => ({ data: [] })),
      ]);
      setRules(rulesRes.data || []);
      setPackages(pkgsRes.data || []);
    } catch (err) {
      setLoadError(err.message || 'Unable to load bulk discount rules.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openAdd = () => {
    setEditingRule(null);
    setForm(EMPTY_RULE_FORM);
    setFormErrors({});
    setModalOpen(true);
  };

  const openEdit = (rule) => {
    setEditingRule(rule);
    setForm({
      name: rule.name || '',
      minGuests: String(rule.minGuests ?? 1),
      maxGuests: rule.maxGuests != null ? String(rule.maxGuests) : '',
      discountType: rule.discountType || 'percentage',
      discountValue: String(rule.discountValue ?? ''),
      eligiblePackageTypesText: (rule.eligiblePackageTypes || []).join(', '),
      eligibleEventTypesText: (rule.eligibleEventTypes || []).join(', '),
      startDate: rule.startDate || '',
      endDate: rule.endDate || '',
      isActive: rule.isActive !== false,
      priority: String(rule.priority ?? 0),
    });
    setFormErrors({});
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    const errs = {};
    if (!form.name.trim()) errs.name = 'Rule name is required.';
    const minG = Number(form.minGuests);
    const maxG = form.maxGuests ? Number(form.maxGuests) : null;
    if (!Number.isInteger(minG) || minG < 1) errs.minGuests = 'Minimum guests must be >= 1.';
    if (maxG !== null && (!Number.isInteger(maxG) || maxG < minG)) {
      errs.maxGuests = 'Maximum guests must be >= minimum guests.';
    }
    const val = Number(form.discountValue);
    if (!Number.isFinite(val) || val <= 0) errs.discountValue = 'Discount value must be > 0.';
    if (form.discountType === 'percentage' && val > 100) {
      errs.discountValue = 'Percentage cannot exceed 100%.';
    }
    if (form.startDate && form.endDate && form.startDate > form.endDate) {
      errs.endDate = 'End date must be on or after start date.';
    }
    setFormErrors(errs);
    if (Object.keys(errs).length) return;

    const payload = {
      name: form.name.trim(),
      minGuests: minG,
      maxGuests: maxG,
      discountType: form.discountType,
      discountValue: val,
      eligiblePackageTypes: form.eligiblePackageTypesText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      eligibleEventTypes: form.eligibleEventTypesText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      startDate: form.startDate ? form.startDate.trim() : null,
      endDate: form.endDate ? form.endDate.trim() : null,
      isActive: Boolean(form.isActive),
      priority: Number(form.priority || 0),
    };

    setSaving(true);
    try {
      if (editingRule) {
        await discountsApi.update(editingRule.id, payload);
        addToast({ title: 'Discount rule updated', message: payload.name, variant: 'success' });
      } else {
        await discountsApi.create(payload);
        addToast({ title: 'Discount rule created', message: payload.name, variant: 'success' });
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      addToast({ title: 'Failed to save discount rule', message: err.message, variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (rule) => {
    try {
      await discountsApi.updateStatus(rule.id, !rule.isActive);
      addToast({
        title: rule.isActive ? 'Rule deactivated' : 'Rule activated',
        message: rule.name,
        variant: 'info',
      });
      await loadData();
    } catch (err) {
      addToast({ title: 'Status update failed', message: err.message, variant: 'error' });
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await discountsApi.remove(deleteTarget.id);
      addToast({ title: 'Rule deleted', message: deleteTarget.name, variant: 'info' });
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      addToast({ title: 'Failed to delete rule', message: err.message, variant: 'error' });
    }
  };

  const handleRunPreview = async (e) => {
    e.preventDefault();
    setSimLoading(true);
    try {
      const res = await discountsApi.preview({
        guestCount: Number(simGuests || 1),
        subtotal: Number(simSubtotal || 0),
        packageId: simPackageId || null,
        eventType: simEventType.trim(),
      });
      setSimResult(res.data || null);
    } catch (err) {
      addToast({ title: 'Preview failed', message: err.message, variant: 'error' });
    } finally {
      setSimLoading(false);
    }
  };

  if (loadError) {
    return (
      <div className="cf-stack">
        <PageHeader
          title="Bulk Discount Rules"
          subtitle="Configure guest-count thresholds, eligibility, and priority for bulk event discounts."
          breadcrumbs={[{ label: 'CaterFlow AI', to: '/dashboard' }, { label: 'Bulk Discount Rules' }]}
        />
        <Card>
          <CardBody>
            <ErrorState title="Could not load Bulk Discount Rules" message={loadError} onRetry={loadData} />
          </CardBody>
        </Card>
      </div>
    );
  }

  return (
    <div className="cf-stack">
      <PageHeader
        title="Bulk Discount Rules"
        subtitle="Configure volume-based catering discounts by guest headcount, package tier, event type, and date window."
        breadcrumbs={[{ label: 'CaterFlow AI', to: '/dashboard' }, { label: 'Bulk Discount Rules' }]}
        actions={
          <Button variant="primary" leftIcon={<Plus size={16} />} onClick={openAdd}>
            Add Discount Rule
          </Button>
        }
      />

      {/* Rule Evaluation Simulator */}
      <Card>
        <CardHeader
          title="Rule Resolution Simulator"
          description="Test how priority, eligibility, and integer-paise calculation resolve a single winning discount without stacking."
        />
        <CardBody>
          <form onSubmit={handleRunPreview} className="cf-form-grid">
            <FormField id="sim-guests" label="Guest Count">
              <Input
                id="sim-guests"
                type="number"
                min="1"
                value={simGuests}
                onChange={(e) => setSimGuests(e.target.value)}
              />
            </FormField>
            <FormField id="sim-subtotal" label="Eligible Subtotal (₹)">
              <Input
                id="sim-subtotal"
                type="number"
                min="0"
                value={simSubtotal}
                onChange={(e) => setSimSubtotal(e.target.value)}
              />
            </FormField>
            <FormField id="sim-pkg" label="Package Tier (Optional)">
              <Select
                id="sim-pkg"
                value={simPackageId}
                onChange={(e) => setSimPackageId(e.target.value)}
              >
                <option value="">Any Package</option>
                {packages.map((pkg) => (
                  <option key={pkg.id} value={pkg.id}>
                    {pkg.name} ({pkg.foodCategory})
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField id="sim-event" label="Event Type (Optional)">
              <Input
                id="sim-event"
                value={simEventType}
                onChange={(e) => setSimEventType(e.target.value)}
                placeholder="Wedding, Corporate"
              />
            </FormField>
            <div style={{ display: 'flex', alignItems: 'flex-end' }}>
              <Button
                type="submit"
                variant="outline"
                loading={simLoading}
                leftIcon={<Calculator size={15} />}
              >
                Test Applicable Rule
              </Button>
            </div>
          </form>

          {simResult && (
            <div
              style={{
                marginTop: 'var(--space-4)',
                padding: 'var(--space-3)',
                borderRadius: 'var(--radius-md)',
                background: simResult.applied ? 'var(--color-primary-soft)' : 'var(--color-bg-subtle)',
                border: '1px solid var(--color-border)',
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                gap: 12,
                fontSize: 'var(--text-sm)',
              }}
            >
              <div>
                <strong>{simResult.discountLabel}</strong>
                {simResult.rule && (
                  <span style={{ marginLeft: 8, color: 'var(--color-text-muted)' }}>
                    (Priority {simResult.rule.priority})
                  </span>
                )}
              </div>
              <div className="cf-row-wrap" style={{ gap: 16 }}>
                <span>Subtotal: {formatCurrency(simResult.eligibleSubtotal)}</span>
                <span style={{ color: 'var(--color-success)', fontWeight: 600 }}>
                  Discount: -{formatCurrency(simResult.discountAmount)}
                </span>
                <strong>Final: {formatCurrency(simResult.finalEstimatedAmount)}</strong>
              </div>
            </div>
          )}
        </CardBody>
      </Card>

      {/* Rules Table */}
      <Table
        loading={loading}
        keyField="id"
        columns={[
          {
            key: 'name',
            header: 'Rule Name',
            render: (row) => (
              <div>
                <div style={{ fontWeight: 600 }}>{row.name}</div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                  Priority {row.priority}
                  {row.startDate || row.endDate
                    ? ` • Window: ${row.startDate || 'Any'} → ${row.endDate || 'Ongoing'}`
                    : ' • Always valid'}
                </div>
              </div>
            ),
          },
          {
            key: 'guests',
            header: 'Guest Range',
            render: (row) => (
              <Badge variant="neutral">
                {row.maxGuests != null ? `${row.minGuests} – ${row.maxGuests}` : `${row.minGuests}+`} guests
              </Badge>
            ),
          },
          {
            key: 'discount',
            header: 'Discount',
            render: (row) => (
              <Badge variant="info">
                {row.discountType === 'percentage'
                  ? `${row.discountValue}%`
                  : `${formatCurrency(row.discountValue)} Fixed`}
              </Badge>
            ),
          },
          {
            key: 'eligibility',
            header: 'Eligibility Scope',
            render: (row) => (
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-secondary)' }}>
                <div>
                  Packages:{' '}
                  {row.eligiblePackageTypes?.length
                    ? row.eligiblePackageTypes.join(', ')
                    : 'All packages'}
                </div>
                <div>
                  Events:{' '}
                  {row.eligibleEventTypes?.length
                    ? row.eligibleEventTypes.join(', ')
                    : 'All events'}
                </div>
              </div>
            ),
          },
          {
            key: 'status',
            header: 'Status',
            render: (row) => (
              <Badge variant={row.isActive ? 'success' : 'neutral'} dot>
                {row.isActive ? 'Active' : 'Inactive'}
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
                  aria-label={row.isActive ? `Deactivate ${row.name}` : `Activate ${row.name}`}
                  onClick={() => handleToggleStatus(row)}
                >
                  <Power size={15} />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  iconOnly
                  aria-label={`Edit ${row.name}`}
                  onClick={() => openEdit(row)}
                >
                  <Pencil size={15} />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  iconOnly
                  aria-label={`Delete ${row.name}`}
                  onClick={() => setDeleteTarget(row)}
                >
                  <Trash2 size={15} />
                </Button>
              </div>
            ),
          },
        ]}
        data={rules}
        emptyTitle="No bulk discount rules configured"
        emptyDescription="Create guest-volume tiers (for example 100+, 250+, 500+, or 1000+ guests) to automate bulk order discounts."
      />

      {/* Create / Edit Rule Modal */}
      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingRule ? `Edit Rule — ${editingRule.name}` : 'Create Bulk Discount Rule'}
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={saving} onClick={handleSave}>
              {editingRule ? 'Save Rule' : 'Create Rule'}
            </Button>
          </>
        }
      >
        <form onSubmit={handleSave} className="cf-stack" style={{ gap: 'var(--space-4)' }}>
          <div className="cf-form-grid">
            <FormField id="rule-name" label="Discount Rule Name" required error={formErrors.name}>
              <Input
                id="rule-name"
                value={form.name}
                error={Boolean(formErrors.name)}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g., Grand Banquet 500+ Tier"
              />
            </FormField>
            <FormField id="rule-priority" label="Priority (Higher wins overlaps)">
              <Input
                id="rule-priority"
                type="number"
                min="0"
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value })}
              />
            </FormField>
            <FormField id="rule-min" label="Minimum Guest Count" required error={formErrors.minGuests}>
              <Input
                id="rule-min"
                type="number"
                min="1"
                value={form.minGuests}
                error={Boolean(formErrors.minGuests)}
                onChange={(e) => setForm({ ...form, minGuests: e.target.value })}
              />
            </FormField>
            <FormField
              id="rule-max"
              label="Maximum Guest Count (Optional)"
              hint="Leave blank for unlimited (e.g., 1000+)"
              error={formErrors.maxGuests}
            >
              <Input
                id="rule-max"
                type="number"
                min="1"
                value={form.maxGuests}
                error={Boolean(formErrors.maxGuests)}
                onChange={(e) => setForm({ ...form, maxGuests: e.target.value })}
                placeholder="No upper limit"
              />
            </FormField>
            <FormField id="rule-type" label="Discount Type">
              <Select
                id="rule-type"
                value={form.discountType}
                onChange={(e) => setForm({ ...form, discountType: e.target.value })}
              >
                <option value="percentage">Percentage (%)</option>
                <option value="fixed_amount">Fixed Amount (₹)</option>
              </Select>
            </FormField>
            <FormField
              id="rule-value"
              label={form.discountType === 'percentage' ? 'Discount (%)' : 'Discount Amount (₹)'}
              required
              error={formErrors.discountValue}
            >
              <Input
                id="rule-value"
                type="number"
                step="0.01"
                min="0.01"
                value={form.discountValue}
                error={Boolean(formErrors.discountValue)}
                onChange={(e) => setForm({ ...form, discountValue: e.target.value })}
              />
            </FormField>
            <FormField id="rule-start" label="Start Date (Optional)">
              <Input
                id="rule-start"
                type="date"
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
              />
            </FormField>
            <FormField id="rule-end" label="End Date (Optional)" error={formErrors.endDate}>
              <Input
                id="rule-end"
                type="date"
                value={form.endDate}
                error={Boolean(formErrors.endDate)}
                onChange={(e) => setForm({ ...form, endDate: e.target.value })}
              />
            </FormField>
          </div>

          <div className="cf-form-grid">
            <FormField
              id="rule-pkgs"
              label="Eligible Package Types (comma-separated, optional)"
              hint="Leave empty for all packages (e.g., Standard Veg, Premium Veg)"
            >
              <Input
                id="rule-pkgs"
                value={form.eligiblePackageTypesText}
                onChange={(e) => setForm({ ...form, eligiblePackageTypesText: e.target.value })}
                placeholder="All packages"
              />
            </FormField>
            <FormField
              id="rule-events"
              label="Eligible Event Types (comma-separated, optional)"
              hint="Leave empty for all event types (e.g., Wedding Reception, Corporate)"
            >
              <Input
                id="rule-events"
                value={form.eligibleEventTypesText}
                onChange={(e) => setForm({ ...form, eligibleEventTypesText: e.target.value })}
                placeholder="All event types"
              />
            </FormField>
          </div>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)' }}>
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
            />
            Rule is Active
          </label>
        </form>
      </Modal>

      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        title="Delete Bulk Discount Rule"
        message={`Delete "${deleteTarget?.name}"? Existing orders and saved quotations retain their historical discount snapshots.`}
        confirmLabel="Delete Rule"
        variant="danger"
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
