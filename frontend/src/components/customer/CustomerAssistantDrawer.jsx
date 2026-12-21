import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  MessageSquareText,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { publicApi } from '../../services/api';
import { formatCurrency } from '../../utils/formatters';
import { Button, MarkdownContent } from '../ui';
import { DietaryIndicator } from './DietaryIndicator';

const SESSION_STORAGE_KEY = 'caterflow_customer_ai_session';

const QUICK_PROMPTS = [
  'Compare Veg and Non-Veg catering packages',
  'Suggest a Veg menu for 300 guests under ₹1,00,000',
  'What bulk discounts apply for 250 or 500 guests?',
  'Help me prepare a catering order enquiry',
];

function readSavedSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return { conversationId: null, sessionToken: null };
    const parsed = JSON.parse(raw);
    return {
      conversationId: parsed?.conversationId || null,
      sessionToken: parsed?.sessionToken || null,
    };
  } catch {
    return { conversationId: null, sessionToken: null };
  }
}

function writeSavedSession(conversationId, sessionToken) {
  try {
    if (!conversationId || !sessionToken) {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
      return;
    }
    sessionStorage.setItem(
      SESSION_STORAGE_KEY,
      JSON.stringify({ conversationId, sessionToken })
    );
  } catch {
    // Ignore storage quota errors
  }
}

