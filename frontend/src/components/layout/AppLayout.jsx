import { useState } from 'react';
import { Outlet } from 'react-router-dom';
import Sidebar from './Sidebar';
import TopNav from './TopNav';
import { ToastContainer } from '../ui';
import './layout.css';

export default function AppLayout() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className="cf-shell">
      <Sidebar isOpen={mobileMenuOpen} onClose={() => setMobileMenuOpen(false)} />

      <div className="cf-main-column">
        <TopNav onOpenMobileMenu={() => setMobileMenuOpen(true)} />
        <main className="cf-main-content">
          <Outlet />
        </main>
      </div>

      <ToastContainer />
    </div>
  );
}
