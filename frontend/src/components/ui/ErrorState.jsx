import { AlertTriangle, RotateCcw } from 'lucide-react';
import Button from './Button';
import './ui.css';

export default function ErrorState({
  title = 'Something went wrong',
  message = 'Unable to load the requested content.',
  onRetry = null,
  retryLabel = 'Try again',
}) {
  return (
    <div className="cf-state" role="alert">
      <div className="cf-state__icon cf-state__icon--error" aria-hidden="true">
        <AlertTriangle size={22} />
      </div>
      <h3 className="cf-state__title">{title}</h3>
      {message && <p className="cf-state__description">{message}</p>}
      {onRetry && (
        <Button variant="outline" size="sm" leftIcon={<RotateCcw size={14} />} onClick={onRetry}>
          {retryLabel}
        </Button>
      )}
    </div>
  );
}
