import {
  ArrowLeft,
  Check,
  CircleCheck,
  Clock3,
  CreditCard,
  Info,
  ListOrdered,
  Megaphone,
  Package,
  ShieldCheck,
  Store,
  Ticket,
  UserRound,
  UsersRound,
} from "lucide-react";
import { Link, Navigate, useParams } from "react-router-dom";
import { useAction, useApp } from "@/context/AppContext";
import {
  EmptyState,
  LiveLabel,
  Metric,
  PageTitle,
  PanelHeading,
  Status,
} from "@/components/ui";
import { tokenMetrics } from "@/services/predictionService";
import { queueService } from "@/services/queueService";
import { CounterRecommendations } from "@/features/queue/CounterRecommendations";
import { isActiveToken } from "@/types";
import {
  counterLabel,
  date,
  ordinal,
  priorityLabel,
  time,
  waitLabel,
} from "@/utils/format";

export function TokenDetails() {
  const { tokenId } = useParams(),
    { state, user, now, confirm } = useApp(),
    { pending, run } = useAction();
  const t = state.tokens.find((t) => t.id === tokenId),
    back = `/${user!.role}/${user!.role === "staff" ? "queue" : "dashboard"}`;
  if (!t)
    return (
      <section className="panel">
        <EmptyState
          icon={Ticket}
          title="Token not found"
          action={
            <Link className="btn secondary" to={back}>
              Back to workspace
            </Link>
          }
        >
          This token could not be found in your workspace.
        </EmptyState>
      </section>
    );
  const c = state.counters.find((c) => c.id === t.counterId)!;
  if (
    (user!.role === "customer" && t.customerId !== user!.id) ||
    (user!.role === "staff" && c.staffId !== user!.id)
  )
    return <Navigate to="/unauthorized" replace />;
  const m = tokenMetrics(state, t, now),
    active = isActiveToken(t),
    cancelled = ["MISSED", "CANCELLED"].includes(t.status);
  const servingToken = state.tokens.find(
    (tok) => tok.counterId === t.counterId && tok.status === "BILLING",
  );
  const cancel = async () => {
    if (
      await confirm({
        title: "Cancel this token?",
        body: `Your place for ${t.number} will be released. You can scan a counter again to join a new queue.`,
        label: "Cancel token",
        danger: true,
      })
    )
      await run(
        () => queueService.transition(t.id, "CANCELLED"),
        "Token cancelled. Your place has been released.",
      );
  };
  const timeline = [
    { status: "WAITING", title: "Joined queue", at: t.createdAt, icon: Ticket },
    {
      status: "CALLED",
      title: "Called to counter",
      at: t.calledAt,
      icon: Megaphone,
    },
    {
      status: "BILLING",
      title: "Billing started",
      at: t.billingAt,
      icon: CreditCard,
    },
    {
      status: "SERVED",
      title: "Checkout complete",
      at: t.status === "SERVED" ? t.completedAt : undefined,
      icon: CircleCheck,
    },
  ];
  return (
    <>
      <Link className="back-link" to={back}>
        <ArrowLeft size={15} />
        Back to {user!.role === "staff" ? "queue" : "dashboard"}
      </Link>
      <PageTitle
        eyebrow="Token details"
        title={active ? "Your live token" : "Checkout receipt"}
        description={
          active
            ? "Your place is saved. This page updates as the queue moves."
            : "The details of this completed queue visit."
        }
        action={active && <LiveLabel />}
      />
      {t.status === "CALLED" && (
        <div className="call-banner">
          <Megaphone />
          <div>
            <strong>It's your turn!</strong>
            <p>
              Please head to {counterLabel(c.number)} at {c.name}.
            </p>
          </div>
        </div>
      )}
      {c.status === "PAUSED" && active && (
        <div className="warning-note">
          <Info size={17} />
          This counter is paused. Your place is saved; waiting estimates will
          resume when it reopens.
        </div>
      )}
      <div className="detail-layout">
        <section className="panel token-detail">
          <div className="detail-token-top">
            <div>
              <span className="micro-label">Checkout token</span>
              <h2>{t.number}</h2>
              <span>
                <Store size={15} />
                {counterLabel(c.number)}
                <i />
                {c.name}
              </span>
            </div>
            <Status value={t.status} />
          </div>
          <div className="detail-metrics">
            <Metric
              icon={ListOrdered}
              label="Queue position"
              value={m.position ? ordinal(m.position) : "Finished"}
            />
            <Metric icon={UsersRound} label="People ahead" value={m.ahead} />
            <Metric
              icon={Clock3}
              label={active ? "Estimated wait" : "Entry estimate"}
              value={waitLabel(active ? m.wait : t.entryWait)}
            />
          </div>
          <div className="facts-grid">
            {[
              {
                icon: UserRound,
                label: "Customer name",
                value: t.customerName,
              },
              {
                icon: Package,
                label: "Product count",
                value: `${t.productCount} items`,
              },
              {
                icon: ShieldCheck,
                label: "Priority category",
                value: priorityLabel(t.priorityCategory),
              },
              {
                icon: Ticket,
                label: "Currently serving",
                value: servingToken
                  ? servingToken.id === t.id
                    ? `${servingToken.number} (You)`
                    : servingToken.number
                  : "None",
              },
              {
                icon: Clock3,
                label: "Arrival time",
                value: `${date(t.arrivalAt)}, ${time(t.arrivalAt)}`,
              },
              {
                icon: CreditCard,
                label: t.billingAt
                  ? "Actual billing start"
                  : "Estimated billing start",
                value: m.startAt ? time(m.startAt) : "Not available",
              },
            ].map(({ icon: Icon, label, value }) => (
              <div key={label}>
                <Icon size={16} />
                <span>
                  <small>{label}</small>
                  <strong>{value}</strong>
                </span>
              </div>
            ))}
          </div>
          <div className="detail-footer">
            <small>Last updated {time(active ? now : t.updatedAt)}</small>
            {user!.role === "customer" &&
              ["WAITING", "CALLED"].includes(t.status) && (
                <button
                  className="text-danger"
                  disabled={pending}
                  onClick={cancel}
                >
                  Cancel token
                </button>
              )}
          </div>
        </section>
        <section className="panel">
          <PanelHeading icon={ListOrdered} title="Checkout progress" />
          <ol className="timeline">
            {timeline.map(({ title, at, icon: Icon }) => (
              <li className={at ? "done" : ""} key={title}>
                <span>{at ? <Check size={15} /> : <Icon size={15} />}</span>
                <div>
                  <strong>{title}</strong>
                  <small>
                    {at ? time(at) : cancelled ? "Not reached" : "Upcoming"}
                  </small>
                </div>
              </li>
            ))}
          </ol>
          {cancelled && (
            <div className="timeline-end">
              <Status value={t.status} />
              <small>{time(t.completedAt!)}</small>
            </div>
          )}
        </section>
      </div>
      <p className="disclosure">
        <Info size={14} />
        Positions update dynamically using priority rules and anti-starvation
        aging. Waiting times use IntelliQ&apos;s Gradient Boosting AI estimator;
        actual checkout times may vary.
      </p>
      {user!.role === "customer" && (
        <CounterRecommendations token={t} currentWait={m.wait} />
      )}
    </>
  );
}
