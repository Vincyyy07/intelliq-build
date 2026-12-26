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
  const { state, user } = useApp(),
    [onlyUnread, setOnlyUnread] = useState(false),
    { pending, run } = useAction();
  const all = notificationService.list(state, user!.id),
    rows = onlyUnread ? all.filter((n) => !n.read) : all;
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
