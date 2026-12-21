import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, FlaskConical, LogIn, ShieldCheck, Store, UtensilsCrossed } from 'lucide-react';
import OwnerRegistrationForm from '../../components/auth/OwnerRegistrationForm';
import { Badge, Button, Card, CardBody, FormField, Input, Modal } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../hooks/useToast';
import { authApi } from '../../services/api';

function getPostLoginPath(location) {
  const fromPath = location.state?.from?.pathname;
  return fromPath && fromPath !== '/' && fromPath !== '/login' ? fromPath : '/dashboard';
}

export default function LoginPage() {
  const { isAuthenticated, isLoading, login, demoLogin } = useAuth();
  const { addToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [demoConfig, setDemoConfig] = useState({ enabled: false, credentials: null });
  const [registerModalOpen, setRegisterModalOpen] = useState(false);

  useEffect(() => {
    let active = true;
    authApi
      .demoConfig()
      .then((res) => {
        if (active && res?.data?.enabled) {
          setDemoConfig(res.data);
        }
      })
      .catch(() => {
        // Ignore if demo mode is disabled or backend unreachable
      });
    return () => {
      active = false;
    };
  }, []);

  if (!isLoading && isAuthenticated) {
    return <Navigate to={getPostLoginPath(location)} replace />;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError('Email and password are required.');
      return;
    }

    setError('');
    setSubmitting(true);
    try {
      const result = await login({ email: email.trim(), password });
      addToast({
        title: `Welcome back, ${result.user?.name || 'User'}`,
        message: result.isDemoMode
          ? 'Signed in under Temporary Demo Mode (no Supabase connection required).'
          : 'Authenticated via Supabase Auth.',
        variant: 'success',
      });
      navigate(getPostLoginPath(location), { replace: true });
    } catch (err) {
      setError(err.message || 'Invalid credentials');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoQuickSignIn = async () => {
    if (!demoConfig.credentials) return;
    setError('');
    setSubmitting(true);
    try {
      const result = await demoLogin({
        email: demoConfig.credentials.email,
        password: demoConfig.credentials.password,
      });
      addToast({
        title: `Demo session active (${result.user?.name || 'Demo Owner'})`,
        message: 'Running with temporary in-memory demo data.',
        variant: 'info',
      });
      navigate(getPostLoginPath(location), { replace: true });
    } catch (err) {
      setError(err.message || 'Demo authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 'var(--space-6)',
        backgroundColor: 'var(--color-bg-app)',
      }}
    >
      <div style={{ width: '100%', maxWidth: 440 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 'var(--space-3)',
            marginBottom: 'var(--space-6)',
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 40,
              height: 40,
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'var(--color-primary)',
              color: '#ffffff',
            }}
          >
            <UtensilsCrossed size={20} />
          </span>
          <div>
            <div style={{ fontSize: 'var(--text-xl)', fontWeight: 'var(--font-bold)' }}>
              CaterFlow AI
            </div>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
              Annapurna Catering Operations
            </div>
          </div>
        </div>

        <Card>
          <CardBody>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 'var(--space-2)',
                marginBottom: 4,
              }}
            >
              <h1 style={{ margin: 0, fontSize: 'var(--text-lg)' }}>Sign in</h1>
              {demoConfig.enabled && (
                <Badge variant="warning" dot>
                  DEMO MODE
                </Badge>
              )}
            </div>
            <p
              style={{
                margin: '0 0 var(--space-5)',
                fontSize: 'var(--text-sm)',
                color: 'var(--color-text-muted)',
              }}
            >
              Access your catering workspace using your staff or owner account.
            </p>

            {demoConfig.enabled && demoConfig.credentials && (
              <div
                style={{
                  padding: 'var(--space-3)',
                  marginBottom: 'var(--space-4)',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-warning-border)',
                  backgroundColor: 'var(--color-bg-subtle)',
                  fontSize: 'var(--text-xs)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    fontWeight: 'var(--font-semibold)',
                    marginBottom: 6,
                  }}
                >
                  <FlaskConical size={14} color="var(--color-warning)" />
                  Temporary Development Demo Account
                </div>
                <div style={{ color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
                  <div>
                    <strong>Email:</strong> <code>{demoConfig.credentials.email}</code>
                  </div>
                  <div>
                    <strong>Password:</strong> <code>{demoConfig.credentials.password}</code>
                  </div>
                </div>
                <div className="cf-row-wrap" style={{ gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setEmail(demoConfig.credentials.email);
                      setPassword(demoConfig.credentials.password);
                    }}
                  >
                    Fill Demo Credentials
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    loading={submitting}
                    onClick={handleDemoQuickSignIn}
                  >
                    Sign In as Demo Owner
                  </Button>
                </div>
              </div>
            )}

            <form onSubmit={handleSubmit} className="cf-stack" style={{ gap: 'var(--space-4)' }}>
              {error && (
                <div
                  role="alert"
                  style={{
                    padding: 'var(--space-3)',
                    borderRadius: 'var(--radius-md)',
                    backgroundColor: 'var(--color-danger-bg)',
                    color: 'var(--color-danger)',
                    fontSize: 'var(--text-sm)',
                  }}
                >
                  {error}
                </div>
              )}

              <FormField id="login-email" label="Email Address" required>
                <Input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="owner@annapurnacatering.in"
                />
              </FormField>

              <FormField id="login-password" label="Password" required>
                <Input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                />
              </FormField>

              <Button
                type="submit"
                variant="primary"
                loading={submitting}
                leftIcon={<LogIn size={16} />}
                style={{ width: '100%' }}
              >
                Sign In
              </Button>
            </form>

            <div
              style={{
                marginTop: 'var(--space-5)',
                paddingTop: 'var(--space-4)',
                borderTop: '1px solid var(--color-border)',
                display: 'flex',
                flexDirection: 'column',
                gap: 'var(--space-3)',
                textAlign: 'center',
                fontSize: 'var(--text-xs)',
                color: 'var(--color-text-muted)',
              }}
            >
              {!demoConfig.enabled && (
                <div>
                  Setting up a new catering business?{' '}
                  <button
                    type="button"
                    onClick={() => setRegisterModalOpen(true)}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: 0,
                      cursor: 'pointer',
                      color: 'var(--color-primary)',
                      fontWeight: 'var(--font-semibold)',
                      fontSize: 'inherit',
                      textDecoration: 'underline',
                    }}
                  >
                    Register Owner Account
                  </button>
                </div>
              )}
              <Link
                to="/customer"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  padding: '8px 12px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-primary-border)',
                  backgroundColor: 'var(--color-primary-soft)',
                  color: 'var(--color-primary-active)',
                  fontWeight: 'var(--font-semibold)',
                  textDecoration: 'none',
                }}
              >
                <Store size={14} aria-hidden="true" />
                <span>View Customer Portal</span>
                <ArrowRight size={13} aria-hidden="true" />
              </Link>
            </div>
          </CardBody>
        </Card>
      </div>

      <Modal
        isOpen={registerModalOpen}
        onClose={() => setRegisterModalOpen(false)}
        title="Register Owner Account"
      >
        <div className="cf-stack" style={{ gap: 'var(--space-4)' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 'var(--space-2)',
              fontSize: 'var(--text-sm)',
              color: 'var(--color-text-muted)',
            }}
          >
            <ShieldCheck size={16} color="var(--color-primary)" />
            <span>Create a new catering business workspace and primary Owner account.</span>
          </div>
          <OwnerRegistrationForm
            onSuccess={() => {
              setRegisterModalOpen(false);
              navigate(getPostLoginPath(location), { replace: true });
            }}
          />
        </div>
      </Modal>
    </main>
  );
}
