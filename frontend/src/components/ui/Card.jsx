import './ui.css';

export function Card({ children, className = '', ...props }) {
  return (
    <div className={`cf-card ${className}`.trim()} {...props}>
      {children}
    </div>
  );
}

export function CardHeader({ title, description, actions = null, children, className = '' }) {
  return (
    <div className={`cf-card__header ${className}`.trim()}>
      <div>
        {title && <h2 className="cf-card__title">{title}</h2>}
        {description && <p className="cf-card__description">{description}</p>}
        {children}
      </div>
      {actions && <div>{actions}</div>}
    </div>
  );
}

export function CardBody({ children, className = '' }) {
  return <div className={`cf-card__body ${className}`.trim()}>{children}</div>;
}

export function CardFooter({ children, className = '' }) {
  return <div className={`cf-card__footer ${className}`.trim()}>{children}</div>;
}
