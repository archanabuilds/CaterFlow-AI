import { useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { Badge, Button, EmptyState } from '../ui';
import './layout.css';

export default function NotificationMenu({ notifications = [], onMarkAllRead, onItemClick }) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);

  const unreadCount = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    if (!open) return undefined;

    const handleOutsideClick = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div className="cf-menu-anchor" ref={menuRef}>
      <button
        type="button"
        className="cf-icon-trigger"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label="Notifications"
      >
        <Bell size={18} aria-hidden="true" />
        {unreadCount > 0 && <span className="cf-icon-trigger__dot" aria-hidden="true" />}
      </button>

      {open && (
        <div className="cf-popover" role="region" aria-label="Notifications panel">
          <div className="cf-popover__header">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-2)' }}>
              Notifications
              {unreadCount > 0 && <Badge variant="info">{unreadCount}</Badge>}
            </span>
            {unreadCount > 0 && onMarkAllRead && (
              <Button
                variant="ghost"
                size="sm"
                leftIcon={<CheckCheck size={14} />}
                onClick={onMarkAllRead}
              >
                Mark read
              </Button>
            )}
          </div>

          {notifications.length === 0 ? (
            <EmptyState
              icon={Bell}
              title="No notifications"
              description="Operational alerts and approval requests will appear here."
            />
          ) : (
            <div className="cf-popover__list">
              {notifications.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  onClick={() => {
                    onItemClick?.(item);
                    if (item.href) setOpen(false);
                  }}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    border: 'none',
                    cursor: item.href || onItemClick ? 'pointer' : 'default',
                    padding: 'var(--space-2) var(--space-3)',
                    borderRadius: 'var(--radius-sm)',
                    backgroundColor: item.read ? 'transparent' : 'var(--color-primary-soft)',
                  }}
                >
                  <div style={{ fontSize: 'var(--text-sm)', fontWeight: 'var(--font-medium)', color: 'var(--color-text-primary)' }}>
                    {item.title}
                  </div>
                  {item.time && (
                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                      {item.time}
                    </div>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
