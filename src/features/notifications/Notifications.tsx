import { useState } from "react";
import {
  ArrowUpRight,
  Bell,
  BellRing,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock3,
  CreditCard,
  Megaphone,
  Pause,
  Ticket,
  UsersRound,
  XCircle,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAction, useApp } from "@/context/AppContext";
import {
  EmptyState,
  Modal,
  PageTitle,
  PanelHeading,
  TextLink,
} from "@/components/ui";
import { notificationService } from "@/services/notificationService";
import {
  isPushEnabled,
  requestPushPermission,
  setPushEnabled,
} from "@/services/store";
import { relative } from "@/utils/format";
import type { Notice } from "@/types";

const icons: Record<string, typeof Bell> = {
  position: UsersRound,
  created: Ticket,
  estimate: Clock3,
  called: Megaphone,
  billing: CreditCard,
  served: CheckCircle2,
  confirmed: CheckCircle2,
  completed: CheckCircle2,
  paused: Pause,
  resumed: Check,
  missed: XCircle,
  cancelled: XCircle,
};
function NoticeRow({
  notice: n,
  compact = false,
  onClose,
}: {
  notice: Notice;
  compact?: boolean;
  onClose?: () => void;
}) {
  const { now, user } = useApp(),
    navigate = useNavigate(),
    { run } = useAction(),
    Icon = icons[n.kind] ?? Bell;
  const open = async () => {
    await run(() => notificationService.read(n.id));
    if (n.tokenId) {
      onClose?.();
      navigate(`/${user!.role}/token/${n.tokenId}`);
    }
  };
  return (
    <button
      className={`notice-row ${compact ? "compact" : ""} ${n.read ? "read" : "unread"}`}
      onClick={open}
    >
      <span className={`notice-icon notice-${n.kind}`}>
        <Icon size={17} strokeWidth={1.8} />
      </span>
      <span className="notice-copy">
        <strong>{n.title}</strong>
        <span>{n.body}</span>
        <small>{relative(n.at, now)}</small>
      </span>
      {!n.read && <i className="unread-dot" aria-label="Unread" />}
    </button>
  );
}
export function NotificationPanel() {
  const { state, user } = useApp(),
    rows = notificationService.list(state, user!.id);
  return (
    <section className="panel notice-panel">
      <PanelHeading
        icon={Bell}
        title="Notifications"
        count={rows.filter((n) => !n.read).length}
        action={
          <TextLink to="/customer/notifications" arrow={false}>
            View all
          </TextLink>
        }
      />
      <div className="notification-list">
        {rows.length ? (
          rows
            .slice(0, 2)
            .map((n) => <NoticeRow key={n.id} notice={n} compact />)
        ) : (
          <EmptyState icon={Bell} title="You're all caught up">
            Your queue updates will appear here.
          </EmptyState>
        )}
      </div>
    </section>
  );
}
export function NotificationCenter({ onClose }: { onClose?: () => void }) {
  const { state, user, notify } = useApp(),
    [onlyUnread, setOnlyUnread] = useState(false),
    [pushPerm, setPushPerm] = useState<NotificationPermission | "unsupported">(() =>
      typeof Notification === "undefined" ? "unsupported" : Notification.permission,
    ),
    [pushOn, setPushOn] = useState(() => isPushEnabled()),
    { pending, run } = useAction();
  const all = notificationService.list(state, user!.id),
    rows = onlyUnread ? all.filter((n) => !n.read) : all;

  const handleEnablePush = async () => {
    const res = await requestPushPermission();
    setPushPerm(res);
    if (res === "granted") {
      setPushOn(true);
      notify("Browser push notifications enabled.");
    } else if (res === "denied") {
      notify("Push notifications were blocked in browser settings.", "error");
    }
  };

  const handleTogglePush = () => {
    const next = !pushOn;
    setPushEnabled(next);
    setPushOn(next);
    notify(next ? "Push alerts turned on." : "Push alerts paused.");
  };

  const content = (
    <>
      <div className="notification-controls">
        <div className="segmented">
          <button
            className={!onlyUnread ? "selected" : ""}
            onClick={() => setOnlyUnread(false)}
          >
            All
          </button>
          <button
            className={onlyUnread ? "selected" : ""}
            onClick={() => setOnlyUnread(true)}
          >
            Unread ({all.filter((n) => !n.read).length})
          </button>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
          {pushPerm === "default" && (
            <button
              type="button"
              className="btn secondary small-btn"
              onClick={() => void handleEnablePush()}
            >
              <BellRing size={13} />
              Enable push
            </button>
          )}
          {pushPerm === "granted" && (
            <button
              type="button"
              className="btn secondary small-btn"
              onClick={handleTogglePush}
            >
              <Bell size={13} />
              {pushOn ? "Push: On" : "Push: Off"}
            </button>
          )}
          {pushPerm === "denied" && (
            <span className="small muted">Push blocked</span>
          )}
          <button
            className="text-link"
            disabled={pending || all.every((n) => n.read)}
            onClick={() =>
              run(
                () => notificationService.read(),
                "All notifications marked as read.",
              )
            }
          >
            <CheckCheck size={15} />
            Mark all read
          </button>
        </div>
      </div>
      <div className="notification-list">
        {rows.length ? (
          rows.map((n) => <NoticeRow key={n.id} notice={n} onClose={onClose} />)
        ) : (
          <EmptyState icon={BellRing} title="You're all caught up">
            New updates from your queue will appear here.
          </EmptyState>
        )}
      </div>
    </>
  );
  if (onClose)
    return (
      <Modal drawer title="Notifications" onClose={onClose}>
        {content}
        <div className="drawer-bottom">
          <ArrowUpRight size={15} />
          Updates are scoped to your account and synced in real time.
        </div>
      </Modal>
    );
  return (
    <>
      <PageTitle
        eyebrow="Customer workspace"
        title="Notifications"
        description="The latest updates from your checkout journey."
      />
      <section className="panel content-narrow">{content}</section>
    </>
  );
}
