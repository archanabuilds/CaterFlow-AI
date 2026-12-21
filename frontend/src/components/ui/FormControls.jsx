import './extras.css';

export function FormField({ id, label, required = false, error = '', hint = '', children }) {
  return (
    <div className="cf-field">
      {label && (
        <label htmlFor={id} className="cf-field__label">
          {label}
          {required && <span className="cf-field__required">*</span>}
        </label>
      )}
      {children}
      {error ? (
        <span className="cf-field__error" role="alert">
          {error}
        </span>
      ) : hint ? (
        <span className="cf-field__hint">{hint}</span>
      ) : null}
    </div>
  );
}

export function Input({ id, error = false, className = '', ...props }) {
  return (
    <input
      id={id}
      className={`cf-input ${error ? 'cf-input--error' : ''} ${className}`.trim()}
      aria-invalid={error ? 'true' : undefined}
      {...props}
    />
  );
}

export function Select({ id, error = false, className = '', children, ...props }) {
  return (
    <select
      id={id}
      className={`cf-select ${error ? 'cf-select--error' : ''} ${className}`.trim()}
      aria-invalid={error ? 'true' : undefined}
      {...props}
    >
      {children}
    </select>
  );
}

export function Textarea({ id, error = false, className = '', ...props }) {
  return (
    <textarea
      id={id}
      className={`cf-textarea ${error ? 'cf-textarea--error' : ''} ${className}`.trim()}
      aria-invalid={error ? 'true' : undefined}
      {...props}
    />
  );
}
