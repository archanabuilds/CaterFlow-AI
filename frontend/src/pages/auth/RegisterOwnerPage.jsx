import { Link, useNavigate } from 'react-router-dom';
import { LogOut, UtensilsCrossed } from 'lucide-react';
import OwnerRegistrationForm from '../../components/auth/OwnerRegistrationForm';
import { Button, Card, CardBody } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';

export default function RegisterOwnerPage() {
  const { user, isAuthenticated, isLoading, logout } = useAuth();
  const navigate = useNavigate();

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
      <div style={{ width: '100%', maxWidth: 520 }}>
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
          <div style={{ fontSize: 'var(--text-xl)', fontWeight: 'var(--font-bold)' }}>
            CaterFlow AI — Owner Setup
          </div>
        </div>

        <Card>
          <CardBody>
            <h1 style={{ margin: '0 0 4px', fontSize: 'var(--text-lg)' }}>
              Controlled Owner Registration
            </h1>
            <p
              style={{
                margin: '0 0 var(--space-5)',
                fontSize: 'var(--text-sm)',
                color: 'var(--color-text-muted)',
              }}
            >
              Create a business workspace and primary Owner account. Staff accounts must be invited
              or created by an Owner.
            </p>

            {!isLoading && isAuthenticated ? (
              <div className="cf-stack" style={{ gap: 'var(--space-4)' }}>
                <div
                  style={{
                    padding: 'var(--space-4)',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--color-border)',
                    backgroundColor: 'var(--color-bg-subtle)',
                    fontSize: 'var(--text-sm)',
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  You are currently signed in as <strong>{user?.email || user?.name}</strong>. Sign
                  out first to register a new catering business Owner account.
                </div>
                <div className="cf-row-wrap" style={{ gap: 'var(--space-3)' }}>
                  <Button
                    type="button"
                    variant="primary"
                    leftIcon={<LogOut size={16} />}
                    onClick={() => logout()}
                  >
                    Sign Out &amp; Register New Owner
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => navigate('/dashboard')}
                  >
                    Return to Dashboard
                  </Button>
                </div>
              </div>
            ) : (
              <OwnerRegistrationForm onSuccess={() => navigate('/dashboard', { replace: true })} />
            )}

            <div
              style={{
                marginTop: 'var(--space-5)',
                paddingTop: 'var(--space-4)',
                borderTop: '1px solid var(--color-border)',
                textAlign: 'center',
                fontSize: 'var(--text-xs)',
                color: 'var(--color-text-muted)',
              }}
            >
              Already have an account?{' '}
              <Link to="/login" style={{ color: 'var(--color-primary)', fontWeight: 600 }}>
                Sign in
              </Link>
            </div>
          </CardBody>
        </Card>
      </div>
    </main>
  );
}
