import { Component, useEffect, type ReactNode } from "react";
import {
  BrowserRouter,
  Link,
  Navigate,
  Route,
  Routes,
  useNavigate,
} from "react-router-dom";
import { ArrowLeft, Compass, ShieldAlert } from "lucide-react";
import { AppProvider, useApp } from "@/context/AppContext";
import { Brand, Spinner } from "@/components/ui";
import { PortalLayout } from "@/layouts/PortalLayout";
import { LoginPage } from "@/pages/auth/Login";
import CustomerDashboard from "@/pages/customer/Dashboard";
import { GuidePage, HistoryPage } from "@/pages/customer/History";
import { ScannerPage } from "@/pages/customer/Scanner";
import { JoinQueuePage } from "@/pages/customer/JoinQueue";
import { TokenDetails } from "@/pages/customer/TokenDetails";
import { NotificationCenter } from "@/features/notifications/Notifications";
import { StaffPortal } from "@/pages/staff/StaffPortal";
import {
  AdminOverview,
  AnalyticsPage,
  MonitorPage,
} from "@/pages/admin/Overview";
import { CountersPage } from "@/pages/admin/Counters";
import { CustomersPage, StaffManagement } from "@/pages/admin/Directories";
import { authService, openDemoPreview } from "@/services/authService";
import { resetDemo } from "@/services/store";

function Entry() {
  const navigate = useNavigate();
  useEffect(() => {
    openDemoPreview();
    const u = authService.current();
    navigate(u ? `/${u.role}/dashboard` : "/login", { replace: true });
  }, [navigate]);
  return (
    <div className="loading-page">
      <Brand />
      <Spinner />
    </div>
  );
}
function ErrorPage({ unauthorized = false }: { unauthorized?: boolean }) {
  const { user } = useApp(),
    Icon = unauthorized ? ShieldAlert : Compass;
  return (
    <main className="error-page">
      <Brand />
      <div className="error-illustration">
        <Icon size={40} />
      </div>
      <span className="eyebrow">
        {unauthorized ? "Access restricted" : "404 / Page not found"}
      </span>
      <h1>
        {unauthorized
          ? "A different workspace"
          : "This page is not in the queue."}
      </h1>
      <p>
        {unauthorized
          ? "Your current demo role does not have access to this page. Return to your workspace or sign in with the appropriate demo account."
          : "The page may have moved, or this link does not exist."}
      </p>
      <div className="inline-actions">
        <Link
          className="btn primary"
          to={user ? `/${user.role}/dashboard` : "/login"}
        >
          <ArrowLeft size={16} />
          Back to workspace
        </Link>
        {user && (
          <Link className="btn secondary" to="/login">
            Switch demo role
          </Link>
        )}
      </div>
    </main>
  );
}
class AppBoundary extends Component<
  { children: ReactNode },
  { failed: boolean; message: string }
> {
  state = { failed: false, message: "" };
  static getDerivedStateFromError(error: Error) {
    return { failed: true, message: error.message };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="error-page">
        <Brand />
        <h1>Workspace unavailable</h1>
        <p>
          Allow local browser storage, then reload. If the saved demo is
          incompatible, restore its sample data.
        </p>
        <p className="small">{this.state.message}</p>
        <button className="btn primary" onClick={() => location.reload()}>
          Reload workspace
        </button>
        <button
          className="btn secondary"
          onClick={async () => {
            if (
              window.confirm(
                "Replace all local demo data with the original sample workspace?",
              )
            ) {
              try {
                await resetDemo();
                location.assign("/");
              } catch {
                this.setState({
                  message: "Browser storage is blocked. Enable it and reload.",
                });
              }
            }
          }}
        >
          Reset demo data
        </button>
      </main>
    );
  }
}
export default function App() {
  return (
    <AppBoundary>
      <BrowserRouter>
        <AppProvider>
          <Routes>
            <Route path="/" element={<Entry />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/unauthorized" element={<ErrorPage unauthorized />} />
            <Route path="/customer" element={<PortalLayout role="customer" />}>
              <Route index element={<Navigate to="dashboard" replace />} />
              <Route path="dashboard" element={<CustomerDashboard />} />
              <Route path="scan" element={<ScannerPage />} />
              <Route path="join-queue" element={<JoinQueuePage />} />
              <Route path="token/:tokenId" element={<TokenDetails />} />
              <Route path="history" element={<HistoryPage />} />
              <Route path="notifications" element={<NotificationCenter />} />
              <Route path="guide" element={<GuidePage />} />
            </Route>
            <Route path="/staff" element={<PortalLayout role="staff" />}>
              <Route index element={<Navigate to="dashboard" replace />} />
              <Route path="dashboard" element={<StaffPortal />} />
              <Route path="queue" element={<StaffPortal queueOnly />} />
              <Route path="token/:tokenId" element={<TokenDetails />} />
            </Route>
            <Route path="/admin" element={<PortalLayout role="admin" />}>
              <Route index element={<Navigate to="dashboard" replace />} />
              <Route path="dashboard" element={<AdminOverview />} />
              <Route path="counters" element={<CountersPage />} />
              <Route path="customers" element={<CustomersPage />} />
              <Route path="staff" element={<StaffManagement />} />
              <Route path="monitor" element={<MonitorPage />} />
              <Route path="analytics" element={<AnalyticsPage />} />
              <Route path="token/:tokenId" element={<TokenDetails />} />
            </Route>
            <Route path="*" element={<ErrorPage />} />
          </Routes>
        </AppProvider>
      </BrowserRouter>
    </AppBoundary>
  );
}
