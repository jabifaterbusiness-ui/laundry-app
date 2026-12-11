import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";
import { RequireAuth } from "./routes/RequireAuth.js";
import { ChatAlertManager } from "./components/chat/ChatAlertManager.js";
import { AppShell } from "./components/layout/AppShell.js";
import { OfflineSyncManager } from "./components/offline-sync/OfflineSyncManager.js";
import { OfflineSubscriptionPaymentManager } from "./components/offline-sync/OfflineSubscriptionPaymentManager.js";
import { SensitiveAuthorizationManager } from "./components/auth/SensitiveAuthorizationManager.js";
import { SensitiveAuthorizationProvider } from "./components/auth/SensitiveAuthorizationProvider.js";
import { StaffAccessSessionManager } from "./components/auth/StaffAccessSessionManager.js";

const ForgotPasswordPage = lazy(() =>
  import("./pages/auth/ForgotPasswordPage.js").then((module) => ({ default: module.ForgotPasswordPage })),
);

const LoginPage = lazy(() =>
  import("./pages/auth/LoginPage.js").then((module) => ({ default: module.LoginPage })),
);

const BusinessRegistrationPage = lazy(() =>
  import("./pages/auth/BusinessRegistrationPage.js").then((module) => ({ default: module.BusinessRegistrationPage })),
);

const ResetPasswordPage = lazy(() =>
  import("./pages/auth/ResetPasswordPage.js").then((module) => ({ default: module.ResetPasswordPage })),
);

const SetupPage = lazy(() =>
  import("./pages/auth/SetupPage.js").then((module) => ({ default: module.SetupPage })),
);

const DashboardPage = lazy(() =>
  import("./pages/DashboardPage.js").then((module) => ({ default: module.DashboardPage })),
);

const CustomersPage = lazy(() =>
  import("./pages/customers/CustomersPage.js").then((module) => ({ default: module.CustomersPage })),
);

const CustomerGroupsPage = lazy(() =>
  import("./pages/customers/CustomerGroupsPage.js").then((module) => ({ default: module.CustomerGroupsPage })),
);

const CustomerDetailsPage = lazy(() =>
  import("./pages/customers/CustomerDetailsPage.js").then((module) => ({ default: module.CustomerDetailsPage })),
);

const CustomerWorkstationPage = lazy(() =>
  import("./pages/customers/CustomerWorkstationPage.js").then((module) => ({ default: module.CustomerWorkstationPage })),
);

const DataManagementPage = lazy(() =>
  import("./pages/DataManagementPage.js").then((module) => ({ default: module.DataManagementPage })),
);

const ServicesPage = lazy(() =>
  import("./pages/services/ServicesPage.js").then((module) => ({ default: module.ServicesPage })),
);

const ColorsPage = lazy(() =>
  import("./pages/colors/ColorsPage.js").then((module) => ({ default: module.ColorsPage })),
);

const OrdersPage = lazy(() =>
  import("./pages/orders/OrdersPage.js").then((module) => ({ default: module.OrdersPage })),
);

const InvoicesPage = lazy(() =>
  import("./pages/invoices/InvoicesPage.js").then((module) => ({ default: module.InvoicesPage })),
);

const PaymentsPage = lazy(() =>
  import("./pages/payments/PaymentsPage.js").then((module) => ({ default: module.PaymentsPage })),
);

const InventoryPage = lazy(() =>
  import("./pages/inventory/InventoryPage.js").then((module) => ({ default: module.InventoryPage })),
);

const UsersPage = lazy(() =>
  import("./pages/users/UsersPage.js").then((module) => ({ default: module.UsersPage })),
);

const PermissionsPage = lazy(() =>
  import("./pages/users/PermissionsPage.js").then((module) => ({ default: module.PermissionsPage })),
);

const ReportsPage = lazy(() =>
  import("./pages/reports/ReportsPage.js").then((module) => ({ default: module.ReportsPage })),
);

const FinancePage = lazy(() =>
  import("./pages/finance/FinancePage.js").then((module) => ({ default: module.FinancePage })),
);

const PayrollPage = lazy(() =>
  import("./pages/payroll/PayrollPage.js").then((module) => ({ default: module.PayrollPage })),
);

const PayrollFinancialPage = lazy(() =>
  import("./pages/payroll/PayrollFinancialPage.js").then((module) => ({ default: module.PayrollFinancialPage })),
);

const SubscriptionPage = lazy(() =>
  import("./pages/subscriptions/SubscriptionPage.js").then((module) => ({ default: module.SubscriptionPage })),
);

