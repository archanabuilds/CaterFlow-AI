import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Bell,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  MapPin,
  Search,
  ShieldCheck,
  UtensilsCrossed,
} from 'lucide-react';
import { publicApi } from '../../services/api';
import { formatCurrency, formatDate, formatLabel, getStatusBadgeVariant } from '../../utils/formatters';
import { Badge, Button, ErrorState, FoodImage, FormField, Input } from '../../components/ui';
import { DietaryIndicator } from '../../components/customer/DietaryIndicator';

export function CustomerTrackOrderPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialOrderNumber = searchParams.get('orderNumber') || '';
  const initialToken = searchParams.get('token') || '';

  const [orderNumberInput, setOrderNumberInput] = useState(initialOrderNumber);
  const [tokenInput, setTokenInput] = useState(initialToken);
  const [phoneInput, setPhoneInput] = useState('');

  const [receipt, setReceipt] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const performLookup = useCallback(async ({ orderNumber, token, phone }) => {
    if (!orderNumber.trim()) {
      setError('Enter your order reference number (e.g., ORD-2026-1234).');
      return;
    }
    if (!token.trim() && !phone.trim()) {
      setError('Enter your registered mobile number or open your secure tracking link.');
      return;
    }

    setLoading(true);
    setError('');
    try {
      const res = await publicApi.trackOrder({
        orderNumber: orderNumber.trim(),
        ...(token.trim() ? { token: token.trim() } : {}),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
      });
      setReceipt(res);
    } catch (err) {
      setReceipt(null);
      setError(err?.message || 'Unable to verify order tracking details.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialOrderNumber && initialToken) {
      performLookup({ orderNumber: initialOrderNumber, token: initialToken, phone: '' });
    }
  }, [initialOrderNumber, initialToken, performLookup]);

  function handleSubmit(e) {
    e.preventDefault();
    const nextParams = new URLSearchParams();
    if (orderNumberInput.trim()) nextParams.set('orderNumber', orderNumberInput.trim());
    if (tokenInput.trim()) nextParams.set('token', tokenInput.trim());
    setSearchParams(nextParams, { replace: true });
    performLookup({
      orderNumber: orderNumberInput,
      token: tokenInput,
      phone: phoneInput,
    });
  }

  const breakdown = receipt?.pricingSnapshot?.breakdown || null;
  const discountSnap = receipt?.appliedDiscountSnapshot || null;

  return (
    <section className="cp-section">
      <div className="cp-container">
        <div className="cp-section__head">
          <div>
            <div className="cp-eyebrow">
              <ShieldCheck size={14} /> Verified Order Status &amp; Quotation Tracker
            </div>
            <h1 className="cp-h1">Track Your Catering Order</h1>
            <p className="cp-lead">
              View live enquiry review updates, formal quotation status, customized dishes, and
              event schedule using your order reference plus secure tracking token or registered
              mobile number.
            </p>
          </div>
          <Link to="/customer/order">
            <Button variant="outline">Start Another Order</Button>
          </Link>
        </div>

        {/* Lookup Card */}
        <form
          onSubmit={handleSubmit}
          style={{
            background: 'var(--color-bg-surface)',
            border: '1px solid var(--color-border)',
            borderRadius: 'var(--radius-xl)',
            padding: 'var(--space-5)',
            marginBottom: 'var(--space-6)',
          }}
        >
          <div className="cf-form-grid">
            <FormField id="track-order-num" label="Order Reference Number" required>
              <Input
                id="track-order-num"
                value={orderNumberInput}
                onChange={(e) => setOrderNumberInput(e.target.value)}
                placeholder="e.g., ORD-2026-4812"
              />
            </FormField>
            <FormField
              id="track-phone"
              label="Registered Mobile Number"
              hint="Or use a secure tracking token link"
            >
              <Input
                id="track-phone"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="e.g., +91 98480 12345"
              />
            </FormField>
            <FormField id="track-token" label="Secure Tracking Token (Optional if phone used)">
              <Input
                id="track-token"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="Auto-filled from your tracking URL"
              />
            </FormField>
            <div style={{ display: 'flex', alignItems: 'flex-end' }}>
              <Button
                type="submit"
                variant="primary"
                loading={loading}
                leftIcon={<Search size={15} />}
              >
                Track Order
              </Button>
            </div>
          </div>
        </form>

        {error && (
          <div style={{ marginBottom: 'var(--space-6)' }}>
            <ErrorState
              title="Order Verification Failed"
              message={error}
              onRetry={() =>
                performLookup({
                  orderNumber: orderNumberInput,
                  token: tokenInput,
                  phone: phoneInput,
                })
              }
            />
          </div>
        )}

        {receipt && (
          <div className="cp-order-grid">
            <div className="cf-stack" style={{ gap: 'var(--space-5)' }}>
              {/* Status & Event Summary Card */}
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
                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                      Order Reference
                    </div>
                    <h2 style={{ margin: 0, fontSize: 'var(--text-2xl)' }}>
                      {receipt.orderNumber}
                    </h2>
                  </div>
                  <div className="cf-row-wrap" style={{ gap: 8 }}>
                    <Badge variant={getStatusBadgeVariant(receipt.orderStatus)} dot>
                      Status: {receipt.orderStatus}
                    </Badge>
                    {receipt.enquiryStatus && receipt.enquiryStatus !== 'none' && (
                      <Badge variant="info">{formatLabel(receipt.enquiryStatus)}</Badge>
                    )}
                  </div>
                </div>

                {receipt.orderStatus === 'Cancelled' && receipt.cancellationReason && (
                  <div
                    style={{
                      padding: 'var(--space-3)',
                      borderRadius: 'var(--radius-md)',
                      background: 'var(--color-danger-bg)',
                      color: 'var(--color-danger)',
                      fontSize: 'var(--text-sm)',
                      marginBottom: 'var(--space-4)',
                    }}
                  >
                    <strong>Enquiry Declined / Cancelled:</strong> {receipt.cancellationReason}
                  </div>
                )}

                <div className="cf-detail-grid" style={{ gap: 'var(--space-4)' }}>
                  <div>
                    <div className="cf-detail-item__label">Customer</div>
                    <div className="cf-detail-item__value">
                      {receipt.customerName} ({receipt.maskedPhone})
                    </div>
                  </div>
                  <div>
                    <div className="cf-detail-item__label">Event &amp; Package</div>
                    <div className="cf-detail-item__value">
                      {receipt.eventType} • {receipt.packageName || 'Custom Selection'}
                    </div>
                  </div>
                  <div>
                    <div className="cf-detail-item__label">
                      <CalendarDays size={12} /> Date &amp; Start Time
                    </div>
                    <div className="cf-detail-item__value">
                      {formatDate(receipt.eventDate)} at {receipt.eventTime}
                    </div>
                  </div>
                  <div>
                    <div className="cf-detail-item__label">
                      <MapPin size={12} /> Venue &amp; Headcount
                    </div>
                    <div className="cf-detail-item__value">
                      {receipt.venue} ({receipt.guestCount} guests • {receipt.mealType})
                    </div>
                  </div>
                </div>

                {receipt.specialInstructions && (
                  <div style={{ marginTop: 'var(--space-4)', fontSize: 'var(--text-sm)' }}>
                    <strong>Special Instructions:</strong> {receipt.specialInstructions}
                  </div>
                )}
              </div>

              {/* Customized Menu Card */}
              <div
                style={{
                  background: 'var(--color-bg-surface)',
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-xl)',
                  padding: 'var(--space-5)',
                }}
              >
                <div className="cf-row-wrap" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
                  <h3 style={{ margin: 0, fontSize: 'var(--text-lg)' }}>
                    <UtensilsCrossed size={16} /> Selected Dishes ({receipt.selectedMenu?.length || 0})
                  </h3>
                </div>
                <div className="cp-grid-2">
                  {(receipt.selectedMenu || []).map((dish, idx) => (
                    <div
                      key={`${dish.menuItemId || dish.name}-${idx}`}
                      style={{
                        border: '1px solid var(--color-border)',
                        borderRadius: 'var(--radius-md)',
                        padding: 'var(--space-2) var(--space-3)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 10,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                        <FoodImage src={dish.imageUrl} alt={dish.name} kind="dish" compact />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{dish.name}</div>
                          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                            {dish.category || 'Course'}{' '}
                            {dish.pricingType === 'added_extra'
                              ? `• Extra (+${formatCurrency(dish.priceAdjustmentPerPlate || 0)}/plate)`
                              : dish.pricingType === 'replacement'
                                ? '• Replacement'
                                : '• Package Included'}
                          </div>
                        </div>
                      </div>
                      {dish.isVegetarian !== undefined && (
                        <DietaryIndicator isVegetarian={dish.isVegetarian} showLabel={false} />
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* In-App Notifications & Status Timeline */}
              <div
                style={{
                  background: 'var(--color-bg-surface)',
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-xl)',
                  padding: 'var(--space-5)',
                }}
              >
                <h3 style={{ margin: '0 0 12px', fontSize: 'var(--text-lg)', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Bell size={16} /> Order &amp; Quotation Updates
                </h3>
                <div
                  style={{
                    padding: 'var(--space-2) var(--space-3)',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--color-info-bg)',
                    color: 'var(--color-info)',
                    fontSize: 'var(--text-xs)',
                    marginBottom: 'var(--space-4)',
                  }}
                >
                  {receipt.notificationDelivery?.message}
                </div>
                <div className="cf-stack" style={{ gap: 'var(--space-3)' }}>
                  {(receipt.customerUpdates || [])
                    .slice()
                    .reverse()
                    .map((upd) => (
                      <div
                        key={upd.id}
                        style={{
                          padding: 'var(--space-3)',
                          borderRadius: 'var(--radius-md)',
                          border: '1px solid var(--color-border)',
                          background: 'var(--color-bg-subtle)',
                        }}
                      >
                        <div className="cf-row-wrap" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
                          <strong style={{ fontSize: 'var(--text-sm)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <CheckCircle2 size={14} color="var(--color-primary)" />
                            {upd.title}
                          </strong>
                          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                            {formatDate(upd.createdAt)}
                          </span>
                        </div>
                        <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--color-text-secondary)' }}>
                          {upd.message}
                        </p>
                      </div>
                    ))}
                </div>
              </div>
            </div>

            {/* Sticky Price & Quotation Receipt Panel */}
            <aside className="cp-sticky-summary" aria-label="Order quotation summary">
              <div className="cp-eyebrow">
                <ClipboardCheck size={13} /> Authoritative Order Receipt
              </div>
              <h2 style={{ margin: '0 0 var(--space-3)', fontSize: 'var(--text-xl)' }}>
                {receipt.orderStatus === 'Enquiry'
                  ? 'Submitted Estimate (Pending Quote)'
                  : `Order Status: ${receipt.orderStatus}`}
              </h2>

              <div className="cf-stack" style={{ gap: 8, fontSize: 'var(--text-sm)', paddingBottom: 12, borderBottom: '1px solid var(--color-border)' }}>
                {breakdown && (
                  <>
                    <div className="cf-row-wrap" style={{ justifyContent: 'space-between' }}>
                      <span>Base Package Price</span>
                      <strong>{formatCurrency(breakdown.basePricePerPlate)} / plate</strong>
                    </div>
                    <div className="cf-row-wrap" style={{ justifyContent: 'space-between' }}>
                      <span>Customization Adjustments</span>
                      <strong>
                        {breakdown.netAdjustmentPerPlate >= 0 ? '+' : '-'}
                        {formatCurrency(Math.abs(breakdown.netAdjustmentPerPlate || 0))} / plate
                      </strong>
                    </div>
                    <div className="cf-row-wrap" style={{ justifyContent: 'space-between' }}>
                      <span>Final Price Per Plate</span>
                      <strong>{formatCurrency(breakdown.finalPricePerPlate)} / plate</strong>
                    </div>
                  </>
                )}
                <div className="cf-row-wrap" style={{ justifyContent: 'space-between' }}>
                  <span>Subtotal ({receipt.guestCount} guests)</span>
                  <strong>{formatCurrency(receipt.originalSubtotal)}</strong>
                </div>
                {Number(receipt.discountAmount || 0) > 0 && (
                  <div className="cf-row-wrap" style={{ justifyContent: 'space-between', color: 'var(--color-success)' }}>
                    <span>{discountSnap?.ruleName || 'Bulk Discount'}</span>
                    <strong>-{formatCurrency(receipt.discountAmount)}</strong>
                  </div>
                )}
              </div>

              <div style={{ padding: 'var(--space-4) 0' }}>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                  {receipt.orderStatus === 'Enquiry' ? 'Estimated Quote Total' : 'Formal Quoted Amount'}
                </div>
                <div className="cp-price" style={{ fontSize: 'var(--text-3xl)' }}>
                  {formatCurrency(receipt.quotation)}
                </div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', marginTop: 4 }}>
                  Payment Status: {formatLabel(receipt.paymentStatus)} (Paid:{' '}
                  {formatCurrency(receipt.advancePayment)})
                </div>
              </div>
            </aside>
          </div>
        )}
      </div>
    </section>
  );
}
