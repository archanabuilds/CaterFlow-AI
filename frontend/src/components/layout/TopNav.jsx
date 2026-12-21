import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Menu } from 'lucide-react';
import { NAV_ITEMS } from '../../config/navigation';
import { canAccessRoute } from '../../config/permissions';
import { useAuth } from '../../hooks/useAuth';
import { useCateringData } from '../../hooks/useCateringData';
import { ordersApi } from '../../services/api';
import { Badge, SearchField } from '../ui';
import NotificationMenu from './NotificationMenu';
import UserProfileMenu from './UserProfileMenu';
import './layout.css';

export default function TopNav({ onOpenMobileMenu }) {
  const [query, setQuery] = useState('');
  const [portalEnquiryAlerts, setPortalEnquiryAlerts] = useState([]);
  const [readPortalIds, setReadPortalIds] = useState(() => {
    try {
      const saved = sessionStorage.getItem('cf_read_portal_alerts');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const navigate = useNavigate();
  const location = useLocation();
  const { user, isDemoMode } = useAuth();
  const { notifications, markAllNotificationsRead } = useCateringData();

  useEffect(() => {
    if (!['owner', 'manager'].includes(user?.role)) return undefined;
    let active = true;
    ordersApi
      .list({ orderStatus: 'Enquiry' })
      .then((res) => {
        if (!active) return;
        const portal = (res?.data || []).filter(
          (o) => (o.orderSource || 'ADMIN') === 'CUSTOMER_PORTAL'
        );
        setPortalEnquiryAlerts(
          portal.slice(0, 6).map((o) => ({
            id: `portal-${o.id}`,
            orderId: o.id,
            title: `Customer Portal Enquiry: ${o.orderNumber} — ${o.customerName} (${o.guestCount} guests)`,
            time: `${o.eventDate} • ${o.eventType}`,
            href: `/orders?source=CUSTOMER_PORTAL&orderId=${o.id}`,
          }))
        );
      })
      .catch(() => {
        // Non-blocking header poll
      });
    return () => {
      active = false;
    };
  }, [user?.role, location.pathname]);

  const combinedNotifications = useMemo(() => {
    const readSet = new Set(readPortalIds);
    const enrichedPortal = portalEnquiryAlerts.map((item) => ({
      ...item,
      read: readSet.has(item.id),
    }));
    return [...enrichedPortal, ...notifications];
  }, [portalEnquiryAlerts, readPortalIds, notifications]);

  const handleMarkAllRead = () => {
    markAllNotificationsRead();
    if (portalEnquiryAlerts.length > 0) {
      const nextIds = Array.from(
        new Set([...readPortalIds, ...portalEnquiryAlerts.map((item) => item.id)])
      );
      setReadPortalIds(nextIds);
      try {
        sessionStorage.setItem('cf_read_portal_alerts', JSON.stringify(nextIds));
      } catch {
        // Ignore storage restrictions
      }
    }
  };

  const handleNotificationClick = (item) => {
    if (item?.id?.startsWith('portal-') && !readPortalIds.includes(item.id)) {
      const nextIds = [...readPortalIds, item.id];
      setReadPortalIds(nextIds);
      try {
        sessionStorage.setItem('cf_read_portal_alerts', JSON.stringify(nextIds));
      } catch {
        // Ignore storage restrictions
      }
    }
    if (item?.href) {
      navigate(item.href);
    }
  };

  const matchingModules = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return [];
    return NAV_ITEMS.filter(
      (item) =>
        canAccessRoute(user?.role, item.path) &&
        (item.label.toLowerCase().includes(trimmed) ||
          item.description.toLowerCase().includes(trimmed))
    );
  }, [query, user?.role]);

  const handleSelectModule = (path) => {
    setQuery('');
    navigate(path);
  };

  return (
    <header className="cf-topnav">
      <div className="cf-topnav__left">
        <button
          type="button"
          className="cf-topnav__menu-btn"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
        >
          <Menu size={20} aria-hidden="true" />
        </button>

        <div className="cf-topnav__search-wrap">
          <SearchField
            id="global-module-search"
            label="Quick jump to module"
            placeholder="Jump to permitted module..."
            value={query}
            onChange={setQuery}
          />

          {query.trim() && (
            <div className="cf-topnav__search-results" role="listbox" aria-label="Matching modules">
              {matchingModules.length > 0 ? (
                matchingModules.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      className="cf-topnav__search-item"
                      onClick={() => handleSelectModule(item.path)}
                    >
                      <Icon size={15} color="var(--color-primary)" aria-hidden="true" />
                      <span>{item.label}</span>
                    </button>
                  );
                })
              ) : (
                <div
                  style={{
                    padding: 'var(--space-2) var(--space-3)',
                    fontSize: 'var(--text-xs)',
                    color: 'var(--color-text-muted)',
                  }}
                >
                  No matching permitted modules found.
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="cf-topnav__actions">
        {isDemoMode && (
          <Badge variant="warning" dot>
            DEMO MODE
          </Badge>
        )}
        <NotificationMenu
          notifications={combinedNotifications}
          onMarkAllRead={handleMarkAllRead}
          onItemClick={handleNotificationClick}
        />
        <UserProfileMenu />
      </div>
    </header>
  );
}
