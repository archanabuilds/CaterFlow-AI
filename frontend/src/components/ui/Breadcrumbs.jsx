import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import './ui.css';

export default function Breadcrumbs({ items = [] }) {
  if (!items.length) return null;

  return (
    <nav className="cf-breadcrumbs" aria-label="Breadcrumb">
      <ol className="cf-breadcrumbs__list">
        {items.map((item, idx) => {
          const isLast = idx === items.length - 1;
          return (
            <li key={`${item.label}-${idx}`} className="cf-breadcrumbs__item">
              {idx > 0 && <ChevronRight size={13} aria-hidden="true" />}
              {!isLast && item.to ? (
                <Link to={item.to} className="cf-breadcrumbs__link">
                  {item.label}
                </Link>
              ) : (
                <span className="cf-breadcrumbs__current" aria-current={isLast ? 'page' : undefined}>
                  {item.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
