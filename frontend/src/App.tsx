/**
 * App.tsx
 *
 * Root router. Sets up all application routes with role-based protection.
 *
 * Route structure:
 *   /login                  → LoginPage            (public)
 *   /super-admin/*          → SuperAdminLayout     (protected, role=super_admin)
 *     /super-admin          → SADashboardPage      (Executive HQ Dashboard)
 *     /super-admin/projects → SAProjectsPage       (Projects & Site Admins)
 *     /super-admin/employees → SAEmployeesPage     (Global Employee Master)
 *     /super-admin/business-partners → SABusinessPartnersPage
 *     /super-admin/equipment → SAEquipmentPage     (Global Equipment Master)
 *     /super-admin/trade-groups → SATradeGroupsPage
 *     /super-admin/activity-codes → SAActivityCodesPage
 *     /super-admin/transfers → SATransfersPage     (Inter-project transfers)
 *     /super-admin/settings → SASettingsPage
 *   /admin/*                → AdminLayout          (protected, role=admin|super_admin)
 *     /admin                → AdminDashboardPage
 *     /admin/employees      → EmployeesPage
 *     /admin/equipment      → EquipmentPage
 *     /admin/activity-codes → ActivityCodesPage
 *     /admin/supervisors    → SupervisorsPage
 *     /admin/calendar       → CalendarPage
 *     /admin/assignments    → AssignmentsPage
 *     /admin/reports        → ReportsPage
 *   /supervisor             → SupervisorLayout     (protected, role=supervisor)
 *     index                 → SupervisorFlowPage (4-step daily flow)
 *   *                       → redirect to /login
 */
import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Analytics } from "@vercel/analytics/react";

// Auth
import { useAuth } from './context/AuthContext';
import ProtectedRoute from './features/auth/components/ProtectedRoute';
import LoginPage from './features/auth/pages/LoginPage';

// Layouts
import AdminLayout from './layout/AdminLayout';
import SupervisorLayout from './layout/SupervisorLayout';
import SuperAdminLayout from './layout/SuperAdminLayout';

// Super Admin pages (lazy-loaded)
const SADashboardPage = lazy(() => import('./pages/superadmin/SADashboardPage'));
const SAProjectsPage = lazy(() => import('./pages/superadmin/SAProjectsPage'));
const SAEmployeesPage = lazy(() => import('./pages/superadmin/SAEmployeesPage'));
const SABusinessPartnersPage = lazy(() => import('./pages/superadmin/SABusinessPartnersPage'));
const SAEquipmentPage = lazy(() => import('./pages/superadmin/SAEquipmentPage'));
const SATradeGroupsPage = lazy(() => import('./pages/superadmin/SATradeGroupsPage'));
const SAPriceModelPage = lazy(() => import('./pages/superadmin/SAPriceModelPage'));
const SAActivityCodesPage = lazy(() => import('./pages/superadmin/SAActivityCodesPage'));
const SATransfersPage = lazy(() => import('./pages/superadmin/SATransfersPage'));

//usertable 
const UseTable = lazy(() => import('./components/user'));

// Admin pages (lazy-loaded)
const AdminDashboardPage = lazy(() => import('./pages/AdminDashboardPage'));
const EmployeesPage = lazy(() => import('./pages/EmployeesPage'));
const DirectSiteRegisterPage = lazy(() => import('./pages/DirectSiteRegisterPage'));
const BusinessPartnersPage = lazy(() => import('./pages/BusinessPartnersPage'));
const EquipmentPage = lazy(() => import('./pages/EquipmentPage'));
const ActivityCodesPage = lazy(() => import('./pages/ActivityCodesPage'));
const SupervisorsPage = lazy(() => import('./pages/SupervisorsPage'));
const CalendarPage = lazy(() => import('./pages/CalendarPage'));
const AssignmentsHubPage = lazy(() => import('./pages/AssignmentsHubPage'));
const AdminTimeEntryPage = lazy(() => import('./pages/AdminTimeEntryPage'));
const ApprovalsPage = lazy(() => import('./pages/ApprovalsPage'));
const ReportsPage = lazy(() => import('./pages/ReportsPage'));
const PriceModelPage = lazy(() => import('./pages/PriceModelPage'));
const AdminSettingsPage = lazy(() => import('./pages/AdminSettingsPage'));
const AiAssistantPage = lazy(() => import('./pages/AiAssistantPage'));
const AiDashboardPage = lazy(() => import('./pages/AiDashboardPage'));


//practice 
const PracticePage = lazy(() => import('./pages/practicePage'));

// Theme & Toast
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';

// Supervisor mobile app (lazy-loaded)
const SupervisorMobileApp = lazy(() => import('./features/supervisor/SupervisorMobileApp'));

// Splash Screen & Showcase
import SplashScreen from './components/SplashScreen';
const SplashShowcasePage = lazy(() => import('./pages/SplashShowcasePage'));
const TransferReviewPage = lazy(() => import('./pages/TransferReviewPage'));
import ErrorBoundary from './components/ErrorBoundary';

