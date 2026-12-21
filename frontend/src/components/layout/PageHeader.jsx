import { Breadcrumbs } from '../ui';
import './layout.css';

export default function PageHeader({ title, subtitle = '', breadcrumbs = [], actions = null }) {
  return (
    <div className="cf-page-header">
      <div>
        {breadcrumbs.length > 0 && <Breadcrumbs items={breadcrumbs} />}
        <h1 className="cf-page-header__title">{title}</h1>
        {subtitle && <p className="cf-page-header__subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="cf-page-header__actions">{actions}</div>}
    </div>
  );
}
