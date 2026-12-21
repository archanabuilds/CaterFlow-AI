import { useEffect } from 'react';
import { X } from 'lucide-react';
import Button from './Button';
import './extras.css';

export default function DetailDrawer({
  isOpen,
  onClose,
  title,
  subtitle = '',
  children,
  footer = null,
}) {
  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="cf-drawer-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="cf-drawer" role="dialog" aria-modal="true" aria-labelledby="cf-drawer-title">
        <div className="cf-drawer__header">
          <div>
            <h2 id="cf-drawer-title" className="cf-drawer__title">
              {title}
            </h2>
            {subtitle && <p className="cf-drawer__subtitle">{subtitle}</p>}
          </div>
          <Button variant="ghost" iconOnly onClick={onClose} aria-label="Close details panel">
            <X size={18} aria-hidden="true" />
          </Button>
        </div>
        <div className="cf-drawer__body">{children}</div>
        {footer && <div className="cf-drawer__footer">{footer}</div>}
      </aside>
    </div>
  );
}
