import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Check,
  ClipboardCheck,
  History,
  PackageCheck,
  Plus,
  Printer,
  Send,
  Store,
  Truck,
  X,
} from 'lucide-react';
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
  Tabs,
  Textarea,
} from '../components/ui';
import { PERMISSIONS } from '../config/permissions';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import { inventoryApi, purchasesApi, reportsApi, suppliersApi } from '../services/api';
import { openPrintableHtml } from '../utils/exportHelpers';
import { formatCurrency, formatDate, getStatusBadgeVariant } from '../utils/formatters';

const PURCHASE_STATUSES = [
  'Draft',
  'Pending Approval',
  'Approved',
  'Rejected',
  'Ordered',
  'Partially Received',
  'Received',
  'Cancelled',
];

export default function ProcurementPage() {
  const { user } = useAuth();
  const canApprove = PERMISSIONS.canApprovePurchases(user?.role);
  const { addToast } = useToast();
  const location = useLocation();

  const [activeTab, setActiveTab] = useState('requests');
  const [purchaseRequests, setPurchaseRequests] = useState([]);
  const [purchaseHistory, setPurchaseHistory] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [inventory, setInventory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const [selectedPrId, setSelectedPrId] = useState(null);
  const [confirmDecision, setConfirmDecision] = useState(null);

  // Create Purchase Request Modal
  const [prModalOpen, setPrModalOpen] = useState(false);
  const [prForm, setPrForm] = useState({
    supplierId: '',
    neededByDate: new Date().toISOString().slice(0, 10),
    status: 'Pending Approval',
    relatedOrderId: '',
    notes: '',
    items: [{ ingredientId: '', quantity: '' }],
  });
  const [prError, setPrError] = useState('');
  const [prSaving, setPrSaving] = useState(false);

  // Add Supplier Modal
  const [supModalOpen, setSupModalOpen] = useState(false);
  const [supForm, setSupForm] = useState({
    name: '',
    category: '',
    contactPerson: '',
    phone: '',
    leadTimeDays: '1',
    paymentTerms: 'Net 7 Days',
  });
  const [supError, setSupError] = useState('');

  // Goods Receipt Modal (supports full or partial receipt)
  const [receiveTarget, setReceiveTarget] = useState(null);
  const [receiptQtyMap, setReceiptQtyMap] = useState({});
  const [deliveryRef, setDeliveryRef] = useState('');
  const [syncStock, setSyncStock] = useState(true);
  const [receiving, setReceiving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [prRes, histRes, supRes, invRes] = await Promise.all([
        purchasesApi.list(),
        purchasesApi.history(),
        suppliersApi.list(),
        inventoryApi.list(),
      ]);
      setPurchaseRequests(prRes.data || []);
      setPurchaseHistory(histRes.data || []);
      setSuppliers(supRes.data || []);
      setInventory(invRes.data || []);
    } catch (err) {
      setLoadError(err.message || 'Failed to load procurement data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Handle shortage prefill from OrdersPage inventory check
  useEffect(() => {
    const prefill = location.state?.prefillShortage;
    if (prefill && suppliers.length > 0 && inventory.length > 0) {
      const firstSupplierId =
        prefill.items.find((it) => it.preferredSupplierId)?.preferredSupplierId ||
        suppliers[0]?.id ||
        '';
      setPrForm({
        supplierId: firstSupplierId,
        neededByDate: new Date().toISOString().slice(0, 10),
        status: 'Pending Approval',
        relatedOrderId: prefill.orderId || '',
        notes: `Shortage replenishment for ${prefill.orderNumber}`,
        items: prefill.items
          .filter((it) => it.ingredientId)
          .map((it) => ({
            ingredientId: it.ingredientId,
            quantity: String(it.shortfall),
          })),
      });
      setPrModalOpen(true);
    }
  }, [location.state, suppliers, inventory]);

  const selectedPr = useMemo(
    () => purchaseRequests.find((pr) => pr.id === selectedPrId) || null,
    [purchaseRequests, selectedPrId]
  );

  const filteredRequests = useMemo(() => {
    const q = search.trim().toLowerCase();
    return purchaseRequests.filter((pr) => {
      const matchesSearch =
        !q ||
        (pr.requestNumber || '').toLowerCase().includes(q) ||
        (pr.supplierName || '').toLowerCase().includes(q) ||
        pr.items.some((i) => i.name.toLowerCase().includes(q));
      const matchesStatus = statusFilter === 'all' || pr.approvalStatus === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [purchaseRequests, search, statusFilter]);

  const filteredSuppliers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliers.filter(
      (s) =>
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        (s.contactPerson || '').toLowerCase().includes(q)
    );
  }, [suppliers, search]);

  const receivablePrs = useMemo(
    () =>
      purchaseRequests.filter((pr) =>
        ['Approved', 'Ordered', 'Partially Received'].includes(pr.approvalStatus)
      ),
    [purchaseRequests]
  );

  const openNewPrModal = () => {
    setPrForm({
      supplierId: suppliers[0]?.id || '',
      neededByDate: new Date().toISOString().slice(0, 10),
      status: 'Pending Approval',
      relatedOrderId: '',
      notes: '',
      items: [{ ingredientId: inventory[0]?.id || '', quantity: '' }],
    });
    setPrError('');
    setPrModalOpen(true);
  };

  const handleCreatePr = async (e) => {
    e.preventDefault();
    const validItems = prForm.items
      .filter((it) => it.ingredientId && Number(it.quantity) > 0)
      .map((it) => ({ ingredientId: it.ingredientId, quantity: Number(it.quantity) }));

    if (!prForm.supplierId || !prForm.neededByDate || !validItems.length) {
      setPrError('Select a supplier, needed-by date, and at least one ingredient with positive quantity.');
      return;
    }

    setPrError('');
    setPrSaving(true);
    try {
      const res = await purchasesApi.create({
        supplierId: prForm.supplierId,
        neededByDate: prForm.neededByDate,
        relatedOrderId: prForm.relatedOrderId || null,
        status: prForm.status,
        notes: prForm.notes.trim(),
        items: validItems,
      });
      addToast({
        title: 'Purchase request created',
        message: `${res.data.requestNumber} (${res.data.approvalStatus})`,
        variant: 'success',
      });
      setPrModalOpen(false);
      await loadData();
    } catch (err) {
      setPrError(err.message || 'Unable to create purchase request.');
    } finally {
      setPrSaving(false);
    }
  };

  const handleAddSupplier = async (e) => {
    e.preventDefault();
    if (!supForm.name.trim() || !supForm.category.trim() || !supForm.phone.trim()) {
      setSupError('Supplier name, category, and phone are required.');
      return;
    }
    try {
      const res = await suppliersApi.create({
        ...supForm,
        leadTimeDays: Number(supForm.leadTimeDays) || 1,
      });
      addToast({ title: 'Supplier added', message: res.data.name, variant: 'success' });
      setSupModalOpen(false);
      setSupError('');
      await loadData();
    } catch (err) {
      setSupError(err.message || 'Failed to add supplier.');
    }
  };

  const openReceiveModal = (pr) => {
    const initialMap = {};
    pr.items.forEach((it) => {
      const remaining = Math.max(0, Number(it.quantity) - Number(it.receivedQuantity || 0));
      initialMap[String(it.ingredientId)] = String(remaining);
    });
    setReceiptQtyMap(initialMap);
    setDeliveryRef('');
    setSyncStock(true);
    setReceiveTarget(pr);
  };

  const handleConfirmReceive = async () => {
    if (!receiveTarget) return;
    const itemsPayload = receiveTarget.items.map((it) => ({
      ingredientId: String(it.ingredientId),
      receivedQuantity: Number(receiptQtyMap[String(it.ingredientId)] || 0),
      unit: it.unit,
    }));

    setReceiving(true);
    try {
      const res = await purchasesApi.receiveGoods(receiveTarget.id, {
        syncInventory: syncStock,
        deliveryRef: deliveryRef.trim(),
        idempotencyKey: `ui-grn:${receiveTarget.id}:${Date.now()}`,
        items: itemsPayload,
      });
      addToast({
        title: 'Goods receipt recorded',
        message: `${res.data.requestNumber} is now ${res.data.approvalStatus}.`,
        variant: 'success',
      });
      setReceiveTarget(null);
      await loadData();
    } catch (err) {
      addToast({ title: 'Goods receipt failed', message: err.message, variant: 'error' });
    } finally {
      setReceiving(false);
    }
  };

  const handleLifecycleAction = async (prId, action) => {
    try {
      if (action === 'submit') await purchasesApi.submit(prId);
      if (action === 'order') await purchasesApi.markOrdered(prId);
      if (action === 'cancel') await purchasesApi.cancel(prId);
      addToast({ title: 'Purchase request updated', variant: 'success' });
      await loadData();
    } catch (err) {
      addToast({ title: 'Action failed', message: err.message, variant: 'error' });
    }
  };

  if (loadError) {
    return (
      <div className="cf-stack">
        <PageHeader
          title="Procurement"
          subtitle="Suppliers, purchase approvals, partial/full goods receipts, and purchase history."
          breadcrumbs={[{ label: 'CaterFlow AI', to: '/dashboard' }, { label: 'Procurement' }]}
        />
        <Card>
          <CardBody>
            <ErrorState title="Could not load procurement" message={loadError} onRetry={loadData} />
          </CardBody>
        </Card>
      </div>
    );
  }

  return (
    <div className="cf-stack">
      <PageHeader
        title="Procurement"
        subtitle="Manage suppliers, 8-stage purchase approvals, partial/full goods receipts, and inventory updates."
        breadcrumbs={[{ label: 'CaterFlow AI', to: '/dashboard' }, { label: 'Procurement' }]}
        actions={
          <>
            <Button variant="outline" leftIcon={<Store size={16} />} onClick={() => setSupModalOpen(true)}>
              Add Supplier
            </Button>
            <Button variant="primary" leftIcon={<Plus size={16} />} onClick={openNewPrModal}>
              New Purchase Request
            </Button>
          </>
        }
      />

      <Tabs
        activeTab={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'requests', label: 'Purchase Requests', icon: ClipboardCheck, count: purchaseRequests.length },
          { id: 'suppliers', label: 'Supplier Directory', icon: Store, count: suppliers.length },
          { id: 'goods_received', label: 'Goods Receipt', icon: PackageCheck, count: receivablePrs.length },
          { id: 'history', label: 'Purchase History', icon: History, count: purchaseHistory.length },
        ]}
      />

      {(activeTab === 'requests' || activeTab === 'suppliers') && (
        <Card>
          <CardBody>
            <div className="cf-toolbar">
              <div className="cf-toolbar__filters">
                <div style={{ minWidth: 240, flex: '1 1 240px' }}>
                  <SearchField
                    id="proc-search"
                    label="Search procurement"
                    placeholder="Search supplier, PR #, or ingredient..."
                    value={search}
                    onChange={setSearch}
                  />
                </div>
                {activeTab === 'requests' && (
                  <Select
                    aria-label="Filter by status"
                    style={{ width: 200 }}
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                  >
                    <option value="all">All Statuses</option>
                    {PURCHASE_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </Select>
                )}
              </div>
            </div>
          </CardBody>
        </Card>
      )}

      {activeTab === 'requests' && (
        <Table
          loading={loading}
          keyField="id"
          columns={[
            { key: 'requestNumber', header: 'PR #' },
            { key: 'supplierName', header: 'Supplier' },
            {
              key: 'items',
              header: 'Items',
              render: (row) =>
                row.items
                  .map((i) => `${i.name} (${i.receivedQuantity || 0}/${i.quantity} ${i.unit})`)
                  .join(', '),
            },
            {
              key: 'estimatedCost',
              header: 'Est. Cost',
              render: (row) => <strong>{formatCurrency(row.estimatedCost)}</strong>,
            },
            {
              key: 'neededByDate',
              header: 'Needed By',
              render: (row) => formatDate(row.neededByDate),
            },
            {
              key: 'approvalStatus',
              header: 'Status',
              render: (row) => (
                <Badge variant={getStatusBadgeVariant(row.approvalStatus)} dot>
                  {row.approvalStatus}
                </Badge>
              ),
            },
          ]}
          data={filteredRequests}
          onRowClick={(row) => setSelectedPrId(row.id)}
          emptyTitle="No purchase requests yet"
        />
      )}

      {activeTab === 'suppliers' && (
        <Table
          loading={loading}
          keyField="id"
          columns={[
            { key: 'name', header: 'Supplier Name' },
            { key: 'category', header: 'Category' },
            { key: 'contactPerson', header: 'Contact' },
            { key: 'phone', header: 'Phone' },
            {
              key: 'leadTimeDays',
              header: 'Lead Time',
              render: (row) => `${row.leadTimeDays} day(s)`,
            },
            { key: 'paymentTerms', header: 'Terms' },
          ]}
          data={filteredSuppliers}
          emptyTitle="No suppliers found"
        />
      )}

      {activeTab === 'goods_received' && (
        <Table
          loading={loading}
          keyField="id"
          columns={[
            { key: 'requestNumber', header: 'PR #' },
            { key: 'supplierName', header: 'Supplier' },
            {
              key: 'items',
              header: 'Remaining to Receive',
              render: (row) =>
                row.items
                  .map((i) => `${i.name}: ${i.receivedQuantity || 0}/${i.quantity} ${i.unit}`)
                  .join(', '),
            },
            {
              key: 'approvalStatus',
              header: 'Status',
              render: (row) => (
                <Badge variant={getStatusBadgeVariant(row.approvalStatus)} dot>
                  {row.approvalStatus}
                </Badge>
              ),
            },
            {
              key: 'receive',
              header: 'Action',
              render: (row) => (
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<PackageCheck size={14} />}
                  onClick={() => openReceiveModal(row)}
                >
                  Record Receipt
                </Button>
              ),
            },
          ]}
          data={receivablePrs}
          emptyTitle="No deliveries awaiting receipt"
          emptyDescription="Only Approved, Ordered, or Partially Received requests can receive goods."
        />
      )}

      {activeTab === 'history' && (
        <Table
          loading={loading}
          keyField="id"
          columns={[
            { key: 'requestNumber', header: 'PR #' },
            { key: 'supplierName', header: 'Supplier' },
            {
              key: 'items',
              header: 'Received Quantities',
              render: (row) =>
                row.items
                  .map((i) => `${i.name} (${i.receivedQuantity}/${i.quantity} ${i.unit})`)
                  .join(', '),
            },
            {
              key: 'estimatedCost',
              header: 'Est. Cost',
              render: (row) => formatCurrency(row.estimatedCost),
            },
            {
              key: 'receipts',
              header: 'GRN Logs',
              render: (row) =>
                (row.goodsReceipts || []).map((g) => g.receiptNumber).join(', ') || '—',
            },
            {
              key: 'approvalStatus',
              header: 'Status',
              render: (row) => (
                <Badge variant={getStatusBadgeVariant(row.approvalStatus)} dot>
                  {row.approvalStatus}
                </Badge>
              ),
            },
          ]}
          data={purchaseHistory}
          emptyTitle="No received purchases yet"
        />
      )}

      {/* PR Details Drawer */}
      <DetailDrawer
        isOpen={Boolean(selectedPr)}
        onClose={() => setSelectedPrId(null)}
        title={selectedPr ? `${selectedPr.requestNumber} — Purchase Request` : ''}
        subtitle={selectedPr ? selectedPr.supplierName : ''}
        footer={
          selectedPr && (
            <>
              <Button
                variant="outline"
                leftIcon={<Printer size={14} />}
                onClick={async () => {
                  try {
                    const res = await reportsApi.printablePurchase(selectedPr.id);
                    const opened = openPrintableHtml(
                      res?.data?.html || '',
                      `${selectedPr.requestNumber} Print View`
                    );
                    if (!opened) {
                      addToast({
                        title: 'Popup blocked',
                        message: 'Allow popups to open the printable purchase request view.',
                        variant: 'error',
                      });
                    }
                  } catch (err) {
                    addToast({
                      title: 'Print view unavailable',
                      message: err?.response?.data?.message || err.message,
                      variant: 'error',
                    });
                  }
                }}
              >
                Print View
              </Button>
              {selectedPr.approvalStatus === 'Draft' && (
                <Button
                  variant="primary"
                  leftIcon={<Send size={14} />}
                  onClick={() => handleLifecycleAction(selectedPr.id, 'submit')}
                >
                  Submit for Approval
                </Button>
              )}

              {selectedPr.approvalStatus === 'Pending Approval' &&
                (canApprove ? (
                  <>
                    <Button
                      variant="danger"
                      leftIcon={<X size={15} />}
                      onClick={() => setConfirmDecision({ pr: selectedPr, status: 'Rejected' })}
                    >
                      Reject
                    </Button>
                    <Button
                      variant="primary"
                      leftIcon={<Check size={15} />}
                      onClick={() => setConfirmDecision({ pr: selectedPr, status: 'Approved' })}
                    >
                      Approve Purchase
                    </Button>
                  </>
                ) : (
                  <Badge variant="warning">Owner approval required</Badge>
                ))}

              {selectedPr.approvalStatus === 'Approved' && (
                <Button
                  variant="outline"
                  leftIcon={<Truck size={15} />}
                  onClick={() => handleLifecycleAction(selectedPr.id, 'order')}
                >
                  Mark Ordered
                </Button>
              )}

              {['Approved', 'Ordered', 'Partially Received'].includes(selectedPr.approvalStatus) && (
                <Button
                  variant="primary"
                  leftIcon={<PackageCheck size={15} />}
                  onClick={() => openReceiveModal(selectedPr)}
                >
                  Record Goods Receipt
                </Button>
              )}

              {['Draft', 'Pending Approval', 'Approved'].includes(selectedPr.approvalStatus) && (
                <Button
                  variant="ghost"
                  onClick={() => handleLifecycleAction(selectedPr.id, 'cancel')}
                >
                  Cancel PR
                </Button>
              )}
            </>
          )
        }
      >
        {selectedPr && (
          <div className="cf-stack" style={{ gap: 'var(--space-5)' }}>
            <Badge variant={getStatusBadgeVariant(selectedPr.approvalStatus)} dot>
              {selectedPr.approvalStatus}
            </Badge>

            <div className="cf-detail-grid">
              <div>
                <div className="cf-detail-item__label">Needed By</div>
                <div className="cf-detail-item__value">{formatDate(selectedPr.neededByDate)}</div>
              </div>
              <div>
                <div className="cf-detail-item__label">Estimated Cost</div>
                <div className="cf-detail-item__value">
                  {formatCurrency(selectedPr.estimatedCost)}
                </div>
              </div>
            </div>

            <div>
              <div className="cf-detail-item__label" style={{ marginBottom: 8 }}>
                Line Items & Receipt Progress
              </div>
              <Table
                keyField="name"
                columns={[
                  {
                    key: 'name',
                    header: 'Ingredient',
                    render: (r) => {
                      const inv = inventory.find(
                        (ing) =>
                          String(ing.id) === String(r.ingredientId) ||
                          String(ing.name || '').toLowerCase() === String(r.name || '').toLowerCase()
                      );
                      return (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <FoodImage
                            src={inv?.imageUrl}
                            alt={r.name}
                            kind="ingredient"
                            compact
                          />
                          <span>{r.name}</span>
                        </div>
                      );
                    },
                  },
                  {
                    key: 'ordered',
                    header: 'Ordered',
                    render: (r) => `${r.quantity} ${r.unit}`,
                  },
                  {
                    key: 'received',
                    header: 'Received',
                    render: (r) => `${r.receivedQuantity || 0} ${r.unit}`,
                  },
                  {
                    key: 'subtotal',
                    header: 'Est. Cost',
                    render: (r) => formatCurrency(r.quantity * r.unitCost),
                  },
                ]}
                data={selectedPr.items}
              />
            </div>

            {selectedPr.goodsReceipts?.length > 0 && (
              <div>
                <div className="cf-detail-item__label" style={{ marginBottom: 6 }}>
                  Verified Goods Receipts ({selectedPr.goodsReceipts.length})
                </div>
                <div className="cf-stack" style={{ gap: 'var(--space-2)' }}>
                  {selectedPr.goodsReceipts.map((grn) => (
                    <div
                      key={grn.receiptNumber}
                      style={{
                        padding: 'var(--space-3)',
                        border: '1px solid var(--color-border)',
                        borderRadius: 'var(--radius-md)',
                        fontSize: 'var(--text-xs)',
                      }}
                    >
                      <strong>{grn.receiptNumber}</strong>{' '}
                      {grn.deliveryRef ? `• Ref: ${grn.deliveryRef}` : ''} •{' '}
                      {new Date(grn.receivedAt).toLocaleString('en-IN')}
                      <div>
                        {grn.items
                          .map((i) => `${i.name}: +${i.quantityReceived} ${i.unit}`)
                          .join(', ')}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </DetailDrawer>

      {/* Owner Approval Confirmation */}
      <ConfirmDialog
        isOpen={Boolean(confirmDecision)}
        onClose={() => setConfirmDecision(null)}
        onConfirm={async () => {
          try {
            await purchasesApi.decideApproval(confirmDecision.pr.id, confirmDecision.status);
            addToast({
              title: `Purchase request ${confirmDecision.status}`,
              message: confirmDecision.pr.requestNumber,
              variant: confirmDecision.status === 'Approved' ? 'success' : 'warning',
            });
            setConfirmDecision(null);
            await loadData();
          } catch (err) {
            addToast({ title: 'Approval failed', message: err.message, variant: 'error' });
          }
        }}
        title={`${confirmDecision?.status} Purchase Request`}
        message={
          confirmDecision
            ? `Confirm ${confirmDecision.status} for ${confirmDecision.pr.requestNumber} (${formatCurrency(
                confirmDecision.pr.estimatedCost
              )})?`
            : ''
        }
        confirmLabel={confirmDecision?.status === 'Approved' ? 'Approve' : 'Reject'}
        variant={confirmDecision?.status === 'Approved' ? 'primary' : 'danger'}
      />

      {/* New Purchase Request Modal */}
      <Modal
        isOpen={prModalOpen}
        onClose={() => setPrModalOpen(false)}
        title="New Purchase Request"
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setPrModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={prSaving} onClick={handleCreatePr}>
              Save Purchase Request
            </Button>
          </>
        }
      >
        <form onSubmit={handleCreatePr} className="cf-stack" style={{ gap: 'var(--space-4)' }}>
          {prError && (
            <div className="cf-field__error" role="alert">
              {prError}
            </div>
          )}
          <div className="cf-form-grid">
            <FormField id="pr-supplier" label="Supplier" required>
              <Select
                id="pr-supplier"
                value={prForm.supplierId}
                onChange={(e) => setPrForm({ ...prForm, supplierId: e.target.value })}
              >
                <option value="">-- Select Supplier --</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField id="pr-needed" label="Needed By Date" required>
              <Input
                id="pr-needed"
                type="date"
                value={prForm.neededByDate}
                onChange={(e) => setPrForm({ ...prForm, neededByDate: e.target.value })}
              />
            </FormField>
            <FormField id="pr-status" label="Initial Status">
              <Select
                id="pr-status"
                value={prForm.status}
                onChange={(e) => setPrForm({ ...prForm, status: e.target.value })}
              >
                <option value="Pending Approval">Submit for Owner Approval</option>
                <option value="Draft">Save as Draft</option>
              </Select>
            </FormField>
          </div>

          <FormField id="pr-items" label="Requested Ingredients" required>
            <div className="cf-stack" style={{ gap: 'var(--space-2)' }}>
              {prForm.items.map((row, idx) => (
                <div
                  key={idx}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '2fr 1fr auto',
                    gap: 'var(--space-2)',
                    alignItems: 'center',
                  }}
                >
                  <Select
                    aria-label="Ingredient"
                    value={row.ingredientId}
                    onChange={(e) =>
                      setPrForm((prev) => ({
                        ...prev,
                        items: prev.items.map((it, i) =>
                          i === idx ? { ...it, ingredientId: e.target.value } : it
                        ),
                      }))
                    }
                  >
                    <option value="">-- Select Ingredient --</option>
                    {inventory.map((ing) => (
                      <option key={ing.id} value={ing.id}>
                        {ing.name} ({ing.unit} • Stock: {ing.availableStock ?? ing.currentStock})
                      </option>
                    ))}
                  </Select>
                  <Input
                    aria-label="Quantity"
                    type="number"
                    step="0.01"
                    placeholder="Qty"
                    value={row.quantity}
                    onChange={(e) =>
                      setPrForm((prev) => ({
                        ...prev,
                        items: prev.items.map((it, i) =>
                          i === idx ? { ...it, quantity: e.target.value } : it
                        ),
                      }))
                    }
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    iconOnly
                    onClick={() =>
                      setPrForm((prev) => ({
                        ...prev,
                        items:
                          prev.items.length > 1
                            ? prev.items.filter((_, i) => i !== idx)
                            : prev.items,
                      }))
                    }
                  >
                    <X size={14} />
                  </Button>
                </div>
              ))}
              <div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setPrForm((prev) => ({
                      ...prev,
                      items: [...prev.items, { ingredientId: inventory[0]?.id || '', quantity: '' }],
                    }))
                  }
                >
                  + Add Line Item
                </Button>
              </div>
            </div>
          </FormField>

          <FormField id="pr-notes" label="Notes">
            <Textarea
              id="pr-notes"
              value={prForm.notes}
              onChange={(e) => setPrForm({ ...prForm, notes: e.target.value })}
            />
          </FormField>
        </form>
      </Modal>

      {/* Add Supplier Modal */}
      <Modal
        isOpen={supModalOpen}
        onClose={() => setSupModalOpen(false)}
        title="Add Supplier"
        footer={
          <>
            <Button variant="outline" onClick={() => setSupModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleAddSupplier}>
              Save Supplier
            </Button>
          </>
        }
      >
        <form onSubmit={handleAddSupplier} className="cf-stack" style={{ gap: 'var(--space-4)' }}>
          {supError && (
            <div className="cf-field__error" role="alert">
              {supError}
            </div>
          )}
          <FormField id="sup-name" label="Supplier Name" required>
            <Input
              id="sup-name"
              value={supForm.name}
              onChange={(e) => setSupForm({ ...supForm, name: e.target.value })}
            />
          </FormField>
          <div className="cf-form-grid">
            <FormField id="sup-cat" label="Category" required>
              <Input
                id="sup-cat"
                value={supForm.category}
                onChange={(e) => setSupForm({ ...supForm, category: e.target.value })}
              />
            </FormField>
            <FormField id="sup-contact" label="Contact Person">
              <Input
                id="sup-contact"
                value={supForm.contactPerson}
                onChange={(e) => setSupForm({ ...supForm, contactPerson: e.target.value })}
              />
            </FormField>
            <FormField id="sup-phone" label="Phone" required>
              <Input
                id="sup-phone"
                value={supForm.phone}
                onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })}
              />
            </FormField>
            <FormField id="sup-lead" label="Lead Time (Days)">
              <Input
                id="sup-lead"
                type="number"
                min="0"
                value={supForm.leadTimeDays}
                onChange={(e) => setSupForm({ ...supForm, leadTimeDays: e.target.value })}
              />
            </FormField>
          </div>
        </form>
      </Modal>

      {/* Goods Receipt (Partial or Full) Modal */}
      <Modal
        isOpen={Boolean(receiveTarget)}
        onClose={() => setReceiveTarget(null)}
        title={receiveTarget ? `Goods Receipt — ${receiveTarget.requestNumber}` : 'Goods Receipt'}
        size="md"
        footer={
          <>
            <Button variant="outline" onClick={() => setReceiveTarget(null)}>
              Cancel
            </Button>
            <Button variant="primary" loading={receiving} onClick={handleConfirmReceive}>
              Verify & Record Receipt
            </Button>
          </>
        }
      >
        {receiveTarget && (
          <div className="cf-stack" style={{ gap: 'var(--space-4)' }}>
            <div style={{ fontSize: 'var(--text-sm)' }}>
              Supplier: <strong>{receiveTarget.supplierName}</strong>
            </div>

            <FormField id="gr-ref" label="Delivery Challan / Invoice Ref (optional)">
              <Input
                id="gr-ref"
                value={deliveryRef}
                onChange={(e) => setDeliveryRef(e.target.value)}
                placeholder="e.g. INV-8821"
              />
            </FormField>

            <div className="cf-stack" style={{ gap: 'var(--space-3)' }}>
              {receiveTarget.items.map((it) => {
                const remaining = Math.max(0, it.quantity - (it.receivedQuantity || 0));
                return (
                  <div
                    key={String(it.ingredientId)}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1.5fr 1fr',
                      gap: 'var(--space-3)',
                      alignItems: 'center',
                      padding: 'var(--space-3)',
                      border: '1px solid var(--color-border)',
                      borderRadius: 'var(--radius-md)',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{it.name}</div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                        Ordered: {it.quantity} {it.unit} • Received: {it.receivedQuantity || 0}{' '}
                        {it.unit} • Remaining: {remaining} {it.unit}
                      </div>
                    </div>
                    <FormField
                      id={`rec-${it.ingredientId}`}
                      label={`Receive Now (${it.unit})`}
                    >
                      <Input
                        id={`rec-${it.ingredientId}`}
                        type="number"
                        step="0.01"
                        min="0"
                        max={remaining}
                        value={receiptQtyMap[String(it.ingredientId)] ?? '0'}
                        onChange={(e) =>
                          setReceiptQtyMap((prev) => ({
                            ...prev,
                            [String(it.ingredientId)]: e.target.value,
                          }))
                        }
                      />
                    </FormField>
                  </div>
                );
              })}
            </div>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--space-2)',
                fontSize: 'var(--text-sm)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={syncStock}
                onChange={(e) => setSyncStock(e.target.checked)}
              />
              Add verified quantities to Inventory and log StockTransaction(s)
            </label>
          </div>
        )}
      </Modal>
    </div>
  );
}
