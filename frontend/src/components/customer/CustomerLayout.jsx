import React, { useEffect, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { ChefHat, Menu, Phone, Mail, MapPin, Sparkles, X } from 'lucide-react';
import { publicApi } from '../../services/api';
import { Button } from '../ui';
import { CustomerAssistantDrawer } from './CustomerAssistantDrawer';
import './CustomerPortal.css';

const NAV_ITEMS = [
  { to: '/customer', label: 'Home', end: true },
  { to: '/customer/packages', label: 'Packages' },
  { to: '/customer/menu', label: 'Food Catalogue' },
  { to: '/customer/order', label: 'Customize & Order' },
  { to: '/customer/track', label: 'Track Order' },
];

export function CustomerLayout() {
  const [storefront, setStorefront] = useState(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    let active = true;
    publicApi
      .getBusiness()
      .then((res) => {
        if (active) setStorefront(res);
      })
      .catch(() => {
        // Pages display detailed error/retry states individually
      });
    return () => {
      active = false;
    };
  }, []);

  const business = storefront?.business;
  const brandName = business?.name || 'CaterFlow Culinary Services';

  return (
    <div className="cp-shell">
      <header className="cp-header">
        <div className="cp-container cp-header__inner">
          <Link to="/customer" className="cp-brand" onClick={() => setMobileNavOpen(false)}>
            <span className="cp-brand__mark" aria-hidden="true">
              <ChefHat size={20} />
            </span>
            <span className="cp-brand__text">
              <span className="cp-brand__name">{brandName}</span>
              <span className="cp-brand__city">
                {business?.branchCity
                  ? `${business.branchCity} • Event & Bespoke Catering`
                  : 'Event & Bespoke Catering'}
              </span>
            </span>
          </Link>

          <nav className="cp-nav" aria-label="Customer portal navigation">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `cp-nav__link ${isActive ? 'cp-nav__link--active' : ''}`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="cp-header__actions">
            {storefront?.isDemo && (
              <span className="cp-demo-pill" title="Preview data running in Demo Mode">
                <Sparkles size={13} /> DEMO CATALOGUE
              </span>
            )}
            <Link to="/customer/order" className="cp-header__desktop-cta">
              <Button variant="primary" size="sm">
                Plan Your Event
              </Button>
            </Link>
            <button
              type="button"
              className="cp-menu-btn"
              aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileNavOpen}
              onClick={() => setMobileNavOpen((prev) => !prev)}
            >
              {mobileNavOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        </div>

        <nav
          className={`cp-mobile-nav ${mobileNavOpen ? 'cp-mobile-nav--open' : ''}`}
          aria-label="Mobile customer navigation"
        >
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={() => setMobileNavOpen(false)}
              className={({ isActive }) =>
                `cp-nav__link ${isActive ? 'cp-nav__link--active' : ''}`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
      </header>

      <main className="cp-main">
        <Outlet context={{ storefront }} />
      </main>

      <footer className="cp-footer">
        <div className="cp-container cp-footer__grid">
          <div>
            <div style={{ fontWeight: 700, fontSize: 'var(--text-lg)', marginBottom: 8 }}>
              {brandName}
            </div>
            <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--color-sidebar-text-muted)', lineHeight: 1.6 }}>
              Tailored Veg &amp; Non-Veg catering menus crafted fresh for weddings, corporate
              gatherings, and family celebrations.
            </p>
          </div>

          <div className="cf-stack" style={{ gap: 8 }}>
            <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>Explore Portal</div>
            {NAV_ITEMS.map((item) => (
              <Link key={item.to} to={item.to} className="cp-footer__link">
                {item.label}
              </Link>
            ))}
            <Link to="/login" className="cp-footer__link">
              Staff &amp; Admin Login
            </Link>
          </div>

          <div className="cf-stack" style={{ gap: 8 }}>
            <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>Contact &amp; Venue Desk</div>
            {business?.phone && (
              <span className="cp-footer__link" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                <Phone size={14} /> {business.phone}
              </span>
            )}
            {business?.email && (
              <span className="cp-footer__link" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                <Mail size={14} /> {business.email}
              </span>
            )}
            {business?.address && (
              <span className="cp-footer__link" style={{ display: 'inline-flex', gap: 6, alignItems: 'flex-start' }}>
                <MapPin size={14} style={{ flexShrink: 0, marginTop: 2 }} /> {business.address}
              </span>
            )}
          </div>
        </div>
      </footer>

      <CustomerAssistantDrawer
        business={business}
        isDemo={Boolean(storefront?.isDemo)}
      />
    </div>
  );
}
