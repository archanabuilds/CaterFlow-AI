import { Loader2 } from 'lucide-react';
import './ui.css';

export default function Button({
  children,
  variant = 'primary',
  size = 'md',
  type = 'button',
  loading = false,
  disabled = false,
  iconOnly = false,
  leftIcon = null,
  rightIcon = null,
  className = '',
  ...props
}) {
  const classes = [
    'cf-btn',
    `cf-btn--${variant}`,
    `cf-btn--${size}`,
    iconOnly ? 'cf-btn--icon' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type={type}
      className={classes}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <Loader2 size={16} className="cf-spin" aria-hidden="true" /> : leftIcon}
      {children}
      {!loading && rightIcon}
    </button>
  );
}
