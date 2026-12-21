import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  MessageSquarePlus,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { PageHeader } from '../components/layout';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Input,
  MarkdownContent,
  Skeleton,
} from '../components/ui';
import { PERMISSIONS } from '../config/permissions';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import { agentApi } from '../services/api';
import { formatLabel } from '../utils/formatters';

const SUGGESTED_PROMPTS = [
  'Create a wedding catering order for 500 guests.',
  "Calculate the ingredients required for tomorrow's events.",
  'Check inventory and prepare purchases for tomorrow.',
  "Show me today's pending kitchen work and overdue tasks.",
  "Generate today's operations report.",
  'Show upcoming events, low-stock alerts, and pending human approvals.',
];

function formatTimestamp(ts) {
  if (!ts) return '';
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

function mapStoredMessagesToUi(storedMessages = []) {
  const uiMessages = [];
  for (let i = 0; i < storedMessages.length; i += 1) {
    const msg = storedMessages[i];
    if (msg.role === 'tool') continue;
    if (msg.role === 'assistant' && !msg.content && Array.isArray(msg.toolCalls) && msg.toolCalls.length > 0) {
      continue;
    }
    uiMessages.push({
      id: `MSG-${i}-${msg.timestamp || i}`,
      role: msg.role,
      timestamp: formatTimestamp(msg.timestamp),
      text: msg.content || '',
      pendingConfirmations: msg.metadata?.pendingConfirmations || [],
    });
  }
  return uiMessages;
}

export default function AIAgentPage() {
  const { user, isDemoMode: authDemoMode } = useAuth();
  const { addToast } = useToast();
  const canApprove = PERMISSIONS.canApproveAgentActions(user?.role);

  const [agentStatus, setAgentStatus] = useState(null);
  const [conversations, setConversations] = useState([]);
  const [activeConversationId, setActiveConversationId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [approvals, setApprovals] = useState([]);
  const [approvalFilter, setApprovalFilter] = useState('pending');

  const [input, setInput] = useState('');
  const [isLoadingWorkspace, setIsLoadingWorkspace] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [workspaceError, setWorkspaceError] = useState('');
  const [chatError, setChatError] = useState('');
  const [lastFailedPrompt, setLastFailedPrompt] = useState('');
  const chatContainerRef = useRef(null);

  const refreshApprovals = useCallback(async (statusFilter = approvalFilter) => {
    try {
      const approvalsRes = await agentApi.listApprovals({ status: statusFilter });
      setApprovals(approvalsRes.data || []);
    } catch {
      // Non-fatal refresh
    }
  }, [approvalFilter]);

  const loadWorkspace = useCallback(async () => {
    setIsLoadingWorkspace(true);
    setWorkspaceError('');
    try {
      const [statusRes, convRes, approvalsRes] = await Promise.all([
        agentApi.status(),
        agentApi.listConversations(),
        agentApi.listApprovals({ status: approvalFilter }),
      ]);

      setAgentStatus(statusRes.data || null);
      const convList = convRes.data || [];
      setConversations(convList);
      setApprovals(approvalsRes.data || []);

      if (convList.length > 0) {
        const latest = convList[0];
        setActiveConversationId(latest.id);
        setMessages(mapStoredMessagesToUi(latest.messages));
      } else {
        setActiveConversationId(null);
        setMessages([]);
      }
    } catch (err) {
      setWorkspaceError(err.message || 'Failed to load AI Agent workspace.');
    } finally {
      setIsLoadingWorkspace(false);
    }
  }, [approvalFilter]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  // Keep only the internal chat scroll container scrolled to latest message without moving window scroll
  useEffect(() => {
    const container = chatContainerRef.current;
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages, isSending]);

  const selectConversation = async (id) => {
    setChatError('');
    setLastFailedPrompt('');
    try {
      const res = await agentApi.getConversation(id);
      const conv = res.data;
      setActiveConversationId(conv.id);
      setMessages(mapStoredMessagesToUi(conv.messages));
    } catch (err) {
      addToast({
        title: 'Unable to open conversation',
        message: err.message,
        variant: 'error',
      });
    }
  };

  const startNewConversation = () => {
    setActiveConversationId(null);
    setMessages([]);
    setChatError('');
    setLastFailedPrompt('');
  };

  const sendPrompt = async (promptText) => {
    const trimmed = promptText.trim();
    if (!trimmed || isSending) return;

    setChatError('');
    setLastFailedPrompt('');
    const optimisticUserMsg = {
      id: `USR-${Date.now()}`,
      role: 'user',
      timestamp: formatTimestamp(new Date()),
      text: trimmed,
      pendingConfirmations: [],
    };

    setMessages((prev) => [...prev, optimisticUserMsg]);
    setInput('');
    setIsSending(true);

    try {
      const res = await agentApi.chat({
        ...(activeConversationId ? { conversationId: activeConversationId } : {}),
        message: trimmed,
      });

      const payload = res.data || {};
      if (payload.conversationId) {
        setActiveConversationId(payload.conversationId);
      }

      if (Array.isArray(payload.messages)) {
        setMessages(mapStoredMessagesToUi(payload.messages));
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: `AST-${Date.now()}`,
            role: 'assistant',
            timestamp: formatTimestamp(new Date()),
            text: payload.reply || '',
            pendingConfirmations: payload.pendingConfirmations || [],
          },
        ]);
      }

      const [convListRes] = await Promise.all([
        agentApi.listConversations(),
        refreshApprovals(approvalFilter),
      ]);
      setConversations(convListRes.data || []);
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUserMsg.id));
      setInput(trimmed);
      setLastFailedPrompt(trimmed);
      setChatError(err.message || 'CaterFlow AI request failed.');
      addToast({
        title: 'AI Agent Error',
        message: err.message || 'Unable to complete AI request.',
        variant: 'error',
      });
    } finally {
      setIsSending(false);
    }
  };

  const handleConfirmPendingAction = (confirmation) => {
    const actionMap = {
      create_order: 'Yes, confirm creating that catering order now.',
      update_order_status: 'Yes, confirm updating that order status now.',
      create_purchase_request: 'Yes, confirm creating that Purchase Request Draft now.',
      create_purchase_request_draft: 'Yes, confirm creating that Purchase Request Draft now.',
      create_kitchen_task: 'Yes, confirm creating and assigning that kitchen task now.',
      create_and_assign_task: 'Yes, confirm creating and assigning that task now.',
    };
    const label = actionMap[confirmation.actionType] || 'Yes, confirm executing that action now.';
    sendPrompt(label);
  };

  const handleApprovalDecision = async (approvalId, decision) => {
    try {
      await agentApi.decideApproval(approvalId, { decision });
      await refreshApprovals(approvalFilter);
      addToast({
        title: demoModeActive
          ? `[DEMO] Approval ${decision}`
          : decision === 'approved'
          ? 'Approval recorded'
          : 'Request rejected',
        message: demoModeActive
          ? 'Simulated DEMO owner decision saved in temporary demo repository.'
          : 'Decision saved to PostgreSQL activity audit log.',
        variant: decision === 'approved' ? 'success' : 'warning',
      });
    } catch (err) {
      addToast({
        title: 'Approval decision failed',
        message: err.message,
        variant: 'error',
      });
    }
  };

  const groqConfigured = agentStatus?.configured;
  const demoModeActive = Boolean(authDemoMode || agentStatus?.demoMode);

  return (
    <div className="cf-stack">
      <PageHeader
        title="AI Agent"
        subtitle={
          demoModeActive
            ? 'TEMPORARY DEMO MODE — Operations co-pilot backed by active demo records and simulated approvals.'
            : 'Catering operations co-pilot backed by live business data and deterministic backend calculations.'
        }
        breadcrumbs={[{ label: 'CaterFlow AI', to: '/dashboard' }, { label: 'AI Agent' }]}
        actions={
          <div className="cf-row-wrap" style={{ gap: 'var(--space-2)' }}>
            {demoModeActive && (
              <Badge variant="warning" dot>
                DEMO MODE
              </Badge>
            )}
            {agentStatus && (
              <Badge variant={groqConfigured ? 'success' : 'warning'} dot>
                {groqConfigured ? 'AI Assistant Ready' : 'AI Key Not Configured'}
              </Badge>
            )}
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<MessageSquarePlus size={15} />}
              onClick={startNewConversation}
              disabled={isSending}
            >
              New Session
            </Button>
          </div>
        }
      />

      {workspaceError && (
        <Card>
          <CardBody>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-3)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', color: 'var(--color-danger)' }}>
                <AlertTriangle size={18} />
                <span style={{ fontSize: 'var(--text-sm)' }}>{workspaceError}</span>
              </div>
              <Button size="sm" variant="secondary" leftIcon={<RotateCcw size={14} />} onClick={loadWorkspace}>
                Retry
              </Button>
            </div>
          </CardBody>
        </Card>
      )}

      {agentStatus && !groqConfigured && (
        <Card>
          <CardBody>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 'var(--space-3)' }}>
              <AlertTriangle size={18} color="var(--color-warning)" style={{ marginTop: 2, flexShrink: 0 }} />
              <div style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-secondary)' }}>
                <strong>AI Service Key Missing:</strong> Configure <code>GROQ_API_KEY</code> and{' '}
                <code>GROQ_MODEL</code> in <code>backend/.env</code> and restart the backend server to
                enable AI assistant responses.
              </div>
            </div>
          </CardBody>
        </Card>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(260px, 320px) minmax(0, 1fr)',
          gap: 'var(--space-6)',
          alignItems: 'start',
        }}
        className="cf-agent-layout"
      >
        {/* Left Sidebar: Suggested Prompts, Saved Sessions & Human Approvals */}
        <div className="cf-stack">
          <Card>
            <CardHeader
              title="Quick Prompts"
              description="Ask about orders, ingredients, procurement, tasks, or daily operations"
            />
            <CardBody>
              <div className="cf-stack" style={{ gap: 'var(--space-2)' }}>
                {SUGGESTED_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => sendPrompt(prompt)}
                    disabled={isSending}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 'var(--space-2)',
                      textAlign: 'left',
                      padding: 'var(--space-3)',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid var(--color-border)',
                      backgroundColor: 'var(--color-bg-subtle)',
                      fontSize: 'var(--text-sm)',
                      cursor: isSending ? 'not-allowed' : 'pointer',
                    }}
                  >
                    <Sparkles
                      size={15}
                      color="var(--color-primary)"
                      style={{ marginTop: 2, flexShrink: 0 }}
                    />
                    <span>{prompt}</span>
                  </button>
                ))}
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Saved Sessions"
              description={demoModeActive ? 'Current demo session history' : 'Saved conversation history'}
            />
            <CardBody>
              {isLoadingWorkspace ? (
                <div className="cf-stack" style={{ gap: 'var(--space-2)' }}>
                  <Skeleton width="100%" height="36px" />
                  <Skeleton width="90%" height="36px" />
                </div>
              ) : conversations.length === 0 ? (
                <p style={{ margin: 0, fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                  No saved sessions yet. Send a message to begin.
                </p>
              ) : (
                <div className="cf-stack" style={{ gap: 'var(--space-2)', maxHeight: '220px', overflowY: 'auto' }}>
                  {conversations.slice(0, 8).map((conv) => {
                    const isActive = conv.id === activeConversationId;
                    return (
                      <button
                        key={conv.id}
                        type="button"
                        onClick={() => selectConversation(conv.id)}
                        style={{
                          textAlign: 'left',
                          padding: 'var(--space-2) var(--space-3)',
                          borderRadius: 'var(--radius-md)',
                          border: isActive
                            ? '1px solid var(--color-primary)'
                            : '1px solid var(--color-border)',
                          backgroundColor: isActive
                            ? 'var(--color-primary-soft)'
                            : 'var(--color-bg-surface)',
                          fontSize: 'var(--text-xs)',
                          cursor: 'pointer',
                        }}
                      >
                        <div style={{ fontWeight: 'var(--font-semibold)', marginBottom: 2 }}>
                          {conv.title || 'Operations Session'}
                        </div>
                        <div style={{ color: 'var(--color-text-muted)' }}>
                          {new Date(conv.updatedAt).toLocaleString('en-IN')}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title={demoModeActive ? 'Demo Approvals' : 'Pending Approvals'}
              description="Owner sign-off for purchases and high-impact changes"
              actions={
                <div style={{ display: 'flex', gap: 4 }}>
                  <Button
                    size="sm"
                    variant={approvalFilter === 'pending' ? 'primary' : 'ghost'}
                    onClick={() => setApprovalFilter('pending')}
                  >
                    Pending
                  </Button>
                  <Button
                    size="sm"
                    variant={approvalFilter === 'all' ? 'primary' : 'ghost'}
                    onClick={() => setApprovalFilter('all')}
                  >
                    All
                  </Button>
                </div>
              }
            />
            <CardBody>
              {approvals.length === 0 ? (
                <p style={{ margin: 0, fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                  No {approvalFilter === 'pending' ? 'pending ' : ''}approval requests.
                </p>
              ) : (
                <div className="cf-stack" style={{ gap: 'var(--space-3)', maxHeight: '280px', overflowY: 'auto' }}>
                  {approvals.map((apr) => (
                    <div
                      key={apr.id}
                      style={{
                        padding: 'var(--space-3)',
                        borderRadius: 'var(--radius-md)',
                        border:
                          apr.status === 'pending'
                            ? '1px solid var(--color-warning-border)'
                            : '1px solid var(--color-border)',
                        backgroundColor: 'var(--color-bg-subtle)',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 4 }}>
                        <span style={{ fontSize: 'var(--text-xs)', fontWeight: 'var(--font-semibold)' }}>
                          {apr.title}
                        </span>
                        <Badge
                          variant={
                            apr.status === 'approved'
                              ? 'success'
                              : apr.status === 'rejected'
                              ? 'danger'
                              : 'warning'
                          }
                        >
                          {formatLabel(apr.status)}
                        </Badge>
                      </div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', marginBottom: 4 }}>
                        {formatLabel(apr.actionType)} • Requested by {apr.requester?.name || 'Operator'}
                      </div>
                      {apr.description && (
                        <p style={{ margin: '4px 0 8px', fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                          {apr.description}
                        </p>
                      )}
                      {apr.status === 'pending' ? (
                        canApprove ? (
                          <div className="cf-row-wrap" style={{ gap: 'var(--space-2)' }}>
                            <Button
                              size="sm"
                              variant="primary"
                              leftIcon={<CheckCircle2 size={13} />}
                              onClick={() => handleApprovalDecision(apr.id, 'approved')}
                            >
                              {demoModeActive ? 'Approve (DEMO)' : 'Approve'}
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              leftIcon={<XCircle size={13} />}
                              onClick={() => handleApprovalDecision(apr.id, 'rejected')}
                            >
                              {demoModeActive ? 'Reject (DEMO)' : 'Reject'}
                            </Button>
                          </div>
                        ) : (
                          <Badge variant="warning">Owner approval required</Badge>
                        )
                      ) : (
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                          Reviewed by {apr.reviewer?.name || 'Owner'} on{' '}
                          {apr.reviewedAt ? new Date(apr.reviewedAt).toLocaleString('en-IN') : '—'}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </CardBody>
          </Card>
        </div>

        {/* Chat Workspace */}
        <Card>
          <CardHeader
            title="Operations Assistant"
            description="Structured summaries, calculations, and operational actions based on your live catering data"
          />
          <CardBody>
            <div className="cf-stack" style={{ gap: 'var(--space-4)' }}>
              {chatError && (
                <div
                  role="alert"
                  style={{
                    padding: 'var(--space-3)',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--color-danger)',
                    backgroundColor: 'var(--color-bg-subtle)',
                    color: 'var(--color-danger)',
                    fontSize: 'var(--text-xs)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 'var(--space-2)',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                    <AlertTriangle size={15} />
                    <span>{chatError}</span>
                  </div>
                  {lastFailedPrompt && (
                    <Button
                      size="sm"
                      variant="outline"
                      leftIcon={<RotateCcw size={13} />}
                      onClick={() => sendPrompt(lastFailedPrompt)}
                      disabled={isSending}
                    >
                      Retry Last Message
                    </Button>
                  )}
                </div>
              )}

              <div
                ref={chatContainerRef}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 'var(--space-4)',
                  height: '520px',
                  overflowY: 'auto',
                  paddingRight: 'var(--space-2)',
                  overscrollBehavior: 'contain',
                }}
              >
                {messages.length === 0 && !isSending ? (
                  <div
                    style={{
                      margin: 'auto',
                      padding: 'var(--space-6)',
                      textAlign: 'center',
                      color: 'var(--color-text-muted)',
                      fontSize: 'var(--text-sm)',
                      maxWidth: '460px',
                    }}
                  >
                    <Bot size={30} color="var(--color-primary)" style={{ marginBottom: 10 }} />
                    <div style={{ fontWeight: 'var(--font-semibold)', color: 'var(--color-text-primary)', marginBottom: 6 }}>
                      CaterFlow Operations Assistant
                    </div>
                    <div>
                      Ask about catering orders, recipe ingredient quantities, stock shortages,
                      draft purchase requests, pending kitchen tasks, or daily operations summaries.
                    </div>
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isUser = msg.role === 'user';
                    return (
                      <div
                        key={msg.id}
                        style={{
                          alignSelf: isUser ? 'flex-end' : 'stretch',
                          maxWidth: isUser ? '78%' : '100%',
                          padding: 'var(--space-4)',
                          borderRadius: 'var(--radius-lg)',
                          border: '1px solid var(--color-border)',
                          backgroundColor: isUser
                            ? 'var(--color-primary-soft)'
                            : 'var(--color-bg-surface)',
                        }}
                      >
                        <div
                          className="cf-row-wrap"
                          style={{ justifyContent: 'space-between', marginBottom: 'var(--space-2)' }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                            {!isUser && <Bot size={16} color="var(--color-primary)" />}
                            <strong style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-secondary)' }}>
                              {isUser ? 'You' : 'CaterFlow AI'}
                            </strong>
                            {!isUser && demoModeActive && <Badge variant="warning">DEMO</Badge>}
                          </div>
                          {msg.timestamp && (
                            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                              {msg.timestamp}
                            </span>
                          )}
                        </div>

                        {isUser ? (
                          <p style={{ margin: 0, fontSize: 'var(--text-sm)', lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
                            {msg.text}
                          </p>
                        ) : (
                          <MarkdownContent content={msg.text} />
                        )}

                        {msg.pendingConfirmations?.length > 0 && (
                          <div className="cf-stack" style={{ gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
                            {msg.pendingConfirmations.map((conf, idx) => (
                              <div
                                key={`${conf.actionType}-${idx}`}
                                style={{
                                  padding: 'var(--space-3)',
                                  borderRadius: 'var(--radius-md)',
                                  backgroundColor: 'var(--color-bg-subtle)',
                                  border: '1px solid var(--color-warning-border)',
                                }}
                              >
                                <div
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 6,
                                    fontSize: 'var(--text-xs)',
                                    fontWeight: 'var(--font-semibold)',
                                    marginBottom: 4,
                                  }}
                                >
                                  <ShieldAlert size={15} color="var(--color-warning)" />
                                  {demoModeActive ? 'DEMO Confirmation Required' : 'Confirmation Required'}
                                </div>
                                <p style={{ margin: '0 0 var(--space-2)', fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                                  {conf.message}
                                </p>
                                <Button
                                  size="sm"
                                  variant="primary"
                                  leftIcon={<CheckCircle2 size={14} />}
                                  onClick={() => handleConfirmPendingAction(conf)}
                                  disabled={isSending}
                                >
                                  {demoModeActive ? 'Confirm & Execute (DEMO)' : 'Confirm & Execute'}
                                </Button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}

                {isSending && (
                  <div
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 'var(--space-2)',
                      padding: 'var(--space-3)',
                      borderRadius: 'var(--radius-md)',
                      backgroundColor: 'var(--color-bg-subtle)',
                      border: '1px solid var(--color-border)',
                      fontSize: 'var(--text-xs)',
                      color: 'var(--color-text-muted)',
                      alignSelf: 'flex-start',
                    }}
                  >
                    <Clock size={14} className="cf-spin" />
                    Preparing your response...
                  </div>
                )}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  sendPrompt(input);
                }}
                style={{ display: 'flex', gap: 'var(--space-2)' }}
              >
                <Input
                  id="agent-chat-input"
                  aria-label="Ask CaterFlow AI"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Ask about catering orders, recipe quantities, inventory shortages, tasks, or reports..."
                />
                <Button
                  type="submit"
                  variant="primary"
                  loading={isSending}
                  disabled={!input.trim()}
                  leftIcon={<Send size={15} />}
                >
                  Send
                </Button>
              </form>
            </div>
          </CardBody>
        </Card>
      </div>

      <style>{`
        @media (max-width: 900px) {
          .cf-agent-layout {
            grid-template-columns: minmax(0, 1fr) !important;
          }
        }
      `}</style>
    </div>
  );
}
