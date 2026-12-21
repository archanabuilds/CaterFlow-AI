import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  Copy,
  Lock,
  Mail,
  MinusCircle,
  PhoneCall,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  Sparkles,
  UtensilsCrossed,
} from 'lucide-react';
import { publicApi } from '../../services/api';
import { formatCurrency } from '../../utils/formatters';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  FoodImage,
  FormField,
  Input,
  Modal,
  Select,
  Textarea,
} from '../../components/ui';
import { DietaryIndicator } from '../../components/customer/DietaryIndicator';

function formatSignedDelta(amount) {
  const num = Number(amount || 0);
  if (num === 0) return '₹0 / plate';
  const sign = num > 0 ? '+' : '-';
  return `${sign}${formatCurrency(Math.abs(num))} / plate`;
}

export function CustomerOrderEntryPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialPackageId = searchParams.get('packageId') || '';

  const [packages, setPackages] = useState([]);
  const [discountTiers, setDiscountTiers] = useState([]);
  const [selectedPkgId, setSelectedPkgId] = useState(initialPackageId);
  const [pkgConfig, setPkgConfig] = useState(null);
  const [business, setBusiness] = useState(null);

  // Customization deltas (only menu item IDs + guestCount — backend owns all pricing math)
  const [guestCount, setGuestCount] = useState('100');
  const [removedDefaultIds, setRemovedDefaultIds] = useState([]);
  const [addedMenuIds, setAddedMenuIds] = useState([]);
  const [replacements, setReplacements] = useState([]); // [{ removeMenuItemId, addMenuItemId }]

  // Authoritative backend quote state
  const [quoteData, setQuoteData] = useState(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [validationError, setValidationError] = useState('');

  // Event & Quotation Save Details
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [eventType, setEventType] = useState('Wedding Reception');
  const [eventDate, setEventDate] = useState('');
  const [eventTime, setEventTime] = useState('12:30');
  const [mealType, setMealType] = useState('Lunch');
  const [eventLocation, setEventLocation] = useState('');
  const [dietaryRequirements, setDietaryRequirements] = useState('');
  const [specialInstructions, setSpecialInstructions] = useState('');

  const [savingQuote, setSavingQuote] = useState(false);
  const [savedQuotation, setSavedQuotation] = useState(null);
  const [saveError, setSaveError] = useState('');

  // Phase 15 Review & Order Submission state
  const [orderFormErrors, setOrderFormErrors] = useState({});
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [submittedOrderReceipt, setSubmittedOrderReceipt] = useState(null);
  const [submitOrderError, setSubmitOrderError] = useState('');
  const [copiedTrackLink, setCopiedTrackLink] = useState(false);
  const idempotencyKeyRef = useRef('');

  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [configLoading, setConfigLoading] = useState(false);
  const [error, setError] = useState('');

  const abortRef = useRef(null);
  const seqRef = useRef(0);

  const loadPackageCustomization = useCallback(async (packageId, preferredGuests = null) => {
    if (!packageId) return;
    setConfigLoading(true);
    setValidationError('');
    setSavedQuotation(null);
    try {
      const config = await publicApi.getPackageCustomization(
        packageId,
        preferredGuests ? { guestCount: preferredGuests } : undefined
      );
      setPkgConfig(config);
      if (config.business) setBusiness(config.business);
      const minG = config.package?.minimumGuestCount || 50;
      const initialG = preferredGuests ? Math.max(Number(preferredGuests), minG) : minG;
      setGuestCount(String(initialG));
      setRemovedDefaultIds([]);
      setAddedMenuIds([]);
      setReplacements([]);
      setQuoteData(config.baselineQuote || null);
    } catch (err) {
      setValidationError(err?.message || 'Unable to load package customization rules.');
    } finally {
      setConfigLoading(false);
    }
  }, []);

  const loadInitialData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [pkgRes, bizRes, tierRes] = await Promise.all([
        publicApi.listPackages(),
        publicApi.getBusiness(),
        publicApi.listDiscountTiers().catch(() => ({ tiers: [] })),
      ]);
      const pkgs = pkgRes.packages || [];
      setPackages(pkgs);
      setDiscountTiers(tierRes?.tiers || []);
      setBusiness(bizRes.business || null);

      const initialPkg =
        pkgs.find((p) => String(p.id) === String(initialPackageId)) || pkgs[0] || null;
      if (initialPkg) {
        setSelectedPkgId(initialPkg.id);
        await loadPackageCustomization(initialPkg.id);
      }
    } catch (err) {
      setError(err?.message || 'Unable to load catering configurator right now.');
    } finally {
      setLoading(false);
    }
  }, [initialPackageId, loadPackageCustomization]);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  // Debounced backend authoritative quote recalculation
  useEffect(() => {
    if (!selectedPkgId || !pkgConfig) return undefined;
    const numericGuests = Number(guestCount);
    if (!Number.isInteger(numericGuests) || numericGuests <= 0) {
      setValidationError('Please enter a valid positive guest count.');
      return undefined;
    }

    const requestId = ++seqRef.current;
    const timer = setTimeout(async () => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
      const controller = new AbortController();
      abortRef.current = controller;

      setQuoteLoading(true);
      setValidationError('');
      try {
        const res = await publicApi.calculateCustomPrice(
          {
            packageId: selectedPkgId,
            guestCount: numericGuests,
            eventType: eventType.trim(),
            addedMenuItemIds: addedMenuIds,
            removedDefaultItemIds: removedDefaultIds,
            replacements,
          },
          controller.signal
        );
        if (requestId === seqRef.current && res?.quote) {
          setQuoteData(res.quote);
          setSavedQuotation(null);
        }
      } catch (err) {
        if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return;
        if (requestId === seqRef.current) {
          setValidationError(err?.message || 'Selected menu combination is not valid.');
        }
      } finally {
        if (requestId === seqRef.current) {
          setQuoteLoading(false);
        }
      }
    }, 220);

    return () => {
      clearTimeout(timer);
    };
  }, [selectedPkgId, pkgConfig, guestCount, eventType, addedMenuIds, removedDefaultIds, replacements]);

  function handleSelectPackage(pkg) {
    setSelectedPkgId(pkg.id);
    loadPackageCustomization(pkg.id);
  }

  function handleToggleRemoveDefault(defaultItem) {
    if (defaultItem.isMandatory) return;
    const id = defaultItem.menuItemId;
    // Clear any active replacement if user removes or restores this item
    setReplacements((prev) => prev.filter((r) => r.removeMenuItemId !== id));
    setRemovedDefaultIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function handleReplaceDefault(defaultItem, addMenuItemId) {
    if (defaultItem.isMandatory) return;
    const removeId = defaultItem.menuItemId;
    setRemovedDefaultIds((prev) => prev.filter((id) => id !== removeId));
    if (!addMenuItemId) {
      setReplacements((prev) => prev.filter((r) => r.removeMenuItemId !== removeId));
      return;
    }
    // Prevent duplicate addition if user had already added that dish manually
    setAddedMenuIds((prev) => prev.filter((id) => id !== addMenuItemId));
    setReplacements((prev) => {
      const rest = prev.filter((r) => r.removeMenuItemId !== removeId);
      return [...rest, { removeMenuItemId: removeId, addMenuItemId }];
    });
  }

  const replacementTargetIds = useMemo(
    () => new Set(replacements.map((r) => r.addMenuItemId)),
    [replacements]
  );
  const replacementSourceMap = useMemo(() => {
    const map = new Map();
    for (const r of replacements) {
      map.set(r.removeMenuItemId, r.addMenuItemId);
    }
    return map;
  }, [replacements]);

  function handleToggleAddExtra(menuItemId) {
    if (replacementTargetIds.has(menuItemId)) return;
    setAddedMenuIds((prev) =>
      prev.includes(menuItemId) ? prev.filter((id) => id !== menuItemId) : [...prev, menuItemId]
    );
  }

  function handleResetCustomization() {
    setRemovedDefaultIds([]);
    setAddedMenuIds([]);
    setReplacements([]);
    setSavedQuotation(null);
    setSaveError('');
    if (pkgConfig?.package?.minimumGuestCount) {
      setGuestCount(String(pkgConfig.package.minimumGuestCount));
    }
  }

  async function handleSaveQuotation(e) {
    e.preventDefault();
    setSaveError('');
    if (!customerName.trim() || customerName.trim().length < 2) {
      setSaveError('Please enter your name (at least 2 characters) to lock this quotation.');
      return;
    }
    if (!customerPhone.trim() || customerPhone.trim().length < 6) {
      setSaveError('Please enter a valid contact phone number.');
      return;
    }

    setSavingQuote(true);
    try {
      const receipt = await publicApi.saveQuotation({
        packageId: selectedPkgId,
        guestCount: Number(guestCount),
        addedMenuItemIds: addedMenuIds,
        removedDefaultItemIds: removedDefaultIds,
        replacements,
        customerName: customerName.trim(),
        phone: customerPhone.trim(),
        eventType: eventType.trim() || 'Custom Catering Enquiry',
        eventDate: eventDate.trim() || 'TBD',
        venue: eventLocation.trim() || 'TBD',
      });
      setSavedQuotation(receipt);
      if (receipt?.pricingSnapshot) {
        setQuoteData((prev) => ({
          ...(prev || {}),
          breakdown: receipt.pricingSnapshot.breakdown,
          selectedItems: receipt.pricingSnapshot.selectedItems,
          removedItems: receipt.pricingSnapshot.removedItems,
          replacements: receipt.pricingSnapshot.replacements,
        }));
      }
    } catch (err) {
      setSaveError(err?.message || 'Could not validate and save quotation.');
    } finally {
      setSavingQuote(false);
    }
  }

  const activePkg = pkgConfig?.package || packages.find((p) => p.id === selectedPkgId) || null;
  const breakdown = quoteData?.breakdown;
  const minGuests = activePkg?.minimumGuestCount || 1;
  const numericGuests = Number(guestCount) || 0;

  function validateFullOrderForm() {
    const errs = {};
    if (!customerName.trim() || customerName.trim().length < 2) {
      errs.customerName = 'Customer name is required (at least 2 characters).';
    }
    if (!customerPhone.trim() || customerPhone.trim().replace(/\D/g, '').length < 6) {
      errs.customerPhone = 'Valid mobile number is required.';
    }
    if (customerEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim())) {
      errs.customerEmail = 'Enter a valid email address.';
    }
    if (!eventType.trim() || eventType.trim().length < 2) {
      errs.eventType = 'Event type is required.';
    }
    if (!eventDate || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
      errs.eventDate = 'Select an event date (YYYY-MM-DD).';
    }
    if (!eventTime.trim()) {
      errs.eventTime = 'Event start time is required.';
    }
    if (!eventLocation.trim() || eventLocation.trim().length < 2) {
      errs.eventLocation = 'Event venue is required.';
    }
    if (!Number.isInteger(numericGuests) || numericGuests < minGuests) {
      errs.guestCount = `Minimum ${minGuests} guests required for ${activePkg?.name || 'package'}.`;
    }
    setOrderFormErrors(errs);
    return Object.keys(errs).length === 0;
  }

  function handleOpenOrderReview() {
    setSubmitOrderError('');
    if (!validateFullOrderForm()) {
      return;
    }
    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `ord-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    }
    setReviewModalOpen(true);
  }

  async function handleConfirmSubmitOrder() {
    if (submittingOrder) return;
    setSubmittingOrder(true);
    setSubmitOrderError('');
    try {
      const receipt = await publicApi.submitOrder({
        packageId: selectedPkgId,
        guestCount: Number(guestCount),
        addedMenuItemIds: addedMenuIds,
        removedDefaultItemIds: removedDefaultIds,
        replacements,
        customerName: customerName.trim(),
        phone: customerPhone.trim(),
        email: customerEmail.trim(),
        eventType: eventType.trim(),
        eventDate: eventDate.trim(),
        eventTime: eventTime.trim(),
        mealType,
        venue: eventLocation.trim(),
        dietaryRequirements: dietaryRequirements.trim(),
        specialInstructions: specialInstructions.trim(),
        idempotencyKey: idempotencyKeyRef.current,
      });
      setSubmittedOrderReceipt(receipt);
      setReviewModalOpen(false);
      idempotencyKeyRef.current = '';
    } catch (err) {
      setSubmitOrderError(err?.message || 'Unable to submit catering enquiry right now.');
    } finally {
      setSubmittingOrder(false);
    }
  }

  function buildSummaryText() {
    const selectedList =
      quoteData?.selectedItems?.map((d) => d.name).join(', ') || 'Default package menu';
    return [
      savedQuotation
        ? `Quotation Receipt #${savedQuotation.orderNumber} (Validated)`
        : `Catering Menu Estimate — ${business?.name || 'CaterFlow Catering'}`,
      `Package: ${quoteData?.packageName || activePkg?.name || 'Custom'} (${formatCurrency(
        breakdown?.basePricePerPlate || 0
      )}/plate base)`,
      `Guests: ${breakdown?.guestCount || numericGuests}`,
      eventDate ? `Preferred Date: ${eventDate}` : null,
      eventLocation ? `Location / Venue: ${eventLocation}` : null,
      `Selected Dishes (${quoteData?.selectedItems?.length || 0}): ${selectedList}`,
      `Base Rate: ${formatCurrency(breakdown?.basePricePerPlate || 0)} / plate`,
      `Added Items: +${formatCurrency(breakdown?.addedItemsChargePerPlate || 0)} / plate`,
      `Removed Credits: -${formatCurrency(breakdown?.removedItemsCreditPerPlate || 0)} / plate`,
      `Replacement Adjustment: ${formatSignedDelta(breakdown?.replacementNetPerPlate || 0)}`,
      `Final Price Per Plate: ${formatCurrency(breakdown?.finalPricePerPlate || 0)}`,
      `Estimated Subtotal: ${formatCurrency(breakdown?.finalEstimatedAmount || 0)}`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  async function handleCopySummary() {
    try {
      await navigator.clipboard.writeText(buildSummaryText());
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard unsupported in headless fallback
    }
  }

  return (
    <section className="cp-section">
      <div className="cp-container">
        <div className="cp-section__head">
          <div>
            <div className="cp-eyebrow">Interactive Menu Configurator</div>
            <h1 className="cp-h1">Customize Your Menu &amp; Live Pricing</h1>
            <p className="cp-lead">
              Select a package, swap or remove optional courses, add gourmet specialties, and view
              server-validated per-plate pricing in real time.
            </p>
          </div>
          <Button variant="outline" onClick={() => navigate('/customer/packages')}>
            Compare All Packages
          </Button>
        </div>

        {error ? (
          <ErrorState message={error} onRetry={loadInitialData} />
        ) : loading ? (
          <div className="cp-grid-2">
            <div className="cp-skeleton" />
            <div className="cp-skeleton" />
          </div>
        ) : packages.length === 0 ? (
          <EmptyState
            icon={UtensilsCrossed}
            title="No packages configured yet"
            description="Please check back once catering packages are published by the team."
          />
        ) : (
          <div className="cp-order-grid">
            <div className="cf-stack" style={{ gap: 'var(--space-6)' }}>
              {/* Step 1: Select Package */}
              <div
                style={{
                  background: 'var(--color-bg-surface)',
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-xl)',
                  padding: 'var(--space-5)',
                }}
              >
                <h2 style={{ margin: '0 0 var(--space-4)', fontSize: 'var(--text-lg)' }}>
                  1. Choose a Base Package
                </h2>
                <div className="cp-grid-2">
                  {packages.map((pkg) => {
                    const active = String(pkg.id) === String(selectedPkgId);
                    return (
                      <button
                        key={pkg.id}
                        type="button"
                        onClick={() => handleSelectPackage(pkg)}
                        style={{
                          textAlign: 'left',
                          padding: 'var(--space-3)',
                          borderRadius: 'var(--radius-lg)',
                          border: active
                            ? '2px solid var(--color-primary)'
                            : '1px solid var(--color-border)',
                          background: active ? 'var(--color-primary-soft)' : '#ffffff',
                          cursor: 'pointer',
                          display: 'flex',
                          gap: 12,
                          alignItems: 'center',
                        }}
                      >
                        <div style={{ width: 72, height: 54, flexShrink: 0, borderRadius: 8, overflow: 'hidden' }}>
                          <FoodImage src={pkg.imageUrl} alt={pkg.name} kind="package" aspectRatio="4 / 3" />
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="cf-row-wrap" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
                            <DietaryIndicator dietaryType={pkg.dietaryType} />
                            <span style={{ fontWeight: 700, color: 'var(--color-secondary)', fontSize: 'var(--text-sm)' }}>
                              {formatCurrency(pkg.basePricePerPlate)} / plate
                            </span>
                          </div>
                          <div style={{ fontWeight: 700, fontSize: 'var(--text-md)' }}>{pkg.name}</div>
                          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', marginTop: 2 }}>
                            Min {pkg.minimumGuestCount || 1} guests • {pkg.defaultItemsCount || 0} included dishes
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Step 2: Customer & Event Details */}
              <div
                style={{
                  background: 'var(--color-bg-surface)',
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-xl)',
                  padding: 'var(--space-5)',
                }}
              >
                <h2 style={{ margin: '0 0 var(--space-4)', fontSize: 'var(--text-lg)' }}>
                  2. Customer &amp; Event Details
                </h2>
                <div className="cf-form-grid">
                  <FormField
                    id="cust-name"
                    label="Full Name"
                    required
                    error={orderFormErrors.customerName}
                  >
                    <Input
                      id="cust-name"
                      value={customerName}
                      error={Boolean(orderFormErrors.customerName)}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="e.g., Ananya Sharma"
                    />
                  </FormField>
                  <FormField
                    id="cust-phone"
                    label="Mobile Number"
                    required
                    error={orderFormErrors.customerPhone}
                  >
                    <Input
                      id="cust-phone"
                      value={customerPhone}
                      error={Boolean(orderFormErrors.customerPhone)}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="e.g., +91 98480 12345"
                    />
                  </FormField>
                  <FormField
                    id="cust-email"
                    label="Email Address (Optional)"
                    error={orderFormErrors.customerEmail}
                  >
                    <Input
                      id="cust-email"
                      type="email"
                      value={customerEmail}
                      error={Boolean(orderFormErrors.customerEmail)}
                      onChange={(e) => setCustomerEmail(e.target.value)}
                      placeholder="e.g., ananya@example.com"
                    />
                  </FormField>
                  <FormField
                    id="cust-event-type"
                    label="Event Type"
                    required
                    error={orderFormErrors.eventType}
                  >
                    <Input
                      id="cust-event-type"
                      value={eventType}
                      error={Boolean(orderFormErrors.eventType)}
                      onChange={(e) => setEventType(e.target.value)}
                      placeholder="Wedding Reception, Engagement, Corporate Lunch"
                    />
                  </FormField>
                  <FormField
                    id="cust-guests"
                    label="Number of Guests"
                    required
                    hint={activePkg ? `Minimum ${minGuests} guests for ${activePkg.name}` : ''}
                    error={
                      orderFormErrors.guestCount ||
                      (numericGuests > 0 && numericGuests < minGuests
                        ? `Minimum ${minGuests} guests required for ${activePkg?.name}`
                        : '')
                    }
                  >
                    <Input
                      id="cust-guests"
                      type="number"
                      min="1"
                      value={guestCount}
                      onChange={(e) => setGuestCount(e.target.value)}
                    />
                  </FormField>
                  <FormField
                    id="cust-date"
                    label="Event Date"
                    required
                    error={orderFormErrors.eventDate}
                  >
                    <Input
                      id="cust-date"
                      type="date"
                      value={eventDate}
                      error={Boolean(orderFormErrors.eventDate)}
                      onChange={(e) => setEventDate(e.target.value)}
                    />
                  </FormField>
                  <FormField
                    id="cust-time"
                    label="Event Start Time"
                    required
                    error={orderFormErrors.eventTime}
                  >
                    <Input
                      id="cust-time"
                      type="time"
                      value={eventTime}
                      error={Boolean(orderFormErrors.eventTime)}
                      onChange={(e) => setEventTime(e.target.value)}
                    />
                  </FormField>
                  <FormField id="cust-meal" label="Meal Service">
                    <Select
                      id="cust-meal"
                      value={mealType}
                      onChange={(e) => setMealType(e.target.value)}
                    >
                      <option value="Breakfast">Breakfast</option>
                      <option value="Lunch">Lunch</option>
                      <option value="Dinner">Dinner</option>
                      <option value="Snacks / High Tea">Snacks / High Tea</option>
                    </Select>
                  </FormField>
                  <FormField
                    id="cust-venue"
                    label="Event Venue / Address"
                    required
                    error={orderFormErrors.eventLocation}
                  >
                    <Input
                      id="cust-venue"
                      value={eventLocation}
                      error={Boolean(orderFormErrors.eventLocation)}
                      onChange={(e) => setEventLocation(e.target.value)}
                      placeholder="e.g., River Bay Lawn, Rajahmundry"
                    />
                  </FormField>
                </div>
                <div className="cf-form-grid" style={{ marginTop: 'var(--space-3)' }}>
                  <FormField id="cust-dietary" label="Dietary Notes (Optional)">
                    <Input
                      id="cust-dietary"
                      value={dietaryRequirements}
                      onChange={(e) => setDietaryRequirements(e.target.value)}
                      placeholder="e.g., Pure Veg counters separate, No peanuts"
                    />
                  </FormField>
                  <FormField id="cust-instructions" label="Special Instructions (Optional)">
                    <Textarea
                      id="cust-instructions"
                      rows={2}
                      value={specialInstructions}
                      onChange={(e) => setSpecialInstructions(e.target.value)}
                      placeholder="Serving style, live counters, VIP table timing..."
                    />
                  </FormField>
                </div>
              </div>

              {/* Step 3: Default Package Menu (Keep / Replace / Remove Optional) */}
              <div
                style={{
                  background: 'var(--color-bg-surface)',
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-xl)',
                  padding: 'var(--space-5)',
                }}
              >
                <div
                  className="cf-row-wrap"
                  style={{ justifyContent: 'space-between', marginBottom: 'var(--space-4)' }}
                >
                  <div>
                    <h2 style={{ margin: 0, fontSize: 'var(--text-lg)' }}>
                      3. Default Package Menu ({pkgConfig?.defaultItems?.length || 0} dishes)
                    </h2>
                    <p
                      style={{
                        margin: '4px 0 0',
                        fontSize: 'var(--text-xs)',
                        color: 'var(--color-text-muted)',
                      }}
                    >
                      Required core dishes stay included; optional dishes can be swapped for an
                      alternative or removed for a per-plate credit.
                    </p>
                  </div>
                  {(removedDefaultIds.length > 0 ||
                    addedMenuIds.length > 0 ||
                    replacements.length > 0) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      leftIcon={<RotateCcw size={14} />}
                      onClick={handleResetCustomization}
                    >
                      Reset to Default
                    </Button>
                  )}
                </div>

                {configLoading ? (
                  <div className="cp-skeleton" style={{ minHeight: 160 }} />
                ) : (pkgConfig?.defaultItems || []).length === 0 ? (
                  <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--color-text-muted)' }}>
                    This package starts minimal — pick dishes from Section 4 below.
                  </p>
                ) : (
                  <div className="cf-stack" style={{ gap: 'var(--space-3)' }}>
                    {pkgConfig.defaultItems.map((item) => {
                      const isRemoved = removedDefaultIds.includes(item.menuItemId);
                      const replacedById = replacementSourceMap.get(item.menuItemId) || '';
                      const replacedAlt = (item.replacementOptions || []).find(
                        (opt) => opt.menuItemId === replacedById
                      );

                      return (
                        <div
                          key={item.menuItemId}
                          style={{
                            border: isRemoved
                              ? '1px dashed var(--color-border-strong)'
                              : replacedById
                                ? '1.5px solid var(--color-info)'
                                : '1px solid var(--color-border)',
                            borderRadius: 'var(--radius-lg)',
                            padding: 'var(--space-3)',
                            background: isRemoved
                              ? '#f9f8f6'
                              : replacedById
                                ? '#f0f9ff'
                                : '#ffffff',
                            opacity: isRemoved ? 0.78 : 1,
                          }}
                        >
                          <div
                            className="cf-row-wrap"
                            style={{ justifyContent: 'space-between', gap: 10 }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: '1 1 240px', minWidth: 0 }}>
                              <FoodImage
                                src={replacedAlt?.imageUrl || item.imageUrl}
                                alt={replacedAlt ? replacedAlt.name : item.name}
                                kind="dish"
                                compact
                              />
                              <div style={{ minWidth: 0 }}>
                                <div className="cf-row-wrap" style={{ gap: 8 }}>
                                  <DietaryIndicator isVegetarian={item.isVegetarian} showLabel={false} />
                                  <strong
                                    style={{
                                      textDecoration: isRemoved || replacedById ? 'line-through' : 'none',
                                      color:
                                        isRemoved || replacedById
                                          ? 'var(--color-text-muted)'
                                          : 'var(--color-text-primary)',
                                    }}
                                  >
                                    {item.name}
                                  </strong>
                                  <Badge variant="neutral">{item.category}</Badge>
                                {item.isMandatory ? (
                                  <Badge variant="success">
                                    <Lock size={11} /> Mandatory Included
                                  </Badge>
                                ) : (
                                  <Badge variant="info">
                                    {item.removalCreditPerPlate > 0
                                      ? `Optional (-${formatCurrency(item.removalCreditPerPlate)} if removed)`
                                      : 'Optional Included'}
                                  </Badge>
                                )}
                              </div>
                              {replacedAlt && (
                                <div
                                  style={{
                                    marginTop: 6,
                                    fontSize: 'var(--text-xs)',
                                    fontWeight: 600,
                                    color: 'var(--color-info)',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 6,
                                  }}
                                >
                                  <ArrowLeftRight size={13} />
                                  Replaced with: {replacedAlt.name} (
                                  {formatSignedDelta(replacedAlt.netDifferencePerPlate)})
                                </div>
                              )}
                              </div>
                            </div>

                            {!item.isMandatory && (
                              <div className="cf-row-wrap" style={{ gap: 8, alignItems: 'center' }}>
                                {(item.replacementOptions || []).length > 0 && !isRemoved && (
                                  <Select
                                    aria-label={`Replace ${item.name}`}
                                    value={replacedById}
                                    onChange={(e) => handleReplaceDefault(item, e.target.value)}
                                    style={{ minWidth: 210, fontSize: 'var(--text-xs)' }}
                                  >
                                    <option value="">Keep: {item.name}</option>
                                    {item.replacementOptions.map((opt) => (
                                      <option
                                        key={opt.menuItemId}
                                        value={opt.menuItemId}
                                        disabled={addedMenuIds.includes(opt.menuItemId)}
                                      >
                                        Replace → {opt.name} ({formatSignedDelta(opt.netDifferencePerPlate)})
                                      </option>
                                    ))}
                                  </Select>
                                )}

                                <Button
                                  variant={isRemoved ? 'outline' : 'ghost'}
                                  size="sm"
                                  leftIcon={
                                    isRemoved ? <RotateCcw size={14} /> : <MinusCircle size={14} />
                                  }
                                  onClick={() => handleToggleRemoveDefault(item)}
                                >
                                  {isRemoved ? 'Restore' : 'Remove'}
                                </Button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Step 4: Add Extra Dishes from Eligible Catalogue */}
              <div
                style={{
                  background: 'var(--color-bg-surface)',
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-xl)',
                  padding: 'var(--space-5)',
                }}
              >
                <div style={{ marginBottom: 'var(--space-4)' }}>
                  <h2 style={{ margin: 0, fontSize: 'var(--text-lg)' }}>
                    4. Add Extra Dishes ({addedMenuIds.length} added)
                  </h2>
                  <p
                    style={{
                      margin: '4px 0 0',
                      fontSize: 'var(--text-xs)',
                      color: 'var(--color-text-muted)',
                    }}
                  >
                    {activePkg?.dietaryType === 'veg'
                      ? `Pure Vegetarian dishes eligible for ${activePkg.name}. Non-Veg items are automatically blocked on Pure Veg packages.`
                      : `Eligible Veg & Non-Veg specialties for ${activePkg?.name || 'this package'}.`}
                  </p>
                </div>

                {(pkgConfig?.availableAdditions || []).length === 0 ? (
                  <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--color-text-muted)' }}>
                    All eligible dishes for this package are already in your default spread.
                  </p>
                ) : (
                  <div className="cp-grid-2">
                    {pkgConfig.availableAdditions.map((dish) => {
                      const isAdded = addedMenuIds.includes(dish.menuItemId);
                      const usedAsReplacement = replacementTargetIds.has(dish.menuItemId);
                      return (
                        <div
                          key={dish.menuItemId}
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'space-between',
                            gap: 10,
                            padding: 'var(--space-3)',
                            borderRadius: 'var(--radius-md)',
                            border: isAdded
                              ? '1.5px solid var(--color-primary)'
                              : '1px solid var(--color-border)',
                            background: isAdded
                              ? 'var(--color-primary-soft)'
                              : usedAsReplacement
                                ? '#f0f9ff'
                                : '#ffffff',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <FoodImage src={dish.imageUrl} alt={dish.name} kind="dish" compact />
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div
                                className="cf-row-wrap"
                                style={{ justifyContent: 'space-between', gap: 6 }}
                              >
                                <span style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>
                                  {dish.name}
                                </span>
                                <DietaryIndicator isVegetarian={dish.isVegetarian} showLabel={false} />
                              </div>
                              <div
                                style={{
                                  fontSize: 'var(--text-xs)',
                                  color: 'var(--color-text-muted)',
                                  marginTop: 4,
                                }}
                              >
                                {dish.category} •{' '}
                                <strong style={{ color: 'var(--color-secondary)' }}>
                                  {dish.effectivePricePerPlate > 0
                                    ? `+${formatCurrency(dish.effectivePricePerPlate)} / plate`
                                    : 'Included upgrade (₹0)'}
                                </strong>
                              </div>
                            </div>
                          </div>

                          <div className="cf-row-wrap" style={{ justifyContent: 'flex-end' }}>
                            {usedAsReplacement ? (
                              <Badge variant="info">Selected via Replacement</Badge>
                            ) : (
                              <Button
                                variant={isAdded ? 'primary' : 'outline'}
                                size="sm"
                                leftIcon={
                                  isAdded ? <Check size={14} /> : <PlusCircle size={14} />
                                }
                                onClick={() => handleToggleAddExtra(dish.menuItemId)}
                              >
                                {isAdded ? 'Added' : 'Add to Menu'}
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Sticky Authoritative Backend Price Breakdown & Save Quotation */}
            <aside className="cp-sticky-summary" aria-label="Live authoritative price breakdown">
              <div className="cf-row-wrap" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                <div className="cp-eyebrow" style={{ marginBottom: 0 }}>
                  {savedQuotation ? (
                    <>
                      <CheckCircle2 size={13} /> Saved Quotation Snapshot
                    </>
                  ) : (
                    <>
                      <Sparkles size={13} /> Live Price Estimate
                    </>
                  )}
                </div>
                {quoteLoading && (
                  <span
                    style={{
                      fontSize: 'var(--text-xs)',
                      color: 'var(--color-text-muted)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                    }}
                  >
                    <RefreshCw size={12} /> Syncing...
                  </span>
                )}
              </div>

              <h2 style={{ margin: '0 0 4px', fontSize: 'var(--text-xl)' }}>
                {quoteData?.packageName || activePkg?.name || 'Select a Package'}
              </h2>
              <div style={{ marginBottom: 'var(--space-3)' }}>
                {savedQuotation ? (
                  <Badge variant="success">
                    Quotation #{savedQuotation.orderNumber} (Price Protected)
                  </Badge>
                ) : (
                  <Badge variant="warning">Estimate until validated &amp; saved</Badge>
                )}
              </div>

              {validationError && (
                <div
                  role="alert"
                  style={{
                    padding: 'var(--space-3)',
                    marginBottom: 'var(--space-3)',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--color-danger-bg)',
                    border: '1px solid var(--color-danger-border)',
                    color: 'var(--color-danger)',
                    fontSize: 'var(--text-xs)',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 8,
                  }}
                >
                  <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>{validationError}</span>
                </div>
              )}

              <div
                className="cf-stack"
                style={{
                  gap: 'var(--space-2)',
                  paddingBottom: 'var(--space-4)',
                  borderBottom: '1px solid var(--color-border)',
                  fontSize: 'var(--text-sm)',
                }}
              >
                <BreakdownRow
                  label="Base Price / Plate"
                  value={formatCurrency(breakdown?.basePricePerPlate || 0)}
                />
                {Number(breakdown?.includedAdjustmentsPerPlate || 0) !== 0 && (
                  <BreakdownRow
                    label="Included Upgrades"
                    value={formatSignedDelta(breakdown.includedAdjustmentsPerPlate)}
                  />
                )}
                <BreakdownRow
                  label={`Added Extra Dishes (${addedMenuIds.length})`}
                  value={`+${formatCurrency(breakdown?.addedItemsChargePerPlate || 0)} / plate`}
                  tone={Number(breakdown?.addedItemsChargePerPlate || 0) > 0 ? 'warning' : 'normal'}
                />
                <BreakdownRow
                  label={`Removed Item Credits (${removedDefaultIds.length})`}
                  value={`-${formatCurrency(breakdown?.removedItemsCreditPerPlate || 0)} / plate`}
                  tone={Number(breakdown?.removedItemsCreditPerPlate || 0) > 0 ? 'success' : 'normal'}
                />
                {replacements.length > 0 && (
                  <BreakdownRow
                    label={`Dish Replacements (${replacements.length})`}
                    value={formatSignedDelta(breakdown?.replacementNetPerPlate || 0)}
                  />
                )}
                <BreakdownRow
                  label="Net Customization Adjustment"
                  value={formatSignedDelta(breakdown?.netAdjustmentPerPlate || 0)}
                />
                <div
                  className="cf-row-wrap"
                  style={{
                    justifyContent: 'space-between',
                    paddingTop: 6,
                    borderTop: '1px dashed var(--color-border)',
                  }}
                >
                  <strong>Final Price Per Plate</strong>
                  <Badge variant="success">
                    {formatCurrency(breakdown?.finalPricePerPlate || 0)} / plate
                  </Badge>
                </div>
                <BreakdownRow
                  label="Guest Headcount"
                  value={`${breakdown?.guestCount || numericGuests} guests`}
                />
                <BreakdownRow
                  label="Price Before Discount"
                  value={formatCurrency(breakdown?.originalSubtotal ?? breakdown?.subtotal ?? 0)}
                />
                {Number(breakdown?.discountAmount || 0) > 0 ? (
                  <>
                    <BreakdownRow
                      label={`Applied Rule (${
                        breakdown?.appliedDiscountRule?.name || 'Bulk Discount'
                      })`}
                      value={
                        breakdown?.discountType === 'percentage'
                          ? `${breakdown.discountValue}%`
                          : `${formatCurrency(breakdown.discountValue)} off`
                      }
                      tone="success"
                    />
                    <BreakdownRow
                      label="Amount Saved (Bulk Discount)"
                      value={`-${formatCurrency(breakdown.discountAmount)}`}
                      tone="success"
                    />
                  </>
                ) : (
                  <BreakdownRow
                    label="Bulk Discount"
                    value="₹0 (No threshold matched)"
                  />
                )}
              </div>

              {discountTiers.length > 0 && (
                <div
                  style={{
                    marginTop: 'var(--space-3)',
                    padding: 'var(--space-2) var(--space-3)',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--color-bg-subtle)',
                    fontSize: 'var(--text-xs)',
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  <strong>Available Bulk Guest Tiers:</strong>{' '}
                  {discountTiers
                    .map(
                      (t) =>
                        `${t.maxGuests != null ? `${t.minGuests}–${t.maxGuests}` : `${t.minGuests}+`} guests (${
                          t.discountType === 'percentage'
                            ? `${t.discountValue}%`
                            : formatCurrency(t.discountValue)
                        })`
                    )
                    .join(' • ')}
                </div>
              )}

              <div style={{ padding: 'var(--space-4) 0' }}>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                  {savedQuotation ? 'Locked Final Quotation Total' : 'Final Estimated Amount'}
                </div>
                <div className="cp-price" style={{ fontSize: 'var(--text-3xl)', marginTop: 2 }}>
                  {formatCurrency(breakdown?.finalEstimatedAmount ?? breakdown?.subtotal ?? 0)}
                </div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', marginTop: 4 }}>
                  {quoteData?.counts?.totalSelected ?? 0} total dishes (
                  {quoteData?.counts?.vegCount ?? 0} Veg,{' '}
                  {quoteData?.counts?.nonVegCount ?? 0} Non-Veg)
                </div>
              </div>

              <div className="cf-stack" style={{ gap: 'var(--space-2)', marginBottom: 'var(--space-3)' }}>
                <Button
                  variant="primary"
                  size="lg"
                  disabled={Boolean(validationError) || quoteLoading}
                  onClick={handleOpenOrderReview}
                >
                  Review &amp; Submit Order Enquiry
                </Button>
                {Object.keys(orderFormErrors).length > 0 && (
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-danger)' }}>
                    Please complete all required Customer &amp; Event fields in Step 2 before
                    reviewing.
                  </div>
                )}
              </div>

              {submittedOrderReceipt && (
                <div
                  role="status"
                  style={{
                    padding: 'var(--space-4)',
                    borderRadius: 'var(--radius-lg)',
                    background: 'var(--color-success-bg)',
                    border: '1px solid var(--color-success-border)',
                    marginBottom: 'var(--space-3)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    fontSize: 'var(--text-xs)',
                  }}
                >
                  <strong style={{ fontSize: 'var(--text-sm)', color: 'var(--color-success)' }}>
                    Order Enquiry Submitted: {submittedOrderReceipt.orderNumber}
                  </strong>
                  <div>
                    Status: <strong>{submittedOrderReceipt.orderStatus}</strong> • Estimated Quote:{' '}
                    <strong>{formatCurrency(submittedOrderReceipt.quotation)}</strong>
                  </div>
                  <div style={{ color: 'var(--color-text-secondary)' }}>
                    {submittedOrderReceipt.notificationDelivery?.message}
                  </div>
                  <div className="cf-row-wrap" style={{ gap: 8, marginTop: 4 }}>
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => navigate(submittedOrderReceipt.trackingPath)}
                    >
                      Track Order Live
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        try {
                          const url = `${window.location.origin}${submittedOrderReceipt.trackingPath}`;
                          await navigator.clipboard.writeText(url);
                          setCopiedTrackLink(true);
                          setTimeout(() => setCopiedTrackLink(false), 2500);
                        } catch {
                          // fallback noop
                        }
                      }}
                    >
                      {copiedTrackLink ? 'Tracking Link Copied' : 'Copy Tracking Link'}
                    </Button>
                  </div>
                </div>
              )}

              {/* Save Historical Quotation Snapshot Form */}
              <form
                onSubmit={handleSaveQuotation}
                className="cf-stack"
                style={{
                  gap: 'var(--space-3)',
                  padding: 'var(--space-4)',
                  borderRadius: 'var(--radius-lg)',
                  background: 'var(--color-bg-subtle)',
                  border: '1px solid var(--color-border)',
                  marginBottom: 'var(--space-3)',
                }}
              >
                <div style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>
                  Validate &amp; Save Official Quotation
                </div>
                <FormField id="q-name" label="Your Name" required>
                  <Input
                    id="q-name"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="e.g., Meera Krishnan"
                  />
                </FormField>
                <FormField id="q-phone" label="Phone Number" required>
                  <Input
                    id="q-phone"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="e.g., +91 98480 12345"
                  />
                </FormField>
                <FormField id="q-type" label="Occasion / Event Type">
                  <Input
                    id="q-type"
                    value={eventType}
                    onChange={(e) => setEventType(e.target.value)}
                    placeholder="Wedding, Reception, Corporate Lunch"
                  />
                </FormField>
                {saveError && (
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-danger)' }}>
                    {saveError}
                  </div>
                )}
                {savedQuotation && (
                  <div
                    style={{
                      padding: 'var(--space-2)',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--color-success-bg)',
                      color: 'var(--color-success)',
                      fontSize: 'var(--text-xs)',
                    }}
                  >
                    Saved quotation <strong>{savedQuotation.orderNumber}</strong> for{' '}
                    {formatCurrency(savedQuotation.quotation)}. Future catalogue edits will not
                    alter this snapshot.
                  </div>
                )}
                <Button
                  type="submit"
                  variant="primary"
                  loading={savingQuote}
                  disabled={Boolean(validationError) || quoteLoading}
                >
                  Validate &amp; Save Quotation
                </Button>
              </form>

              <div className="cf-stack" style={{ gap: 'var(--space-2)' }}>
                <Button
                  variant="outline"
                  onClick={handleCopySummary}
                  leftIcon={copied ? <Check size={15} /> : <Copy size={15} />}
                >
                  {copied ? 'Breakdown Copied to Clipboard' : 'Copy Price Breakdown Brief'}
                </Button>

                {business?.phone && (
                  <a href={`tel:${business.phone}`} style={{ textDecoration: 'none' }}>
                    <Button
                      variant="ghost"
                      style={{ width: '100%' }}
                      leftIcon={<PhoneCall size={15} />}
                    >
                      Call Venue Desk: {business.phone}
                    </Button>
                  </a>
                )}

                {business?.email && (
                  <a
                    href={`mailto:${business.email}?subject=${encodeURIComponent(
                      `Catering Quotation Request: ${activePkg?.name || 'Custom Menu'}`
                    )}&body=${encodeURIComponent(buildSummaryText())}`}
                    style={{ textDecoration: 'none' }}
                  >
                    <Button
                      variant="ghost"
                      style={{ width: '100%' }}
                      leftIcon={<Mail size={15} />}
                    >
                      Email Summary to Catering Team
                    </Button>
                  </a>
                )}
              </div>
            </aside>
          </div>
        )}
      </div>

      {/* Final Order Review & Explicit Confirmation Modal (Step 2 & 3 Requirement) */}
      <Modal
        isOpen={reviewModalOpen}
        onClose={() => !submittingOrder && setReviewModalOpen(false)}
        title="Final Order Review &amp; Confirmation"
        size="lg"
        footer={
          <>
            <Button
              variant="outline"
              disabled={submittingOrder}
              onClick={() => setReviewModalOpen(false)}
            >
              Back to Edit
            </Button>
            <Button
              variant="primary"
              loading={submittingOrder}
              onClick={handleConfirmSubmitOrder}
            >
              Confirm &amp; Submit Order Enquiry
            </Button>
          </>
        }
      >
        <div className="cf-stack" style={{ gap: 'var(--space-4)', fontSize: 'var(--text-sm)' }}>
          <div className="cf-detail-grid" style={{ gap: 12 }}>
            <div>
              <div className="cf-detail-item__label">Customer Details</div>
              <div className="cf-detail-item__value">
                {customerName} • {customerPhone}
                {customerEmail ? ` • ${customerEmail}` : ''}
              </div>
            </div>
            <div>
              <div className="cf-detail-item__label">Event Details</div>
              <div className="cf-detail-item__value">
                {eventType} on {eventDate} at {eventTime} ({mealType})
              </div>
            </div>
            <div>
              <div className="cf-detail-item__label">Venue &amp; Guest Count</div>
              <div className="cf-detail-item__value">
                {eventLocation} • {numericGuests} guests
              </div>
            </div>
            <div>
              <div className="cf-detail-item__label">Selected Package</div>
              <div className="cf-detail-item__value">
                {quoteData?.packageName || activePkg?.name} ({formatCurrency(breakdown?.basePricePerPlate || 0)}/plate)
              </div>
            </div>
          </div>

          {specialInstructions && (
            <div style={{ padding: 10, background: 'var(--color-bg-subtle)', borderRadius: 8 }}>
              <strong>Special Instructions:</strong> {specialInstructions}
            </div>
          )}

          <div>
            <strong>Selected Menu Dishes ({quoteData?.selectedItems?.length || 0}):</strong>
            <div className="cp-grid-2" style={{ marginTop: 8, gap: 8 }}>
              {(quoteData?.selectedItems || []).map((item) => (
                <div
                  key={item.menuItemId}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '6px 8px',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--color-border)',
                    background: 'var(--color-bg-surface)',
                    fontSize: 'var(--text-xs)',
                  }}
                >
                  <FoodImage src={item.imageUrl} alt={item.name} kind="dish" compact />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{item.name}</div>
                    <div style={{ color: 'var(--color-text-muted)' }}>
                      {item.pricingType === 'added_extra'
                        ? `Extra (+${formatCurrency(item.priceAdjustmentPerPlate)})`
                        : item.pricingType === 'replacement'
                          ? 'Replacement'
                          : 'Included'}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {(quoteData?.removedItems || []).length > 0 && (
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-secondary)' }}>
              <strong>Removed Optional Dishes:</strong>{' '}
              {quoteData.removedItems
                .map((r) => `${r.name} (-${formatCurrency(r.removalCreditPerPlate)}/plate)`)
                .join(', ')}
            </div>
          )}

          <div
            style={{
              padding: 'var(--space-3)',
              borderRadius: 'var(--radius-md)',
              background: 'var(--color-bg-subtle)',
              border: '1px solid var(--color-border)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <BreakdownRow
              label="Base Package Price / Plate"
              value={formatCurrency(breakdown?.basePricePerPlate || 0)}
            />
            <BreakdownRow
              label="Customization Adjustments / Plate"
              value={formatSignedDelta(breakdown?.netAdjustmentPerPlate || 0)}
            />
            <BreakdownRow
              label={`Subtotal (${breakdown?.guestCount || numericGuests} guests)`}
              value={formatCurrency(breakdown?.originalSubtotal ?? breakdown?.subtotal ?? 0)}
            />
            {Number(breakdown?.discountAmount || 0) > 0 && (
              <BreakdownRow
                label={`Bulk Discount (${breakdown?.appliedDiscountRule?.name || 'Active Tier'})`}
                value={`-${formatCurrency(breakdown.discountAmount)}`}
                tone="success"
              />
            )}
            <div
              className="cf-row-wrap"
              style={{
                justifyContent: 'space-between',
                paddingTop: 6,
                borderTop: '1px dashed var(--color-border)',
              }}
            >
              <strong>Final Estimated Total</strong>
              <strong style={{ fontSize: 'var(--text-lg)', color: 'var(--color-primary)' }}>
                {formatCurrency(breakdown?.finalEstimatedAmount ?? 0)}
              </strong>
            </div>
          </div>

          <p style={{ margin: 0, fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
            Submitting creates an <strong>Enquiry</strong> for review by the catering coordinator.
            It does not confirm or charge your booking automatically.
          </p>

          {submitOrderError && (
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-danger)' }}>
              {submitOrderError}
            </div>
          )}
        </div>
      </Modal>
    </section>
  );
}

function BreakdownRow({ label, value, tone = 'normal' }) {
  const color =
    tone === 'success'
      ? 'var(--color-success)'
      : tone === 'warning'
        ? 'var(--color-warning)'
        : 'var(--color-text-primary)';
  return (
    <div className="cf-row-wrap" style={{ justifyContent: 'space-between', gap: 8 }}>
      <span style={{ color: 'var(--color-text-secondary)' }}>{label}</span>
      <strong style={{ color }}>{value}</strong>
    </div>
  );
}
