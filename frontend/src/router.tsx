import { createBrowserRouter, Navigate } from "react-router-dom";
import { LoginPage } from "./features/auth/LoginPage";
import { LandingPage } from "./features/landing/LandingPage";
import { RegisterPage } from "./features/auth/RegisterPage";
import { UserShell } from "./components/layout/UserShell";
import { AdminShell } from "./components/layout/AdminShell";
import { DashboardPage } from "./features/dashboard/DashboardPage";
import { AdminDashboardPage } from "./features/admin/AdminDashboardPage";
import { AdminSettingsPage } from "./features/admin/AdminSettingsPage";
import { DepositQueuePage } from "./features/admin/DepositQueuePage";
import { DepositDetailPage } from "./features/admin/DepositDetailPage";
import { UsersPage } from "./features/admin/UsersPage";
import { UserDetailPage } from "./features/admin/UserDetailPage";
import { KycQueuePage } from "./features/admin/KycQueuePage";
import { ReferralRulesPage } from "./features/admin/ReferralRulesPage";
import { NotificationsPage } from "./features/notifications/NotificationsPage";
import { BuyPage } from "./features/buy/BuyPage";
import { InvestPage } from "./features/invest/InvestPage";
import { AddMoneyPage } from "./features/wallet/AddMoneyPage";
import { ProfilePage } from "./features/profile/ProfilePage";
import { ReferralsPage } from "./features/referrals/ReferralsPage";
import { DepositsPage } from "./features/deposits/DepositsPage";
import { DepositDetailPage as UserDepositDetailPage } from "./features/deposits/DepositDetailPage";
import { WithdrawalsPage } from "./features/withdrawals/WithdrawalsPage";
import { WalletPage } from "./features/wallet/WalletPage";
import { WithdrawalQueuePage } from "./features/admin/WithdrawalQueuePage";
import { ForgotPasswordPage } from "./features/auth/ForgotPasswordPage";
import { PasswordResetQueuePage } from "./features/admin/PasswordResetQueuePage";
import { AuditLogPage } from "./features/admin/AuditLogPage";
import { ReportsPage } from "./features/admin/ReportsPage";
import { AuthGuard } from "./AuthGuard";
import { MaintenanceGate } from "./components/MaintenanceGate";

export const router = createBrowserRouter([
  {
    // Wraps the whole app: shows the maintenance screen to non-admins when
    // general.maintenance_mode is on, otherwise renders the matched route.
    element: <MaintenanceGate />,
    children: [
      // ── Public routes ────────────────────────────────────────────────────────
      { path: "/login", element: <LoginPage /> },
      { path: "/register", element: <RegisterPage /> },
      { path: "/forgot-password", element: <ForgotPasswordPage /> },
      { path: "/", element: <LandingPage /> },

      // ── User routes ──────────────────────────────────────────────────────────
      {
        path: "/",
        element: (
          <AuthGuard requiredRole={["user", "verifier", "super_admin"]}>
            <UserShell />
          </AuthGuard>
        ),
        children: [
          { path: "dashboard", element: <DashboardPage /> },
          { path: "buy", element: <BuyPage /> },
          { path: "invest", element: <InvestPage /> },
          { path: "wallet/add", element: <AddMoneyPage /> },
          { path: "deposits", element: <DepositsPage /> },
          { path: "deposits/:id", element: <UserDepositDetailPage /> },
          { path: "referrals", element: <ReferralsPage /> },
          { path: "wallet", element: <WalletPage /> },
          { path: "withdrawals", element: <WithdrawalsPage /> },
          { path: "profile", element: <ProfilePage /> },
          { path: "notifications", element: <NotificationsPage /> },
        ],
      },

      // ── Admin routes ─────────────────────────────────────────────────────────
      {
        path: "/admin",
        element: (
          <AuthGuard requiredRole={["verifier", "super_admin"]}>
            <AdminShell />
          </AuthGuard>
        ),
        children: [
          { index: true, element: <AdminDashboardPage /> },
          { path: "deposits", element: <DepositQueuePage /> },
          { path: "deposits/:id", element: <DepositDetailPage /> },
          { path: "withdrawals", element: <WithdrawalQueuePage /> },
          { path: "users", element: <UsersPage /> },
          { path: "users/:id", element: <UserDetailPage /> },
          { path: "kyc", element: <KycQueuePage /> },
          { path: "referral-rules", element: <ReferralRulesPage /> },
          { path: "password-resets", element: <PasswordResetQueuePage /> },
          { path: "settings", element: <AdminSettingsPage /> },
          { path: "reports", element: <ReportsPage /> },
          { path: "audit", element: <AuditLogPage /> },
        ],
      },

      // ── Catch-all ────────────────────────────────────────────────────────────
      { path: "*", element: <Navigate to="/login" replace /> },
    ],
  },
]);
