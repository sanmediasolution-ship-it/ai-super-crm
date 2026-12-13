import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './lib/auth';
import { ThemeProvider } from './lib/theme';
import { ToastProvider } from './components/ui';
import { AppShell } from './components/AppShell';
import Register from './pages/Register';
import Pricing from './pages/Pricing';
import Login from './pages/Login';
import VerifyEmail from './pages/VerifyEmail';
import { ForgotPassword, ResetPassword } from './pages/ForgotReset';
import Onboarding from './pages/Onboarding';
import Dashboard from './pages/Dashboard';
import Subscription from './pages/Subscription';
import Settings from './pages/Settings';
import Support from './pages/Support';
import Trash from './pages/Trash';
import ModulePlaceholder from './pages/ModulePlaceholder';
import Customers from './pages/crm/Customers';
import Leads from './pages/crm/Leads';
import Appointments from './pages/crm/Appointments';
import CalendarPage from './pages/crm/Calendar';
import Invoices from './pages/crm/Invoices';
import Payments from './pages/crm/Payments';
import Inventory from './pages/crm/Inventory';
import Memberships from './pages/crm/Memberships';
import Reports from './pages/crm/Reports';
import Automations from './pages/crm/Automations';
import Assistant from './pages/crm/Assistant';
import Integrations from './pages/crm/Integrations';
import Notifications from './pages/crm/Notifications';
import { Branches, Professionals, Services, Staff } from './pages/crm/Workspace';
import { AdminLogin, AdminProvider, AdminShell } from './admin/AdminShell';
import { Billing, Businesses, Overview, SupportAdmin, System, UsersPage } from './admin/pages';

export default function App() {
  return (
    <ThemeProvider><ToastProvider><BrowserRouter><AuthProvider><AdminProvider>
      <Routes>
        <Route path="/" element={<Navigate to="/app" replace />} />
        <Route path="/register" element={<Register />} />
        <Route path="/pricing" element={<Pricing />} />
        <Route path="/login" element={<Login />} />
        <Route path="/verify-email" element={<VerifyEmail />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/app/onboarding" element={<Onboarding />} />
        <Route path="/app" element={<AppShell />}>
          <Route index element={<Dashboard />} />
          <Route path="subscription" element={<Subscription />} />
          <Route path="settings" element={<Settings />} />
          <Route path="support" element={<Support />} />
          <Route path="trash" element={<Trash />} />
          <Route path="customers" element={<Customers />} />
          <Route path="leads" element={<Leads />} />
          <Route path="appointments" element={<Appointments />} />
          <Route path="calendar" element={<CalendarPage />} />
          <Route path="services" element={<Services />} />
          <Route path="professionals" element={<Professionals />} />
          <Route path="staff" element={<Staff />} />
          <Route path="branches" element={<Branches />} />
          <Route path="invoices" element={<Invoices />} /><Route path="payments" element={<Payments />} /><Route path="inventory" element={<Inventory />} />
          <Route path="memberships" element={<Memberships />} /><Route path="reports" element={<Reports />} /><Route path="notifications" element={<Notifications />} /><Route path="integrations" element={<Integrations />} /><Route path="ai_assistant" element={<Assistant />} /><Route path="automations" element={<Automations />} />
          <Route path=":module" element={<ModulePlaceholder />} />
        </Route>
        <Route path="/admin/login" element={<AdminLogin />} />
        <Route path="/admin" element={<AdminShell />}>
          <Route index element={<Overview />} /><Route path="businesses" element={<Businesses />} /><Route path="billing" element={<Billing />} />
          <Route path="users" element={<UsersPage />} /><Route path="support" element={<SupportAdmin />} /><Route path="system" element={<System />} />
        </Route>
        <Route path="*" element={<Navigate to="/app" replace />} />
      </Routes>
    </AdminProvider></AuthProvider></BrowserRouter></ToastProvider></ThemeProvider>
  );
}
