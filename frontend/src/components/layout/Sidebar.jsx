import { useEffect, useMemo } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { ArrowUpRight, Store, UtensilsCrossed, X } from 'lucide-react';
import { NAV_ITEMS } from '../../config/navigation';
import { canAccessRoute } from '../../config/permissions';
import { useAuth } from '../../hooks/useAuth';
import './layout.css';

export default function Sidebar({ isOpen, onClose }) {
  const { user, business } = useAuth();

  const permittedNavItems = useMemo(
    () => NAV_ITEMS.filter((item) => canAccessRoute(user?.role, item.path)),
    [user?.role]
  );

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

  return (
    <>
      {isOpen && (
        <div
          className="cf-sidebar-backdrop"
          aria-hidden="true"
          onClick={onClose}
        />
      )}

      <aside
        className={`cf-sidebar ${isOpen ? 'cf-sidebar--open' : ''}`.trim()}
        aria-label="Sidebar navigation"
      >
        <div className="cf-sidebar__brand">
          <NavLink to="/dashboard" className="cf-sidebar__brand-link" onClick={onClose}>
            <span className="cf-sidebar__logo" aria-hidden="true">
              <UtensilsCrossed size={18} />
            </span>
            <span className="cf-sidebar__brand-text">
              <span className="cf-sidebar__name">CaterFlow AI</span>
              <span className="cf-sidebar__tenant">
                {business?.name || 'Annapurna Catering'}
              </span>
            </span>
          </NavLink>

          <button
            type="button"
            className="cf-sidebar__close"
            onClick={onClose}
            aria-label="Close navigation menu"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <nav className="cf-sidebar__nav" aria-label="Main modules">
          {permittedNavItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.id}
                to={item.path}
                onClick={onClose}
                className={({ isActive }) =>
                  `cf-sidebar__link ${isActive ? 'cf-sidebar__link--active' : ''}`.trim()
                }
              >
                <Icon size={18} aria-hidden="true" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="cf-sidebar__footer">
          <Link
            to="/customer"
            onClick={onClose}
            className="cf-sidebar__portal-link"
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Store size={15} aria-hidden="true" />
              <span>View Customer Portal</span>
            </span>
            <ArrowUpRight size={14} aria-hidden="true" />
          </Link>
          <div style={{ marginTop: 10 }}>{business?.branchCity || 'Rajahmundry Operations'}</div>
        </div>
      </aside>
    </>
  );
}