export default function App() {
  const { isLoading } = useAuth();

  if (isLoading) {
    return (
      <SplashScreen
        indicatorType="dots"
        showSubtitle={true}
      />
    );
  }

  return (
    <ThemeProvider>
      <ToastProvider>
        <BrowserRouter>
        <Analytics />
        <ErrorBoundary>
          <Suspense fallback={<SplashScreen indicatorType="dots" showSubtitle={false} />}>
          <Routes>
            {/* ── Public ─────────────────────────────────────────────────────── */}
            <Route path="/" element={<Navigate to="/login" replace />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/splash" element={<SplashShowcasePage />} />
            <Route path="/transfers/review" element={<TransferReviewPage />} />

            {/* ── Protected User & Supervisor Mobile Previews ──────────────────── */}
            <Route element={<ProtectedRoute allowedRoles={['admin', 'super_admin']} />}>
              <Route path="/users" element={<UseTable />} />
            </Route>
            <Route element={<ProtectedRoute allowedRoles={['supervisor', 'admin', 'super_admin']} />}>
              <Route path="/labour" element={<SupervisorMobileApp />} />
              <Route path="/supervisor-preview" element={<SupervisorMobileApp />} />
            </Route>
          



          {/* ── Admin (protected, role=admin or super_admin) ───────────────── */}
          <Route element={<ProtectedRoute allowedRoles={['admin', 'super_admin']} />}>
            <Route path="/admin" element={<AdminLayout />}>
              <Route index element={<AdminDashboardPage />} />

              {/* Legacy redirect: Projects & Admins is now exclusively in Super Admin portal */}
              <Route path="tenants" element={<Navigate to="/super-admin/projects" replace />} />

              <Route path="employees"         element={<EmployeesPage />} />
              <Route path="employees/direct-register" element={<DirectSiteRegisterPage />} />
              <Route path="business-partners" element={<BusinessPartnersPage />} />
              <Route path="equipment"         element={<EquipmentPage />} />
              <Route path="activity-codes" element={<ActivityCodesPage />} />
              <Route path="supervisors"   element={<SupervisorsPage />} />
              <Route path="calendar"      element={<CalendarPage />} />
              <Route path="assignments" element={<Navigate to="/admin/assignments/labour" replace />} />
              <Route path="assignments/labour"    element={<AssignmentsHubPage defaultTab="labour" />} />
              <Route path="assignments/operator"   element={<AssignmentsHubPage defaultTab="operator" />} />
              <Route path="assignments/equipment"  element={<AssignmentsHubPage defaultTab="equipment" />} />
              <Route path="time-entry"     element={<AdminTimeEntryPage />} />
              <Route path="adminTimeEnty"  element={<Navigate to="/admin/time-entry" replace />} />
              <Route path="approvals"     element={<ApprovalsPage />} />
              <Route path="reports"       element={<ReportsPage />} />
              <Route path="price-model"   element={<PriceModelPage />} />
              <Route path="ai-assistant"  element={<AiAssistantPage />} />
              <Route path="ai-reports"    element={<AiDashboardPage />} />
              <Route path="settings"      element={<AdminSettingsPage />} />
            </Route>
          </Route>

          {/* ── Super Admin (protected, role=super_admin only) ──────────────── */}
          <Route element={<ProtectedRoute allowedRoles={['super_admin']} />}>
            <Route path="/super-admin" element={<SuperAdminLayout />}>
              <Route index                  element={<SADashboardPage />} />
              <Route path="dashboard"       element={<SADashboardPage />} />
              <Route path="projects"        element={<SAProjectsPage />} />
              <Route path="employees"       element={<SAEmployeesPage />} />
              <Route path="business-partners" element={<SABusinessPartnersPage />} />
              <Route path="equipment"       element={<SAEquipmentPage />} />
              <Route path="trade-groups"    element={<SATradeGroupsPage />} />
              <Route path="price-model"     element={<SAPriceModelPage />} />
              <Route path="activity-codes"  element={<SAActivityCodesPage />} />
              <Route path="transfers"       element={<SATransfersPage />} />
              <Route path="ai-assistant"    element={<AiAssistantPage />} />
              <Route path="ai-reports"      element={<AiDashboardPage />} />
              <Route path="settings"        element={<Navigate to="/super-admin" replace />} />
            </Route>
          </Route>

          {/* ── Supervisor (protected, role=supervisor, admin, super_admin) ──── */}
          <Route element={<ProtectedRoute allowedRoles={['supervisor', 'admin', 'super_admin']} />}>
            <Route path="/supervisor" element={<SupervisorLayout />}>
              <Route index element={<SupervisorMobileApp />} />
            </Route>
          </Route>

          {/*practice section  */}
          <Route path='/pr' element={<PracticePage/>}/>
          
          


          {/* ── Fallback: everything else → /login ─────────────────────────── */}
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
        </Suspense>
      </ErrorBoundary>
    </BrowserRouter>
      </ToastProvider>
  </ThemeProvider>
  );
}