function RecommendationCards({ recommendations, currency, onOpenPackage }) {
  if (!Array.isArray(recommendations) || recommendations.length === 0) return null;
  return (
    <div className="cp-ai-cards">
      {recommendations.map((pkg) => (
        <div key={pkg.packageId} className="cp-ai-card">
          <div className="cp-ai-card__top">
            <DietaryIndicator dietaryType={pkg.dietaryType} size="sm" />
            <span className="cp-ai-card__price">
              {formatCurrency(pkg.basePricePerPlate, currency)}/plate
            </span>
          </div>
          <div className="cp-ai-card__title">{pkg.name}</div>
          <div className="cp-ai-card__meta">
            {pkg.foodCategory} • {pkg.defaultItemCount} dishes • Min {pkg.minimumGuestCount || 1} guests
          </div>
          {pkg.verifiedQuote && (
            <div className="cp-ai-card__highlight">
              Estimated for {pkg.verifiedQuote.guestCount} guests:{' '}
              <strong>{formatCurrency(pkg.verifiedQuote.finalEstimatedAmount, currency)}</strong>
              {pkg.verifiedQuote.discountAmount > 0 && (
                <span> (saves {formatCurrency(pkg.verifiedQuote.discountAmount, currency)})</span>
              )}
            </div>
          )}
          <button
            type="button"
            className="cp-ai-card__action"
            onClick={() => onOpenPackage(pkg.packageId, pkg.verifiedQuote?.guestCount)}
          >
            Customize Package <ArrowRight size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}

function QuotePreviewCard({ quotePreview, currency, onOpenOrder }) {
  if (!quotePreview?.breakdown) return null;
  const b = quotePreview.breakdown;
  return (
    <div className="cp-ai-card cp-ai-card--quote">
      <div className="cp-ai-card__top">
        <span className="cp-ai-pill">Live Price Estimate</span>
        {quotePreview.quotationNumber && (
          <span className="cp-ai-card__ref">{quotePreview.quotationNumber}</span>
        )}
      </div>
      <div className="cp-ai-card__title">
        {quotePreview.packageName} ({quotePreview.guestCount} guests)
      </div>
      <div className="cp-ai-breakdown">
        <div>
          <span>Final Per-Plate</span>
          <strong>{formatCurrency(b.finalPricePerPlate, currency)}</strong>
        </div>
        <div>
          <span>Subtotal</span>
          <span>{formatCurrency(b.subtotal, currency)}</span>
        </div>
        {Number(b.discountAmount) > 0 && (
          <div className="cp-ai-breakdown__discount">
            <span>{b.discountLabel || 'Bulk Discount'}</span>
            <strong>-{formatCurrency(b.discountAmount, currency)}</strong>
          </div>
        )}
        <div className="cp-ai-breakdown__total">
          <span>Estimated Total</span>
          <strong>{formatCurrency(b.finalEstimatedAmount, currency)}</strong>
        </div>
      </div>
      <button
        type="button"
        className="cp-ai-card__action"
        onClick={() => onOpenOrder(quotePreview.packageId, quotePreview.guestCount)}
      >
        Open in Order Builder <ArrowRight size={13} />
      </button>
    </div>
  );
}

function ConfirmationCard({
  confirmationCard,
  currency,
  isSubmitted,
  confirming,
  onConfirm,
}) {
  if (!confirmationCard?.breakdown) return null;
  const b = confirmationCard.breakdown;
  return (
    <div className="cp-ai-card cp-ai-card--confirm">
      <div className="cp-ai-card__top">
        <span className="cp-ai-pill cp-ai-pill--warn">Ready for Confirmation</span>
        {confirmationCard.isDemo && <span className="cp-ai-card__ref">DEMO</span>}
      </div>
      <div className="cp-ai-card__title">
        {confirmationCard.packageName} — {confirmationCard.guestCount} guests
      </div>
      <div className="cp-ai-confirm-meta">
        <div>
          <strong>Customer:</strong> {confirmationCard.customerName} ({confirmationCard.phone})
        </div>
        <div>
          <strong>Event:</strong> {confirmationCard.eventType} • {confirmationCard.eventDate} at{' '}
          {confirmationCard.eventTime}
        </div>
        <div>
          <strong>Venue:</strong> {confirmationCard.venue}
        </div>
        <div>
          <strong>Menu:</strong> {confirmationCard.counts?.totalSelected || 0} dishes selected (
          {formatCurrency(b.finalPricePerPlate, currency)}/plate)
        </div>
      </div>
      <div className="cp-ai-breakdown">
        {Number(b.discountAmount) > 0 && (
          <div className="cp-ai-breakdown__discount">
            <span>{b.discountLabel || 'Bulk Discount'}</span>
            <strong>-{formatCurrency(b.discountAmount, currency)}</strong>
          </div>
        )}
        <div className="cp-ai-breakdown__total">
          <span>Final Estimated Total</span>
          <strong>{formatCurrency(b.finalEstimatedAmount, currency)}</strong>
        </div>
      </div>
      {!isSubmitted ? (
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={confirming}
          onClick={onConfirm}
          style={{ width: '100%', marginTop: 8 }}
        >
          {confirming ? (
            <>
              <Loader2 size={14} className="cp-spin" /> Submitting Enquiry...
            </>
          ) : (
            <>
              <CheckCircle2 size={14} /> Confirm &amp; Submit Order
            </>
          )}
        </Button>
      ) : (
        <div className="cp-ai-confirmed-tag">
          <CheckCircle2 size={14} /> Order enquiry submitted
        </div>
      )}
    </div>
  );
}

function SubmissionResultCard({ submissionResult, currency, onTrackOrder }) {
  if (!submissionResult?.orderNumber) return null;
  return (
    <div className="cp-ai-card cp-ai-card--success">
      <div className="cp-ai-card__top">
        <span className="cp-ai-pill cp-ai-pill--success">
          <CheckCircle2 size={12} /> Enquiry Submitted
        </span>
        {submissionResult.isDemo && <span className="cp-ai-card__ref">DEMO ORDER</span>}
      </div>
      <div className="cp-ai-card__title">Ref: {submissionResult.orderNumber}</div>
      <div className="cp-ai-card__meta">
        {submissionResult.packageName} • {submissionResult.guestCount} guests • Status:{' '}
        <strong>{submissionResult.orderStatus}</strong>
      </div>
      <div className="cp-ai-card__highlight">
        Estimated Total:{' '}
        <strong>{formatCurrency(submissionResult.finalEstimatedAmount, currency)}</strong>
      </div>
      <button
        type="button"
        className="cp-ai-card__action"
        onClick={() => onTrackOrder(submissionResult)}
      >
        Track Order Status <ArrowRight size={13} />
      </button>
    </div>
  );
}

export function CustomerAssistantDrawer({ business, isDemo }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [agentStatus, setAgentStatus] = useState(null);
  const [session, setSession] = useState(() => readSavedSession());
  const [messages, setMessages] = useState([]);
  const [submittedOrderNumber, setSubmittedOrderNumber] = useState(null);
  const [draftPhone, setDraftPhone] = useState('');
  const [inputValue, setInputValue] = useState('');
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [lastFailedMessage, setLastFailedMessage] = useState('');

  const messagesContainerRef = useRef(null);
  const inputRef = useRef(null);
  const currency = business?.currency || 'INR';

  // Fetch public AI agent readiness once
  useEffect(() => {
    let active = true;
    publicApi
      .agentStatus()
      .then((res) => {
        if (active) setAgentStatus(res);
      })
      .catch(() => {
        // Non-blocking status check
      });
    return () => {
      active = false;
    };
  }, []);

  // Restore scoped conversation from sessionStorage on mount
  useEffect(() => {
    if (!session.conversationId || !session.sessionToken) return;
    let active = true;
    publicApi
      .getAgentConversation(session.conversationId, {
        sessionToken: session.sessionToken,
        ...(business?.id ? { businessId: business.id } : {}),
      })
      .then((res) => {
        if (!active) return;
        const convo = res?.conversation;
        if (convo?.messages) {
          setMessages(convo.messages);
          setSubmittedOrderNumber(convo.submittedOrderNumber || null);
          if (convo.draftOrderSummary?.phone) {
            setDraftPhone(convo.draftOrderSummary.phone);
          }
        }
      })
      .catch(() => {
        if (!active) return;
        writeSavedSession(null, null);
        setSession({ conversationId: null, sessionToken: null });
      });
    return () => {
      active = false;
    };
  }, [business?.id]);

  // Smooth internal scroll only inside the chat container (never shifts outer page scroll)
  useEffect(() => {
    if (!open || !messagesContainerRef.current) return;
    const container = messagesContainerRef.current;
    container.scrollTop = container.scrollHeight;
  }, [messages, sending, open]);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [open]);

  function getPageContext() {
    const params = new URLSearchParams(location.search);
    const packageId = params.get('packageId');
    const guestsRaw = params.get('guests');
    const guestCount = guestsRaw ? Number(guestsRaw) : undefined;
    return {
      ...(packageId ? { packageId } : {}),
      ...(guestCount && Number.isFinite(guestCount) && guestCount > 0 ? { guestCount } : {}),
    };
  }

  async function handleSendMessage(overrideText = null) {
    const text = String(overrideText ?? inputValue).trim();
    if (!text || sending) return;

    setErrorMsg('');
    setLastFailedMessage('');
    if (!overrideText) setInputValue('');

    const optimisticUserMsg = {
      id: `local_${Date.now()}`,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUserMsg]);
    setSending(true);

    try {
      const response = await publicApi.agentChat({
        ...(business?.id ? { businessId: business.id } : {}),
        ...(session.conversationId ? { conversationId: session.conversationId } : {}),
        ...(session.sessionToken ? { sessionToken: session.sessionToken } : {}),
        message: text,
        context: getPageContext(),
      });

      const nextSession = {
        conversationId: response.conversationId,
        sessionToken: response.sessionToken,
      };
      setSession(nextSession);
      writeSavedSession(nextSession.conversationId, nextSession.sessionToken);

      if (response.conversation?.messages) {
        setMessages(response.conversation.messages);
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: `asst_${Date.now()}`,
            role: 'assistant',
            content: response.reply,
            cards: response.cards || null,
            createdAt: new Date().toISOString(),
          },
        ]);
      }

      setSubmittedOrderNumber(response.submittedOrderNumber || null);
      if (response.conversation?.draftOrderSummary?.phone) {
        setDraftPhone(response.conversation.draftOrderSummary.phone);
      }
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUserMsg.id));
      setLastFailedMessage(text);
      setErrorMsg(
        err?.message || 'Unable to reach the catering assistant right now. Please try again.'
      );
    } finally {
      setSending(false);
    }
  }

  async function handleConfirmOrder() {
    if (!session.conversationId || !session.sessionToken || confirming) return;
    setConfirming(true);
    setErrorMsg('');
    try {
      const res = await publicApi.agentConfirmOrder({
        ...(business?.id ? { businessId: business.id } : {}),
        conversationId: session.conversationId,
        sessionToken: session.sessionToken,
      });
      if (res.conversation?.messages) {
        setMessages(res.conversation.messages);
      }
      if (res.submissionResult?.orderNumber) {
        setSubmittedOrderNumber(res.submissionResult.orderNumber);
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Could not submit your prepared order. Please retry.');
    } finally {
      setConfirming(false);
    }
  }

  function handleResetConversation() {
    writeSavedSession(null, null);
    setSession({ conversationId: null, sessionToken: null });
    setMessages([]);
    setSubmittedOrderNumber(null);
    setDraftPhone('');
    setErrorMsg('');
    setLastFailedMessage('');
  }

  function handleOpenOrderBuilder(packageId, guests) {
    const query = new URLSearchParams();
    if (packageId) query.set('packageId', packageId);
    if (guests) query.set('guests', String(guests));
    navigate(`/customer/order${query.toString() ? `?${query.toString()}` : ''}`);
  }

  function handleTrackOrder(result) {
    const query = new URLSearchParams();
    if (result.orderNumber) query.set('orderNumber', result.orderNumber);
    if (result.trackingToken) query.set('token', result.trackingToken);
    if (draftPhone) query.set('phone', draftPhone);
    setOpen(false);
    navigate(`/customer/track?${query.toString()}`);
  }

  function handleFormSubmit(e) {
    e.preventDefault();
    handleSendMessage();
  }

  return (
    <>
      {!open && (
        <button
          type="button"
          className="cp-assistant-launcher"
          onClick={() => setOpen(true)}
          aria-label="Open Catering AI Assistant"
          data-testid="customer-ai-launcher"
        >
          <Sparkles size={16} aria-hidden="true" />
          <span>Ask Catering AI</span>
        </button>
      )}

      {open && (
        <aside
          className="cp-assistant-drawer"
          aria-label="Catering AI Assistant"
          data-testid="customer-ai-drawer"
        >
          <div className="cp-assistant-drawer__header">
            <div>
              <div className="cp-assistant-drawer__title">
                <Sparkles size={16} /> Catering AI Concierge
              </div>
              <div className="cp-assistant-drawer__subtitle">
                {isDemo || agentStatus?.demoMode
                  ? 'Demo Catalogue • Estimates & Assisted Enquiry'
                  : 'Live Menu, Pricing & Assisted Enquiry'}
              </div>
            </div>
            <div className="cp-assistant-drawer__header-actions">
              {messages.length > 0 && (
                <button
                  type="button"
                  className="cp-ai-icon-btn"
                  title="Start new conversation"
                  aria-label="Start new conversation"
                  onClick={handleResetConversation}
                >
                  <RotateCcw size={15} />
                </button>
              )}
              <button
                type="button"
                className="cp-ai-icon-btn"
                title="Close assistant"
                aria-label="Close assistant"
                onClick={() => setOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
          </div>

          <div className="cp-assistant__messages" ref={messagesContainerRef}>
            {messages.length === 0 ? (
              <div className="cp-ai-welcome">
                <div className="cp-ai-welcome__icon">
                  <MessageSquareText size={22} />
                </div>
                <h4>How can I help plan your event menu?</h4>
                <p>
                  Ask me to compare Veg &amp; Non-Veg packages, recommend options for your budget,
                  calculate bulk discounts, or prepare an order enquiry.
                </p>
                {agentStatus && !agentStatus.configured && (
                  <div className="cp-ai-notice">
                    AI replies require <code>GROQ_API_KEY</code> on the server. You can always
                    customize and submit directly on the Order page.
                  </div>
                )}
                <div className="cp-ai-prompts">
                  {QUICK_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      className="cp-ai-prompt-chip"
                      onClick={() => handleSendMessage(prompt)}
                      disabled={sending}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`cp-ai-msg ${msg.role === 'user' ? 'cp-ai-msg--user' : 'cp-ai-msg--assistant'}`}
                >
                  <div className="cp-ai-bubble">
                    {msg.role === 'user' ? (
                      <span>{msg.content}</span>
                    ) : (
                      <MarkdownContent content={msg.content} />
                    )}
                  </div>

                  {msg.role === 'assistant' && msg.cards && (
                    <>
                      <RecommendationCards
                        recommendations={msg.cards.recommendations}
                        currency={currency}
                        onOpenPackage={handleOpenOrderBuilder}
                      />
                      <QuotePreviewCard
                        quotePreview={msg.cards.quotePreview}
                        currency={currency}
                        onOpenOrder={handleOpenOrderBuilder}
                      />
                      <ConfirmationCard
                        confirmationCard={msg.cards.confirmationCard}
                        currency={currency}
                        isSubmitted={Boolean(submittedOrderNumber)}
                        confirming={confirming}
                        onConfirm={handleConfirmOrder}
                      />
                      <SubmissionResultCard
                        submissionResult={msg.cards.submissionResult}
                        currency={currency}
                        onTrackOrder={handleTrackOrder}
                      />
                    </>
                  )}
                </div>
              ))
            )}

            {sending && (
              <div className="cp-ai-msg cp-ai-msg--assistant">
                <div className="cp-ai-bubble cp-ai-bubble--typing">
                  <Loader2 size={14} className="cp-spin" /> Checking live packages &amp; pricing...
                </div>
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="cp-ai-error" role="alert">
              <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{errorMsg}</span>
              </div>
              {lastFailedMessage && (
                <button
                  type="button"
                  className="cp-ai-retry-btn"
                  onClick={() => handleSendMessage(lastFailedMessage)}
                  disabled={sending}
                >
                  <RefreshCw size={12} /> Retry
                </button>
              )}
            </div>
          )}

          <form className="cp-assistant-drawer__composer" onSubmit={handleFormSubmit}>
            <input
              ref={inputRef}
              type="text"
              className="cp-ai-input"
              placeholder="Ask about packages, budget, or order..."
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              disabled={sending}
              maxLength={2000}
              aria-label="Message catering assistant"
            />
            <button
              type="submit"
              className="cp-ai-send-btn"
              disabled={sending || !inputValue.trim()}
              aria-label="Send message"
            >
              <Send size={16} />
            </button>
          </form>
        </aside>
      )}
    </>
  );
}