const PlatformOwnerPage = lazy(() =>
  import("./pages/platform/PlatformOwnerPage.js").then((module) => ({ default: module.PlatformOwnerPage })),
);

const SuspiciousActivityPage = lazy(() =>
  import("./pages/security/SuspiciousActivityPage.js").then((module) => ({ default: module.SuspiciousActivityPage })),
);

const BusinessSettingsPage = lazy(() =>
  import("./pages/business/BusinessSettingsPage.js").then((module) => ({ default: module.BusinessSettingsPage })),
);

const BranchesPage = lazy(() =>
  import("./pages/branches/BranchesPage.js").then((module) => ({ default: module.BranchesPage })),
);

const BranchSharingPage = lazy(() =>
  import("./pages/branches/BranchSharingPage.js").then((module) => ({ default: module.BranchSharingPage })),
);

const AccountPage = lazy(() =>
  import("./pages/account/AccountPage.js").then((module) => ({ default: module.AccountPage })),
);

const HelpCentrePage = lazy(() =>
  import("./pages/help/HelpCentrePage.js").then((module) => ({ default: module.HelpCentrePage })),
);

const InboxPage = lazy(() =>
  import("./pages/inbox/InboxPage.js").then((module) => ({ default: module.InboxPage })),
);

const CommunicationsPage = lazy(() =>
  import("./pages/communications/CommunicationsPage.js").then((module) => ({ default: module.CommunicationsPage })),
);

const ChatPage = lazy(() =>
  import("./pages/chat/ChatPage.js").then((module) => ({ default: module.ChatPage })),
);

function RouteLoading() {
  return (
    <div className="app-route-loading" role="status">
      Loading LaundryAngel…
    </div>
  );
}

function AuthenticatedLayout() {
  return (
    <RequireAuth>
      <SensitiveAuthorizationProvider>
        <ChatAlertManager />
        <OfflineSyncManager />
        <OfflineSubscriptionPaymentManager />
        <SensitiveAuthorizationManager />
        <StaffAccessSessionManager />
        <AppShell>
          <Suspense fallback={<RouteLoading />}>
            <Routes>
              <Route path="/" element={<DashboardPage />} />
              <Route path="/data-management" element={<DataManagementPage />} />
              <Route path="/customers" element={<CustomersPage />} />
              <Route path="/customers/groups" element={<CustomerGroupsPage />} />
              <Route path="/customers/:id" element={<CustomerDetailsPage />} />
              <Route path="/customer-workstation" element={<CustomerWorkstationPage />} />
              <Route path="/services" element={<ServicesPage />} />
              <Route path="/communications" element={<CommunicationsPage />} />
              <Route path="/chat" element={<ChatPage />} />
              <Route path="/colors" element={<ColorsPage />} />
              <Route path="/orders" element={<OrdersPage />} />
              <Route path="/order-management" element={<OrdersPage />} />
              <Route path="/invoices" element={<InvoicesPage />} />
              <Route path="/payments" element={<PaymentsPage />} />
              <Route path="/inventory" element={<InventoryPage />} />
              <Route path="/users" element={<UsersPage />} />
              <Route path="/permissions" element={<PermissionsPage />} />
              <Route path="/reports" element={<ReportsPage />} />
              <Route path="/finance" element={<FinancePage />} />
              <Route path="/payroll" element={<PayrollPage />} />
              <Route path="/payroll/financial" element={<PayrollFinancialPage />} />
              <Route path="/subscription" element={<SubscriptionPage />} />
              <Route path="/platform" element={<PlatformOwnerPage />} />
              <Route path="/security/suspicious-activity" element={<SuspiciousActivityPage />} />
              <Route path="/business/settings" element={<BusinessSettingsPage />} />
              <Route path="/branches" element={<BranchesPage />} />
              <Route path="/branches/sharing" element={<BranchSharingPage />} />
              <Route path="/account" element={<AccountPage />} />
              <Route path="/help" element={<HelpCentrePage />} />
              <Route path="/inbox" element={<InboxPage />} />
            </Routes>
          </Suspense>
        </AppShell>
      </SensitiveAuthorizationProvider>
    </RequireAuth>
  );
}

export function App() {
  return (
    <Suspense fallback={<RouteLoading />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register-business" element={<BusinessRegistrationPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/setup" element={<SetupPage />} />
        <Route path="*" element={<AuthenticatedLayout />} />
      </Routes>
    </Suspense>
  );
}
