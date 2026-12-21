import { Inbox } from 'lucide-react';
import './ui.css';

export default function EmptyState({
  icon: Icon = Inbox,
  title = 'No items found',
  description = '',
  action = null,
}) {
  return (
    <div className="cf-state">
      <div className="cf-state__icon" aria-hidden="true">
        <Icon size={22} />
      </div>
      <h3 className="cf-state__title">{title}</h3>
      {description && <p className="cf-state__description">{description}</p>}
      {action && <div>{action}</div>}
    </div>
  );
}
