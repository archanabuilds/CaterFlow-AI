import { useNavigate } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { Button, Card, CardBody } from '../../components/ui';
import { ROLE_LABELS } from '../../config/permissions';
import { useAuth } from '../../hooks/useAuth';

export default function AccessDeniedPage() {
  const { user } = useAuth();
  const navigate = useNavigate();

  return (
    <div style={{ padding: 'var(--space-8) 0' }}>
      <Card>
        <CardBody>
          <div className="cf-state" role="alert">
            <div className="cf-state__icon cf-state__icon--error" aria-hidden="true">
              <ShieldAlert size={22} />
            </div>
            <h1 className="cf-state__title">403 — Access Restricted</h1>
            <p className="cf-state__description">
              Your current role ({ROLE_LABELS[user?.role] || user?.role || 'Unknown'}) does not
              have permission to open this page.
            </p>
            <Button variant="primary" onClick={() => navigate('/dashboard')}>
              Return to Dashboard
            </Button>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
