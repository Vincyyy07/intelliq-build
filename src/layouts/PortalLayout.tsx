import { useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowLeftRight,
  BarChart3,
  Bell,
  BookOpen,
  ChevronDown,
  CircleHelp,
  FlaskConical,
  History,
  LayoutDashboard,
  ListOrdered,
  LogOut,
  Menu,
  Monitor,
  RotateCcw,
  ShieldCheck,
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
import { useAction, useApp } from "@/context/AppContext";
import { authService } from "@/services/authService";
import { resetDemo } from "@/services/store";
import { notificationService } from "@/services/notificationService";
import { Brand, Modal } from "@/components/ui";
import { NotificationCenter } from "@/features/notifications/Notifications";
import { initials, titleCase } from "@/utils/format";
import type { Role } from "@/types";

const navs = {
  customer: [
    { name: "Dashboard", path: "dashboard", icon: LayoutDashboard },
    { name: "Token history", path: "history", icon: History },
    { name: "How it works", path: "guide", icon: BookOpen },
  ],
  staff: [
    { name: "Overview", path: "dashboard", icon: LayoutDashboard },
    { name: "My queue", path: "queue", icon: ListOrdered },
  ],
  admin: [
    { name: "Overview", path: "dashboard", icon: LayoutDashboard },
    { name: "Counters", path: "counters", icon: Store },
    { name: "Customers", path: "customers", icon: Users },
    { name: "Staff", path: "staff", icon: UsersRound },
    { name: "Monitor", path: "monitor", icon: Activity },
    { name: "Analytics", path: "analytics", icon: BarChart3 },
  ],
};
export function PortalLayout({ role }: { role: Role }) {
  const { user, state, confirm } = useApp(),
    navigate = useNavigate(),
    location = useLocation(),
    { run } = useAction();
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
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== role) return <Navigate to="/unauthorized" replace />;
  const unread = notificationService
    .list(state, user.id)
    .filter((n) => !n.read).length;
  const reset = async () => {
    setAccount(false);
    if (
      await confirm({
        title: "Reset demo data?",
        body: "This replaces all local tokens, counters, staff assignments, and notifications with the original sample workspace. Other tabs in this browser will update too.",
        label: "Reset demo data",
        danger: true,
      })
    ) {
      if (await run(resetDemo, "Demo workspace restored."))
        navigate(`/${role}/dashboard`);
    }
  };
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
                      <FlaskConical size={12} /> Development account
                    </span>
                  </div>
                  <button onClick={() => navigate("/login")}>
                    <ArrowLeftRight size={16} />
                    Switch demo role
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
                  <button onClick={reset}>
                    <RotateCcw size={16} />
                    Reset demo data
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
          Demo workspace
          <CircleHelp size={13} />
        </button>
      </footer>
      {bell && <NotificationCenter onClose={() => setBell(false)} />}
      {info && (
        <Modal title="About this workspace" onClose={() => setInfo(false)}>
          <div className="dialog-body info-list">
            <p>
              IntelliQ is an adaptive queue-management frontend prototype. All
              accounts and initial visits are demonstration data.
            </p>
            <div>
              <Monitor />
              <span>
                <strong>Local browser demo</strong>Changes persist on this
                device and synchronize between tabs on the same origin, not
                across devices.
              </span>
            </div>
            <div>
              <Activity />
              <span>
                <strong>Transparent estimates</strong>Waiting times use a
                configurable service-time formula, not a trained ML model.
              </span>
            </div>
            <div>
              <ShieldCheck />
              <span>
                <strong>Development authentication</strong>Role guards
                demonstrate the workflow. Production authentication and Google
                OAuth require a backend.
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
