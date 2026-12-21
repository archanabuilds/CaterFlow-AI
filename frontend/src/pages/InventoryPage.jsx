import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpDown, Download, History, Package, Pencil, Plus } from 'lucide-react';
import { PageHeader } from '../components/layout';
import {
  Badge,
  Button,
  Card,
  CardBody,
  ErrorState,
  FoodImage,
  FormField,
  ImageUrlField,
  Input,
  Modal,
  SearchField,
  Select,
  Table,
  Tabs,
} from '../components/ui';
import { PERMISSIONS } from '../config/permissions';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import { inventoryApi, ordersApi, reportsApi, suppliersApi } from '../services/api';
import { triggerBlobDownload } from '../utils/exportHelpers';
import { formatCurrency, formatLabel } from '../utils/formatters';

function createClientRequestKey(prefix) {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}:${crypto.randomUUID()}`;
  }
  return `${prefix}:${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const EMPTY_ING_FORM = {
  name: '',
  category: 'Grains & Rice',
  currentStock: '0',
  unit: 'kg',
  minimumStock: '10',
  unitCost: '0',
  supplierName: '',
  imageUrl: '',
};

export default function InventoryPage() {
  const { user } = useAuth();
  const canViewOrders = PERMISSIONS.canManageOrders(user?.role);
  const { addToast } = useToast();

  const [activeTab, setActiveTab] = useState('stock');
  const [inventory, setInventory] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [lowStockOnly, setLowStockOnly] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [formData, setFormData] = useState(EMPTY_ING_FORM);
  const [formErrors, setFormErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const [adjustTarget, setAdjustTarget] = useState(null);
  const [adjustType, setAdjustType] = useState('addition');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustUnit, setAdjustUnit] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [adjustOrderId, setAdjustOrderId] = useState('');
  const [adjustError, setAdjustError] = useState('');
  const [adjustSaving, setAdjustSaving] = useState(false);
  const createRequestRef = useRef({ signature: '', key: '' });
  const adjustRequestRef = useRef({ signature: '', key: '' });

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const requests = [
        inventoryApi.list(),
        inventoryApi.listTransactions(),
        suppliersApi.list(),
        canViewOrders ? ordersApi.list() : Promise.resolve({ data: [] }),
      ];
      const [invRes, txRes, supRes, ordRes] = await Promise.all(requests);
      setInventory(invRes.data || []);
      setTransactions(txRes.data || []);
      setSuppliers(supRes.data || []);
      setOrders(ordRes.data || []);
    } catch (err) {
      setLoadError(err.message || 'Failed to load inventory.');
    } finally {
      setLoading(false);
    }
  }, [canViewOrders]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const categories = useMemo(
    () => Array.from(new Set(inventory.map((i) => i.category).filter(Boolean))),
    [inventory]
  );

  const filteredInventory = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inventory.filter((item) => {
      const matchesSearch =
        !q ||
        item.name.toLowerCase().includes(q) ||
        (item.supplierName || '').toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q);
      const matchesCat = categoryFilter === 'all' || item.category === categoryFilter;
      const matchesLow = !lowStockOnly || item.isLowStock;
      return matchesSearch && matchesCat && matchesLow;
    });
  }, [inventory, search, categoryFilter, lowStockOnly]);

  const openAddModal = () => {
    setEditingItem(null);
    createRequestRef.current = { signature: '', key: '' };
    setFormData({
      ...EMPTY_ING_FORM,
      supplierName: suppliers[0]?.name || '',
    });
    setFormErrors({});
    setFormOpen(true);
  };

  const openEditModal = (item) => {
    setEditingItem(item);
    setFormData({
      name: item.name,
      category: item.category,
      currentStock: String(item.currentStock),
      unit: item.unit,
      minimumStock: String(item.minimumStock),
      unitCost: String(item.unitCost),
      supplierName: item.supplierName || '',
      imageUrl: item.imageUrl || '',
    });
    setFormErrors({});
    setFormOpen(true);
  };

  const handleSaveIngredient = async (e) => {
    e.preventDefault();
    const errors = {};
    if (!formData.name.trim()) errors.name = 'Ingredient name is required.';
    if (!editingItem && (formData.currentStock === '' || Number(formData.currentStock) < 0)) {
      errors.currentStock = 'Valid non-negative stock is required.';
    }
    if (!formData.unit.trim()) errors.unit = 'Unit is required.';
    if (formData.minimumStock === '' || Number(formData.minimumStock) < 0) {
      errors.minimumStock = 'Minimum stock threshold is required.';
    }
    if (formData.unitCost === '' || Number(formData.unitCost) < 0) {
      errors.unitCost = 'Unit cost is required.';
    }
    setFormErrors(errors);
    if (Object.keys(errors).length) return;

    setSaving(true);
    let createPayload = null;
    try {
      if (editingItem) {
        await inventoryApi.update(editingItem.id, {
          name: formData.name.trim(),
          category: formData.category,
          unit: formData.unit.trim(),
          minimumStock: Number(formData.minimumStock),
          unitCost: Number(formData.unitCost),
          supplierName: formData.supplierName.trim(),
          imageUrl: (formData.imageUrl || '').trim(),
        });
        addToast({ title: 'Ingredient updated', message: formData.name, variant: 'success' });
      } else {
        createPayload = {
          name: formData.name.trim(),
          category: formData.category,
          currentStock: Number(formData.currentStock),
          unit: formData.unit.trim(),
          minimumStock: Number(formData.minimumStock),
          unitCost: Number(formData.unitCost),
          supplierName: formData.supplierName.trim(),
          imageUrl: (formData.imageUrl || '').trim(),
        };
        const signature = JSON.stringify(createPayload);
        if (createRequestRef.current.signature !== signature || !createRequestRef.current.key) {
          createRequestRef.current = {
            signature,
            key: createClientRequestKey('ui-ing'),
          };
        }
        await inventoryApi.create(createPayload, {
          idempotencyKey: createRequestRef.current.key,
        });
        createRequestRef.current = { signature: '', key: '' };
        addToast({ title: 'Ingredient added', message: formData.name, variant: 'success' });
      }
      setFormOpen(false);
      await loadData();
    } catch (err) {
      if (!editingItem && createPayload && err?.isNetworkUncertain) {
        try {
          const check = await inventoryApi.list({ search: createPayload.name });
          const matched = (check.data || []).find(
            (item) => item.name?.trim().toLowerCase() === createPayload.name.toLowerCase()
          );
          if (matched) {
            createRequestRef.current = { signature: '', key: '' };
            addToast({
              title: 'Ingredient saved after timeout',
              message: `${matched.name} was confirmed on the server.`,
              variant: 'success',
            });
            setFormOpen(false);
            await loadData();
            return;
          }
        } catch {
          // Probe failed; surface clear retry message while preserving idempotency key
        }
        addToast({
          title: 'Request timed out',
          message:
            'Could not confirm whether the ingredient was saved. Clicking Save again will safely retry without creating a duplicate.',
          variant: 'warning',
        });
        return;
      }
      addToast({ title: 'Save failed', message: err.message, variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const openAdjustModal = (item) => {
    adjustRequestRef.current = { signature: '', key: '' };
    setAdjustTarget(item);
    setAdjustType('addition');
    setAdjustAmount('');
    setAdjustUnit(item.unit);
    setAdjustReason('');
    setAdjustOrderId('');
    setAdjustError('');
  };

  const handleAdjustSubmit = async (e) => {
    e.preventDefault();
    if (adjustAmount === '' || Number(adjustAmount) < 0) {
      setAdjustError('Enter a valid non-negative quantity.');
      return;
    }
    if (!adjustReason.trim()) {
      setAdjustError('Provide a reason for this stock movement.');
      return;
    }

    setAdjustError('');
    setAdjustSaving(true);
    const basePayload = {
      type: adjustType,
      quantity: Number(adjustAmount),
      unit: adjustUnit.trim() || adjustTarget.unit,
      reason: adjustReason.trim(),
      relatedOrderId: adjustOrderId || null,
    };
    const signature = `${adjustTarget.id}:${JSON.stringify(basePayload)}`;
    if (adjustRequestRef.current.signature !== signature || !adjustRequestRef.current.key) {
      adjustRequestRef.current = {
        signature,
        key: createClientRequestKey(`ui-adj:${adjustTarget.id}`),
      };
    }

    try {
      await inventoryApi.adjustStock(adjustTarget.id, {
        ...basePayload,
        idempotencyKey: adjustRequestRef.current.key,
      });
      adjustRequestRef.current = { signature: '', key: '' };
      addToast({
        title: 'Stock movement logged',
        message: `${adjustTarget.name} (${formatLabel(adjustType)}) recorded.`,
        variant: 'success',
      });
      setAdjustTarget(null);
      await loadData();
    } catch (err) {
      if (err?.code === 'DUPLICATE_TRANSACTION') {
        adjustRequestRef.current = { signature: '', key: '' };
        addToast({
          title: 'Stock movement already recorded',
          message: `${adjustTarget.name} (${formatLabel(adjustType)}) was already committed.`,
          variant: 'success',
        });
        setAdjustTarget(null);
        await loadData();
        return;
      }
      if (err?.isNetworkUncertain) {
        try {
          const txCheck = await inventoryApi.listTransactions({ ingredientId: adjustTarget.id });
          const committed = (txCheck.data || []).some(
            (tx) => tx.idempotencyKey === adjustRequestRef.current.key
          );
          if (committed) {
            adjustRequestRef.current = { signature: '', key: '' };
            addToast({
              title: 'Stock movement confirmed',
              message: `${adjustTarget.name} adjustment succeeded on the server.`,
              variant: 'success',
            });
            setAdjustTarget(null);
            await loadData();
            return;
          }
        } catch {
          // Probe failed; preserve key for safe retry
        }
        setAdjustError(
          'Request timed out before confirmation. Clicking Confirm again will safely check and avoid duplicate adjustments.'
        );
        return;
      }
      setAdjustError(err.message || 'Unable to adjust stock.');
    } finally {
      setAdjustSaving(false);
    }
  };

  const stockColumns = [
    {
      key: 'name',
      header: 'Ingredient',
      render: (row) => (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <FoodImage src={row.imageUrl} alt={row.name} kind="ingredient" compact />
          <div>
            <div style={{ fontWeight: 'var(--font-semibold)' }}>{row.name}</div>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
              {row.category}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'currentStock',
      header: 'On Hand',
      render: (row) => (
        <strong>
          {row.currentStock} {row.unit}
        </strong>
      ),
    },
    {
      key: 'reservedStock',
      header: 'Reserved',
      render: (row) => `${row.reservedStock || 0} ${row.unit}`,
    },
    {
      key: 'availableStock',
      header: 'Available',
      render: (row) => (
        <strong>
          {row.availableStock ?? row.currentStock} {row.unit}
        </strong>
      ),
    },
    {
      key: 'minimumStock',
      header: 'Min Level',
      render: (row) => `${row.minimumStock} ${row.unit}`,
    },
    {
      key: 'unitCost',
      header: 'Unit Cost',
      render: (row) => `${formatCurrency(row.unitCost)} / ${row.unit}`,
    },
    { key: 'supplierName', header: 'Supplier' },
    {
      key: 'status',
      header: 'Status',
      render: (row) =>
        row.isLowStock ? (
          <Badge variant="danger" dot>
            Low Stock
          </Badge>
        ) : (
          <Badge variant="success" dot>
            Healthy
          </Badge>
        ),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (row) => (
        <div className="cf-row-wrap" style={{ gap: 'var(--space-2)' }}>
          <Button
            variant="outline"
            size="sm"
            leftIcon={<ArrowUpDown size={14} />}
            onClick={() => openAdjustModal(row)}
          >
            Adjust
          </Button>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            aria-label={`Edit ${row.name}`}
            onClick={() => openEditModal(row)}
          >
            <Pencil size={15} />
          </Button>
        </div>
      ),
    },
  ];

  const historyColumns = [
    {
      key: 'createdAt',
      header: 'Timestamp',
      render: (row) =>
        row.createdAt ? new Date(row.createdAt).toLocaleString('en-IN') : '—',
    },
    { key: 'ingredientName', header: 'Ingredient' },
    {
      key: 'type',
      header: 'Type',
      render: (row) => <Badge variant="neutral">{formatLabel(row.type)}</Badge>,
    },
    {
      key: 'quantityDelta',
      header: 'Delta',
      render: (row) => (
        <Badge variant={row.quantityDelta >= 0 ? 'success' : 'warning'}>
          {row.quantityDelta >= 0 ? `+${row.quantityDelta}` : row.quantityDelta} {row.unit}
        </Badge>
      ),
    },
    {
      key: 'levels',
      header: 'Prev → Resulting',
      render: (row) => `${row.previousStock} → ${row.resultingStock ?? row.newStock} ${row.unit}`,
    },
    { key: 'reason', header: 'Reason' },
    {
      key: 'relatedOrder',
      header: 'Order / Ref',
      render: (row) =>
        row.relatedOrder?.orderNumber || row.relatedOrderId?.orderNumber || row.referenceType || 'Manual',
    },
    {
      key: 'performedBy',
      header: 'User',
      render: (row) => row.actor?.name || row.performedBy?.name || row.performedByName || 'System',
    },
  ];

  if (loadError) {
    return (
      <div className="cf-stack">
        <PageHeader
          title="Inventory"
          subtitle="Track kitchen stock, reservations, unit conversions, and audited stock transactions."
          breadcrumbs={[{ label: 'CaterFlow AI', to: '/dashboard' }, { label: 'Inventory' }]}
        />
        <Card>
          <CardBody>
            <ErrorState title="Could not load inventory" message={loadError} onRetry={loadData} />
          </CardBody>
        </Card>
      </div>
    );
  }

  return (
    <div className="cf-stack">
      <PageHeader
        title="Inventory"
        subtitle="Manage stock, reservations, compatible unit conversions (kg/g, L/ml, pcs), wastage, and transaction logs."
        breadcrumbs={[{ label: 'CaterFlow AI', to: '/dashboard' }, { label: 'Inventory' }]}
        actions={
          <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
            <Button
              variant="outline"
              leftIcon={<Download size={16} />}
              onClick={async () => {
                try {
                  const res = await reportsApi.exportInventoryCsv();
                  triggerBlobDownload(res.data, 'caterflow-inventory-export.csv');
                  addToast({ title: 'Inventory CSV downloaded', variant: 'success' });
                } catch (err) {
                  addToast({
                    title: 'Export failed',
                    message: err?.response?.data?.message || err.message,
                    variant: 'error',
                  });
                }
              }}
            >
              Export CSV
            </Button>
            <Button variant="primary" leftIcon={<Plus size={16} />} onClick={openAddModal}>
              Add Ingredient
            </Button>
          </div>
        }
      />

      <Tabs
        activeTab={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'stock', label: 'Ingredients', icon: Package, count: inventory.length },
          { id: 'history', label: 'Transaction History', icon: History, count: transactions.length },
        ]}
      />

      {activeTab === 'stock' ? (
        <>
          <Card>
            <CardBody>
              <div className="cf-toolbar">
                <div className="cf-toolbar__filters">
                  <div style={{ minWidth: 240, flex: '1 1 240px' }}>
                    <SearchField
                      id="inventory-search"
                      label="Search inventory"
                      placeholder="Search ingredient, category, or supplier..."
                      value={search}
                      onChange={setSearch}
                    />
                  </div>
                  <Select
                    aria-label="Filter by category"
                    style={{ width: 190 }}
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                  >
                    <option value="all">All Categories</option>
                    {categories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </Select>
                  <Button
                    variant={lowStockOnly ? 'primary' : 'outline'}
                    onClick={() => setLowStockOnly((prev) => !prev)}
                  >
                    Low Stock Only
                  </Button>
                </div>
              </div>
            </CardBody>
          </Card>

          <Table
            loading={loading}
            keyField="id"
            columns={stockColumns}
            data={filteredInventory}
            emptyTitle="No ingredients found"
            emptyDescription="Add an ingredient to start tracking stock and transactions."
          />
        </>
      ) : (
        <Table
          loading={loading}
          keyField="id"
          columns={historyColumns}
          data={transactions}
          emptyTitle="No stock transactions yet"
          emptyDescription="Additions, deductions, wastage, and goods receipts will appear here."
        />
      )}

      {/* Add / Edit Ingredient Modal */}
      <Modal
        isOpen={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingItem ? `Edit Ingredient — ${editingItem.name}` : 'Add Ingredient'}
        footer={
          <>
            <Button variant="outline" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={saving} onClick={handleSaveIngredient}>
              {editingItem ? 'Save Metadata' : 'Add Ingredient'}
            </Button>
          </>
        }
      >
        <form onSubmit={handleSaveIngredient} className="cf-stack" style={{ gap: 'var(--space-4)' }}>
          <div className="cf-form-grid">
            <FormField id="ing-name" label="Ingredient Name" required error={formErrors.name}>
              <Input
                id="ing-name"
                value={formData.name}
                error={Boolean(formErrors.name)}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              />
            </FormField>
            <FormField id="ing-cat" label="Category">
              <Select
                id="ing-cat"
                value={formData.category}
                onChange={(e) => setFormData({ ...formData, category: e.target.value })}
              >
                <option value="Grains & Rice">Grains & Rice</option>
                <option value="Poultry & Meat">Poultry & Meat</option>
                <option value="Dairy & Oils">Dairy & Oils</option>
                <option value="Produce">Produce</option>
                <option value="Spices & Condiments">Spices & Condiments</option>
                <option value="Dry Fruits & Nuts">Dry Fruits & Nuts</option>
                <option value="Pulses & Lentils">Pulses & Lentils</option>
              </Select>
            </FormField>
            {!editingItem && (
              <FormField
                id="ing-stock"
                label="Opening Stock"
                required
                error={formErrors.currentStock}
              >
                <Input
                  id="ing-stock"
                  type="number"
                  step="0.01"
                  value={formData.currentStock}
                  onChange={(e) => setFormData({ ...formData, currentStock: e.target.value })}
                />
              </FormField>
            )}
            <FormField id="ing-unit" label="Unit (kg, g, L, ml, pcs)" required error={formErrors.unit}>
              <Select
                id="ing-unit"
                value={formData.unit}
                onChange={(e) => setFormData({ ...formData, unit: e.target.value })}
              >
                <option value="kg">kg</option>
                <option value="g">g</option>
                <option value="L">L</option>
                <option value="ml">ml</option>
                <option value="pcs">pcs</option>
              </Select>
            </FormField>
            <FormField id="ing-min" label="Minimum Stock" required error={formErrors.minimumStock}>
              <Input
                id="ing-min"
                type="number"
                step="0.01"
                value={formData.minimumStock}
                onChange={(e) => setFormData({ ...formData, minimumStock: e.target.value })}
              />
            </FormField>
            <FormField id="ing-cost" label="Unit Cost (₹)" required error={formErrors.unitCost}>
              <Input
                id="ing-cost"
                type="number"
                step="0.01"
                value={formData.unitCost}
                onChange={(e) => setFormData({ ...formData, unitCost: e.target.value })}
              />
            </FormField>
          </div>

          <ImageUrlField
            id="ing-image"
            label="Raw Ingredient Photograph URL"
            kind="ingredient"
            itemName={formData.name}
            itemCategory={formData.category}
            value={formData.imageUrl}
            onChange={(nextUrl) => setFormData((prev) => ({ ...prev, imageUrl: nextUrl }))}
            hint="Use a photograph of the raw ingredient (never a cooked dish)."
          />

          {editingItem && (
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
              Current stock ({editingItem.currentStock} {editingItem.unit}) cannot be silently
              overwritten here. Use the <strong>Adjust</strong> action to log stock movements.
            </div>
          )}

          <FormField id="ing-sup" label="Primary Supplier">
            <Input
              id="ing-sup"
              value={formData.supplierName}
              onChange={(e) => setFormData({ ...formData, supplierName: e.target.value })}
              placeholder="Supplier name"
            />
          </FormField>
        </form>
      </Modal>

      {/* Stock Adjustment Modal */}
      <Modal
        isOpen={Boolean(adjustTarget)}
        onClose={() => setAdjustTarget(null)}
        title={adjustTarget ? `Stock Movement — ${adjustTarget.name}` : 'Adjust Stock'}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setAdjustTarget(null)}>
              Cancel
            </Button>
            <Button variant="primary" loading={adjustSaving} onClick={handleAdjustSubmit}>
              Record Movement
            </Button>
          </>
        }
      >
        {adjustTarget && (
          <form onSubmit={handleAdjustSubmit} className="cf-stack" style={{ gap: 'var(--space-4)' }}>
            <div style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-secondary)' }}>
              On hand:{' '}
              <strong>
                {adjustTarget.currentStock} {adjustTarget.unit}
              </strong>{' '}
              (Available: {adjustTarget.availableStock ?? adjustTarget.currentStock}{' '}
              {adjustTarget.unit})
            </div>

            {adjustError && (
              <div className="cf-field__error" role="alert">
                {adjustError}
              </div>
            )}

            <FormField id="adj-type" label="Transaction Type">
              <Select
                id="adj-type"
                value={adjustType}
                onChange={(e) => setAdjustType(e.target.value)}
              >
                <option value="addition">Stock Addition (+)</option>
                <option value="deduction">Stock Deduction (-)</option>
                <option value="wastage">Wastage Recording (-)</option>
                <option value="adjustment">Exact Physical Audit (=)</option>
              </Select>
            </FormField>

            <div className="cf-form-grid">
              <FormField id="adj-amount" label="Quantity" required>
                <Input
                  id="adj-amount"
                  type="number"
                  step="0.001"
                  value={adjustAmount}
                  onChange={(e) => setAdjustAmount(e.target.value)}
                />
              </FormField>
              <FormField id="adj-unit" label="Unit" hint="Compatible units convert automatically">
                <Input
                  id="adj-unit"
                  value={adjustUnit}
                  onChange={(e) => setAdjustUnit(e.target.value)}
                  placeholder="kg, g, L, ml, pcs"
                />
              </FormField>
            </div>

            {canViewOrders && orders.length > 0 && (
              <FormField id="adj-order" label="Related Order (optional)">
                <Select
                  id="adj-order"
                  value={adjustOrderId}
                  onChange={(e) => setAdjustOrderId(e.target.value)}
                >
                  <option value="">-- No specific order --</option>
                  {orders.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.orderNumber} — {o.customerName}
                    </option>
                  ))}
                </Select>
              </FormField>
            )}

            <FormField id="adj-reason" label="Reason" required>
              <Input
                id="adj-reason"
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="e.g. Kitchen issue, Spoilage, Physical recount"
              />
            </FormField>
          </form>
        )}
      </Modal>
    </div>
  );
}
