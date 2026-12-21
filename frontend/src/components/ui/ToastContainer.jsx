import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { useToast } from '../../hooks/useToast';
import Button from './Button';
import './ui.css';

const VARIANT_ICONS = {
  success: CheckCircle2,
  error: AlertCircle,
  warning: AlertTriangle,
  info: Info,
};

const VARIANT_COLORS = {
  success: 'var(--color-success)',
  error: 'var(--color-danger)',
  warning: 'var(--color-warning)',
  info: 'var(--color-info)',
};

export default function ToastContainer() {
  const { toasts, removeToast } = useToast();

  if (!toasts.length) return null;

  return (
    <div className="cf-toast-region" aria-live="polite" aria-label="Notifications">
      {toasts.map((toast) => {
        const Icon = VARIANT_ICONS[toast.variant] || Info;
        const color = VARIANT_COLORS[toast.variant] || VARIANT_COLORS.info;
        return (
          <div key={toast.id} className={`cf-toast cf-toast--${toast.variant}`} role="status">
            <Icon size={18} color={color} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
            <div className="cf-toast__content">
              <p className="cf-toast__title">{toast.title}</p>
              {toast.message && <p className="cf-toast__message">{toast.message}</p>}
            </div>
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={() => removeToast(toast.id)}
              aria-label="Dismiss notification"
            >
              <X size={14} aria-hidden="true" />
            </Button>
          </div>
        );
      })}
    </div>
  );
}
