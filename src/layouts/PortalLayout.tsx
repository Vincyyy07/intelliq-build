import { useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowLeftRight,
  BarChart3,
  Bell,
  BookOpen,
  CalendarClock,
  ChevronDown,
  CircleHelp,
  History,
  LayoutDashboard,
  ListOrdered,
  LogOut,
  Menu,
  Monitor,
  ShieldCheck,
  Sparkles,
  Store,
  Users,
  UsersRound,
  X,
} from "lucide-react";
import {
  Link,
  NavLink,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { useApp } from "@/context/AppContext";
import { authService } from "@/services/authService";
import { notificationService } from "@/services/notificationService";
import { Brand, Modal, Spinner } from "@/components/ui";
import { NotificationCenter } from "@/features/notifications/Notifications";
import { AIAssistantWidget } from "@/features/ai/AIAssistant";
import { initials, titleCase } from "@/utils/format";
import type { Role } from "@/types";

const navs = {
  customer: [
    { name: "Dashboard", path: "dashboard", icon: LayoutDashboard },
    { name: "Appointments", path: "appointments", icon: CalendarClock },
    { name: "Token history", path: "history", icon: History },
    { name: "How it works", path: "guide", icon: BookOpen },
  ],
  staff: [
    { name: "Overview", path: "dashboard", icon: LayoutDashboard },
    { name: "My queue", path: "queue", icon: ListOrdered },
    { name: "Appointments", path: "appointments", icon: CalendarClock },
  ],
  admin: [
    { name: "Overview", path: "dashboard", icon: LayoutDashboard },
    { name: "Counters", path: "counters", icon: Store },
    { name: "Appointments", path: "appointments", icon: CalendarClock },
    { name: "Customers", path: "customers", icon: Users },
    { name: "Staff", path: "staff", icon: UsersRound },
    { name: "Monitor", path: "monitor", icon: Activity },
    { name: "Analytics", path: "analytics", icon: BarChart3 },
    { name: "AI Insights", path: "insights", icon: Sparkles },
  ],
};
export function PortalLayout({ role }: { role: Role }) {
  const { user, state, restoring } = useApp(),
    navigate = useNavigate(),
    location = useLocation();
  const [account, setAccount] = useState(false),
    [bell, setBell] = useState(false),
    [mobile, setMobile] = useState(false),
    [info, setInfo] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setAccount(false);
    setMobile(false);
    setBell(false);
    window.scrollTo(0, 0);
  }, [location.pathname]);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!profileRef.current?.contains(e.target as Node)) setAccount(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAccount(false);
        setMobile(false);
      }
    };
    document.addEventListener("click", close);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("keydown", key);
    };
  }, []);
  if (restoring)
    return (
      <div className="loading-page">
        <Brand />
        <Spinner />
      </div>
    );
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== role) return <Navigate to="/unauthorized" replace />;
  const unread = notificationService
    .list(state, user.id)
    .filter((n) => !n.read).length;
  return (
    <div className={`app-shell role-${role}`}>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <header className="app-header">
        <div className="header-inner">
          <Link
            className="brand-home"
            aria-label="IntelliQ home"
            to={`/${role}/dashboard`}
          >
            <Brand />
          </Link>
          <span className="header-divider" />
          <nav
            className={`main-nav ${mobile ? "mobile-open" : ""}`}
            aria-label={`${titleCase(role)} navigation`}
          >
            {navs[role].map(({ name, path, icon: Icon }) => (
              <NavLink
                key={path}
                to={`/${role}/${path}`}
                className={({ isActive }) =>
                  `nav-item ${isActive ? "active" : ""}`
                }
              >
                <Icon size={16} />
                {name}
              </NavLink>
            ))}
          </nav>
          <div className="header-right">
            <button
              className="icon-button bell-button"
              aria-label={`Notifications, ${unread} unread`}
              onClick={() => setBell(true)}
            >
              <Bell size={20} />
              {unread > 0 && (
                <span className="bell-count">{unread > 9 ? "9+" : unread}</span>
              )}
            </button>
            <span className="account-divider" />
            <div ref={profileRef} className="account-area">
              <button
                className="profile-button"
                aria-expanded={account}
                aria-label="Open account menu"
                onClick={() => setAccount(!account)}
              >
                <span className="avatar">{initials(user.name)}</span>
                <span className="profile-name">
                  <strong>{user.name}</strong>
                  <small>{titleCase(role)}</small>
                </span>
                <ChevronDown size={14} />
              </button>
              {account && (
                <div className="account-menu">
                  <div className="account-info">
                    <strong>{user.name}</strong>
                    <small>{user.email}</small>
                    <span>
                      <ShieldCheck size={12} /> {titleCase(role)} account
                    </span>
                  </div>
                  <button onClick={() => navigate("/login")}>
                    <ArrowLeftRight size={16} />
                    Switch account
                  </button>
                  <button
                    onClick={() => {
                      setAccount(false);
                      setInfo(true);
                    }}
                  >
                    <CircleHelp size={16} />
                    About this workspace
                  </button>
                  <button
                    className="menu-logout"
                    onClick={() => {
                      authService.logout();
                      navigate("/login", { replace: true });
                    }}
                  >
                    <LogOut size={16} />
                    Log out
                  </button>
                </div>
              )}
            </div>
            <button
              className="icon-button mobile-toggle"
              aria-label="Toggle navigation"
              aria-expanded={mobile}
              onClick={() => setMobile(!mobile)}
            >
              {mobile ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>
      </header>
      <main id="main-content" className="main-content" key={role}>
        <Outlet />
      </main>
      <footer className="app-footer">
        <div>
          <Brand small />
          <span className="footer-separator" />
          Adaptive queue management
        </div>
        <button onClick={() => setInfo(true)}>
          <span className="demo-dot" />
          Live workspace
          <CircleHelp size={13} />
        </button>
      </footer>
      {bell && <NotificationCenter onClose={() => setBell(false)} />}
      <AIAssistantWidget role={role} />
      {info && (
        <Modal title="About IntelliQ" onClose={() => setInfo(false)}>
          <div className="dialog-body info-list">
            <p>
              IntelliQ is an adaptive AI-powered queue management platform with
              real-time synchronization across customer, staff, and admin portals.
            </p>
            <div>
              <Monitor />
              <span>
                <strong>Real-time PostgreSQL & WebSockets</strong>Queue states,
                tokens, and notifications persist in PostgreSQL and sync live
                across devices.
              </span>
            </div>
            <div>
              <Activity />
              <span>
                <strong>Gradient Boosting AI</strong>Service-time and waiting-time
                estimates are powered by trained Gradient Boosting Regressor models.
              </span>
            </div>
            <div>
              <ShieldCheck />
              <span>
                <strong>Role-based security</strong>Authenticated via JWT with
                server-enforced permissions for customers, staff, and admins.
              </span>
            </div>
          </div>
          <div className="dialog-actions">
            <button className="btn primary" onClick={() => setInfo(false)}>
              Understood
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
