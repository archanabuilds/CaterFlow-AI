import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, LogOut, Settings, User } from 'lucide-react';
import { canAccessRoute, ROLE_LABELS } from '../../config/permissions';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../hooks/useToast';
import './layout.css';

function getInitials(name = '') {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('') || 'CF'
  );
}

export default function UserProfileMenu() {
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { addToast } = useToast();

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

  const handleNavigate = (path) => {
    setOpen(false);
    navigate(path);
  };

  const handleSignOutClick = async () => {
    setOpen(false);
    await logout();
    addToast({
      title: 'Signed out',
      message: 'Your session cookie has been cleared.',
      variant: 'info',
    });
    navigate('/login', { replace: true });
  };

  const canOpenSettings = canAccessRoute(user?.role, '/settings');

  return (
    <div className="cf-menu-anchor" ref={menuRef}>
      <button
        type="button"
        className="cf-profile-trigger"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="User account menu"
      >
        <span className="cf-avatar" aria-hidden="true">
          {getInitials(user?.name)}
        </span>
        <span className="cf-profile-trigger__meta">
          <span className="cf-profile-trigger__name">{user?.name || 'User'}</span>
          <span className="cf-profile-trigger__role">
            {ROLE_LABELS[user?.role] || user?.role || 'Staff'}
          </span>
        </span>
        <ChevronDown size={14} color="var(--color-text-muted)" aria-hidden="true" />
      </button>

      {open && (
        <div className="cf-popover cf-popover--compact" role="menu">
          <div
            style={{
              padding: 'var(--space-3) var(--space-4)',
              borderBottom: '1px solid var(--color-border)',
              fontSize: 'var(--text-xs)',
              color: 'var(--color-text-muted)',
            }}
          >
            <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{user?.email}</div>
            <div>Role: {ROLE_LABELS[user?.role] || user?.role}</div>
          </div>

          <div className="cf-popover__list">
            <button
              type="button"
              role="menuitem"
              className="cf-popover__item"
              onClick={() => handleNavigate('/dashboard')}
            >
              <User size={15} aria-hidden="true" />
              <span>Dashboard</span>
            </button>
            {canOpenSettings && (
              <button
                type="button"
                role="menuitem"
                className="cf-popover__item"
                onClick={() => handleNavigate('/settings')}
              >
                <Settings size={15} aria-hidden="true" />
                <span>Business Settings</span>
              </button>
            )}
            <div className="cf-popover__divider" role="separator" />
            <button
              type="button"
              role="menuitem"
              className="cf-popover__item"
              onClick={handleSignOutClick}
            >
              <LogOut size={15} aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
