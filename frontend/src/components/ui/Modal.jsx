import { useEffect } from 'react';
import { X } from 'lucide-react';
import Button from './Button';
import './ui.css';

export default function Modal({
  isOpen,
  onClose,
  title,
  children,
  footer = null,
  size = 'md',
}) {
  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="cf-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`cf-modal cf-modal--${size}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cf-modal-title"
      >
        <div className="cf-modal__header">
          <h2 id="cf-modal-title" className="cf-modal__title">
            {title}
          </h2>
          <Button variant="ghost" iconOnly onClick={onClose} aria-label="Close modal">
            <X size={18} aria-hidden="true" />
          </Button>
        </div>
        <div className="cf-modal__body">{children}</div>
        {footer && <div className="cf-modal__footer">{footer}</div>}
      </div>
    </div>
  );
}
