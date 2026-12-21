import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { KeyRound } from 'lucide-react';
import { Button, Card, CardBody, FormField, Input } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../hooks/useToast';

export default function AcceptInvitePage() {
  const [searchParams] = useSearchParams();
  const { isAuthenticated, isLoading, acceptInvite } = useAuth();
  const { addToast } = useToast();
  const navigate = useNavigate();

  const [token, setToken] = useState(searchParams.get('token') || '');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!isLoading && isAuthenticated) {
    return <Navigate to="/dashboard" replace />;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!token.trim() || password.length < 6) {
      setError('Invitation token and a password of at least 6 characters are required.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      await acceptInvite({
        token: token.trim(),
        password,
        name: name.trim() || undefined,
      });
      addToast({
        title: 'Account activated',
        message: 'You are now signed in to CaterFlow AI.',
        variant: 'success',
      });
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(err.message || 'Unable to accept invitation');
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
        <Card>
          <CardBody>
            <h1 style={{ margin: '0 0 4px', fontSize: 'var(--text-lg)' }}>
              Accept Staff Invitation
            </h1>
            <p
              style={{
                margin: '0 0 var(--space-5)',
                fontSize: 'var(--text-sm)',
                color: 'var(--color-text-muted)',
              }}
            >
              Paste the invitation token provided by your business owner and set your password.
            </p>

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

              <FormField id="inv-token" label="Invitation Token" required>
                <Input
                  id="inv-token"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="Paste invite token"
                />
              </FormField>

              <FormField id="inv-name" label="Display Name (optional)">
                <Input
                  id="inv-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Keep invited name if blank"
                />
              </FormField>

              <FormField id="inv-password" label="Create Password (min 6 chars)" required>
                <Input
                  id="inv-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </FormField>

              <Button
                type="submit"
                variant="primary"
                loading={submitting}
                leftIcon={<KeyRound size={16} />}
                style={{ width: '100%' }}
              >
                Activate Account
              </Button>
            </form>

            <div
              style={{
                marginTop: 'var(--space-5)',
                paddingTop: 'var(--space-4)',
                borderTop: '1px solid var(--color-border)',
                textAlign: 'center',
                fontSize: 'var(--text-xs)',
              }}
            >
              <Link to="/login" style={{ color: 'var(--color-primary)', fontWeight: 600 }}>
                Back to Sign In
              </Link>
            </div>
          </CardBody>
        </Card>
      </div>
    </main>
  );
}
