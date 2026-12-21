import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import ProtectedRoute from './components/auth/ProtectedRoute';
import { AppLayout } from './components/layout';
import { AuthProvider } from './context/AuthContext';
import { CateringDataProvider } from './context/CateringDataContext';
import { ToastProvider } from './context/ToastContext';
import AIAgentPage from './pages/AIAgentPage';
import AcceptInvitePage from './pages/auth/AcceptInvitePage';
import BulkDiscountsPage from './pages/BulkDiscountsPage';
import LoginPage from './pages/auth/LoginPage';
import RegisterOwnerPage from './pages/auth/RegisterOwnerPage';
import { CustomerLayout } from './components/customer/CustomerLayout';
import { CustomerLandingPage } from './pages/customer/CustomerLandingPage';
import { CustomerPackagesPage } from './pages/customer/CustomerPackagesPage';
import { CustomerMenuPage } from './pages/customer/CustomerMenuPage';
import { CustomerOrderEntryPage } from './pages/customer/CustomerOrderEntryPage';
import { CustomerTrackOrderPage } from './pages/customer/CustomerTrackOrderPage';
import DashboardPage from './pages/DashboardPage';
import EventCalendarPage from './pages/EventCalendarPage';
import InventoryPage from './pages/InventoryPage';
import MenuRecipesPage from './pages/MenuRecipesPage';
import OrdersPage from './pages/OrdersPage';
import ProcurementPage from './pages/ProcurementPage';
import ReportsPage from './pages/ReportsPage';
import SettingsPage from './pages/SettingsPage';
import StaffTasksPage from './pages/StaffTasksPage';

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <CateringDataProvider>
          <BrowserRouter>
            <Routes>
              {/* Public customer catering portal routes (separate layout, no admin sidebar) */}
              <Route path="/customer" element={<CustomerLayout />}>
                <Route index element={<CustomerLandingPage />} />
                <Route path="packages" element={<CustomerPackagesPage />} />
                <Route path="menu" element={<CustomerMenuPage />} />
                <Route path="order" element={<CustomerOrderEntryPage />} />
                <Route path="track" element={<CustomerTrackOrderPage />} />
              </Route>

              {/* Public authentication routes */}
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterOwnerPage />} />
              <Route path="/register-owner" element={<RegisterOwnerPage />} />
              <Route path="/accept-invite" element={<AcceptInvitePage />} />

              {/* Protected application routes */}
              <Route
                element={
                  <ProtectedRoute>
                    <AppLayout />
                  </ProtectedRoute>
                }
              >
                <Route index element={<Navigate to="/dashboard" replace />} />
                <Route path="/dashboard" element={<DashboardPage />} />
                <Route
                  path="/ai-agent"
                  element={
                    <ProtectedRoute allowedRoles={['owner', 'manager']}>
                      <AIAgentPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/orders"
                  element={
                    <ProtectedRoute allowedRoles={['owner', 'manager']}>
                      <OrdersPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/menu-recipes"
                  element={
                    <ProtectedRoute allowedRoles={['owner', 'manager', 'kitchen_staff']}>
                      <MenuRecipesPage />
                    </ProtectedRoute>
                  }
                />
                <Route path="/packages" element={<Navigate to="/menu-recipes?tab=packages" replace />} />
                <Route
                  path="/bulk-discounts"
                  element={
                    <ProtectedRoute allowedRoles={['owner', 'manager']}>
                      <BulkDiscountsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/inventory"
                  element={
                    <ProtectedRoute allowedRoles={['owner', 'manager', 'inventory_staff']}>
                      <InventoryPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/procurement"
                  element={
                    <ProtectedRoute allowedRoles={['owner', 'manager', 'inventory_staff']}>
                      <ProcurementPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/staff-tasks"
                  element={
                    <ProtectedRoute allowedRoles={['owner', 'manager', 'kitchen_staff']}>
                      <StaffTasksPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/event-calendar"
                  element={
                    <ProtectedRoute allowedRoles={['owner', 'manager', 'kitchen_staff']}>
                      <EventCalendarPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/reports"
                  element={
                    <ProtectedRoute allowedRoles={['owner', 'manager']}>
                      <ReportsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/settings"
                  element={
                    <ProtectedRoute allowedRoles={['owner']}>
                      <SettingsPage />
                    </ProtectedRoute>
                  }
                />
                <Route path="*" element={<Navigate to="/dashboard" replace />} />
              </Route>
            </Routes>
          </BrowserRouter>
        </CateringDataProvider>
      </AuthProvider>
    </ToastProvider>
  );
}
