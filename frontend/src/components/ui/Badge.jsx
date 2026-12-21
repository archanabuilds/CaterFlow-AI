import './ui.css';

export default function Badge({ children, variant = 'neutral', dot = false, className = '' }) {
  return (
    <span className={`cf-badge cf-badge--${variant} ${className}`.trim()}>
      {dot && <span className="cf-badge__dot" aria-hidden="true" />}
      {children}
    </span>
  );
}
