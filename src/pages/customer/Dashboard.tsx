import {
  ArrowRight,
  BookOpen,
  CalendarClock,
  CalendarDays,
  ChevronRight,
  Clock3,
  History,
  ListOrdered,
  ScanLine,
  ScanQrCode,
  ShieldCheck,
  Store,
  Ticket,
  UsersRound,
} from "lucide-react";
import { Link } from "react-router-dom";
import { useApp } from "@/context/AppContext";
import {
  EmptyState,
  LiveLabel,
  PageTitle,
  PanelHeading,
  Status,
  TextLink,
} from "@/components/ui";
import { activeFor } from "@/services/queueService";
import { tokenMetrics } from "@/services/predictionService";
import {
  counterLabel,
  date,
  longDate,
  ordinal,
  priorityLabel,
  time,
  waitLabel,
} from "@/utils/format";
import { isActiveToken, type Token } from "@/types";
import { NotificationPanel } from "@/features/notifications/Notifications";

export const steps = [
  {
    title: "Scan a counter QR",
    text: "Choose a checkout counter and scan its QR code.",
  },
  {
    title: "Generate your token",
    text: "Enter your product count to secure your place.",
  },
  {
    title: "Track your turn",
    text: "Follow live updates and head over when called.",
  },
];
export function ActiveTicket() {
  const { state, user, now } = useApp(),
    token = activeFor(state, user!.id);
  if (!token)
    return (
      <section className="panel">
        <PanelHeading icon={Ticket} title="Active token" />
        <EmptyState icon={Ticket} title="No active token">
          Scan a checkout QR above to join your next queue.
        </EmptyState>
      </section>
    );
  const counter = state.counters.find((c) => c.id === token.counterId)!,
    m = tokenMetrics(state, token, now);
  const servingToken = state.tokens.find(
    (t) => t.counterId === token.counterId && t.status === "BILLING",
  );
  return (
    <section className="panel active-panel">
      <PanelHeading icon={Ticket} title="Active token" action={<LiveLabel />} />
      <div className="ticket-paper">
        <div className="ticket-stub">
          <span className="micro-label">Token number</span>
          <strong>{token.number}</strong>
          <Status value={token.status} />
          {token.priorityCategory && (
            <span className="priority-chip">
              <ShieldCheck size={11} />
              {priorityLabel(token.priorityCategory)}
            </span>
          )}
        </div>
        <div className="ticket-metrics">
          <div>
            <span>
              <Store />
              Counter
            </span>
            <strong>{String(counter.number).padStart(2, "0")}</strong>
            <small>{counter.name}</small>
          </div>
          <div>
            <span>
              <ListOrdered />
              Position
            </span>
            <strong>{ordinal(m.position!)}</strong>
            <small>in the queue</small>
          </div>
          <div>
            <span>
              <Clock3 />
              Est. wait
            </span>
            <strong>
              {m.wait === null ? (
                "Paused"
              ) : (
                <>
                  {m.wait}
                  <em> min</em>
                </>
              )}
            </strong>
            <small>AI estimate</small>
          </div>
        </div>
      </div>
      <div className="ticket-bottom">
        <span>
          <UsersRound size={15} />
          {token.status === "CALLED"
            ? "Your turn! Please go to the counter."
            : token.status === "BILLING"
              ? "Your checkout is in progress"
              : `${m.ahead} ${m.ahead === 1 ? "person" : "people"} ahead of you`}
          {" • "}
          <strong>
            Now serving:{" "}
            {servingToken
              ? servingToken.id === token.id
                ? "You"
                : servingToken.number
              : "None"}
          </strong>
        </span>
        <TextLink to={`/customer/token/${token.id}`}>View live token</TextLink>
      </div>
    </section>
  );
}
export function HistoryTable({
  rows,
  compact = false,
}: {
  rows: Token[];
  compact?: boolean;
}) {
  const { state } = useApp();
  if (!rows.length)
    return (
      <EmptyState icon={History} title="No visits here yet">
        Finished visits will appear in your token history.
      </EmptyState>
    );
  return (
    <div className="table-scroll">
      <table className={`data-table ${compact ? "compact-history" : ""}`}>
        <thead>
          <tr>
            <th>Token</th>
            <th>Counter</th>
            <th>Date{!compact && " & time"}</th>
            {!compact && (
              <>
                <th>Products</th>
                <th>Entry estimate</th>
              </>
            )}
            <th>Status</th>
            <th>
              <span className="sr-only">Details</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => {
            const c = state.counters.find((c) => c.id === t.counterId)!;
            return (
              <tr key={t.id}>
                <td>
                  <Link className="token-link" to={`/customer/token/${t.id}`}>
                    {t.number}
                  </Link>
                </td>
                <td>
                  {counterLabel(c.number)}
                  {!compact && <small>{c.name}</small>}
                </td>
                <td>
                  {date(t.arrivalAt)}
                  {!compact && <small>{time(t.arrivalAt)}</small>}
                </td>
                {!compact && (
                  <>
                    <td>{t.productCount}</td>
                    <td>{waitLabel(t.entryWait)}</td>
                  </>
                )}
                <td>
                  <Status value={t.status} />
                </td>
                <td>
                  <Link
                    className="table-arrow"
                    aria-label={`View ${t.number}`}
                    to={`/customer/token/${t.id}`}
                  >
                    <ChevronRight size={15} />
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
export default function CustomerDashboard() {
  const { user, state, now } = useApp();
  const history = state.tokens
    .filter((t) => t.customerId === user!.id && !isActiveToken(t))
    .sort((a, b) => b.createdAt - a.createdAt);
  return (
    <div className="dashboard-enter">
      <PageTitle
        eyebrow="Customer workspace"
        title={`Welcome back, ${user!.name.split(" ")[0]}`}
        description="Your checkout activity, all in one place."
        action={
          <span className="date-label">
            <CalendarDays size={16} />
            {longDate(now)}
          </span>
        }
      />
      <section className="checkout-hero">
        <img
          className="hero-art"
          src="/images/checkout-hero.webp"
          alt="A sculpted checkout QR sign on an indigo display stand"
        />
        <div className="hero-copy">
          <span className="hero-eyebrow">
            <ScanQrCode size={15} /> INTELLIQ SMART CHECKOUT
          </span>
          <h2>Your checkout starts here.</h2>
          <p>Join a queue with a quick scan. We'll keep you updated.</p>
          <div className="hero-actions">
            <Link to="/customer/scan" className="btn scan-cta">
              <ScanLine size={18} />
              Scan Checkout QR
              <ArrowRight size={16} />
            </Link>
            <Link to="/customer/appointments" className="btn hero-secondary-cta">
              <CalendarClock size={17} />
              Book appointment
            </Link>
          </div>
        </div>
      </section>
      <div className="dashboard-columns">
        <div className="dashboard-stack">
          <ActiveTicket />
          <section className="panel history-panel">
            <PanelHeading
              icon={History}
              title="Recent token history"
              action={
                <TextLink to="/customer/history" arrow={false}>
                  View all
                </TextLink>
              }
            />
            <HistoryTable rows={history.slice(0, 3)} compact />
          </section>
        </div>
        <div className="dashboard-stack">
          <NotificationPanel />
          <section className="panel how-panel">
            <PanelHeading icon={BookOpen} title="How it works" />
            <ol className="steps-list">
              {steps.map((s, i) => (
                <li key={s.title}>
                  <span>{String(i + 1).padStart(2, "0")}</span>
                  <div>
                    <strong>{s.title}</strong>
                    <p>{s.text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </div>
  );
}
