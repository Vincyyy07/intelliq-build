import {
  Check,
  CheckCircle2,
  CreditCard,
  ListOrdered,
  Megaphone,
  Pause,
  Play,
  Store,
  Ticket,
  UserX,
  UsersRound,
} from "lucide-react";
import { useAction, useApp } from "@/context/AppContext";
import {
  EmptyState,
  LiveLabel,
  Metric,
  PageTitle,
  PanelHeading,
  Status,
} from "@/components/ui";
import { orderedQueue } from "@/services/predictionService";
import { counterService } from "@/services/counterService";
import { QueueTable, useQueueActions } from "@/features/queue/QueueTable";
import { counterLabel, time } from "@/utils/format";
import type { Counter } from "@/types";

export function CounterToggle({ counter }: { counter: Counter }) {
  const { confirm } = useApp(),
    { run, pending } = useAction(),
    active = counter.status === "ACTIVE";
  const toggle = async () => {
    if (
      active &&
      !(await confirm({
        title: "Pause this counter?",
        body: "New tokens cannot be created while paused. Existing customers keep their place and will receive a notification. An ongoing checkout can still be completed.",
        label: "Pause counter",
      }))
    )
      return;
    await run(
      () => counterService.setStatus(counter.id, active ? "PAUSED" : "ACTIVE"),
      active
        ? "Counter paused. Customers have been notified."
        : "Counter reopened. Estimates have resumed.",
    );
  };
  return (
    <button className="btn secondary" disabled={pending} onClick={toggle}>
      {active ? <Pause size={15} /> : <Play size={15} />}{" "}
      {active ? "Pause counter" : "Resume counter"}
    </button>
  );
}
export function StaffPortal({ queueOnly = false }: { queueOnly?: boolean }) {
  const { state, user, now } = useApp(),
    c = state.counters.find((c) => c.staffId === user!.id),
    { pending, transition } = useQueueActions();
  if (!c)
    return (
      <>
        <PageTitle eyebrow="Staff workspace" title="Staff overview" />
        <section className="panel">
          <EmptyState icon={Store} title="No counter assigned">
            Ask your demo administrator to assign a counter from Staff
            management.
          </EmptyState>
        </section>
      </>
    );
  const q = orderedQueue(state, c.id),
    front = q[0],
    billing = q.find((t) => t.status === "BILLING"),
    next = q.find((t) => t.status === "WAITING" || t.status === "CALLED");
  const completed = state.tokens.filter(
    (t) =>
      t.counterId === c.id &&
      t.status === "SERVED" &&
      t.completedAt &&
      new Date(t.completedAt).toDateString() === new Date(now).toDateString(),
  );
  return (
    <>
      <PageTitle
        eyebrow="Staff workspace"
        title={
          queueOnly
            ? "Customer queue"
            : `Welcome back, ${user!.name.split(" ")[0]}`
        }
        description={
          queueOnly
            ? "Your assigned counter, in live queue order."
            : "Keep your counter moving with a live view of every checkout."
        }
        action={<CounterToggle counter={c} />}
      />
      <section className="staff-counter-banner">
        <div className="counter-banner-icon">
          <Store size={29} />
        </div>
        <div>
          <span className="micro-label">
            Your assigned counter / {counterLabel(c.number)}
          </span>
          <h2>{c.name}</h2>
        </div>
        <Status value={c.status} />
      </section>
      {!queueOnly && (
        <div className="metrics-grid">
          <Metric
            icon={UsersRound}
            label="Customers waiting"
            value={q.filter((t) => t.status !== "BILLING").length}
          />
          <Metric
            icon={CreditCard}
            label="Currently billing"
            value={billing?.customerName ?? "No customer"}
            hint={billing?.number ?? "Ready for next checkout"}
          />
          <Metric
            icon={CheckCircle2}
            label="Completed today"
            value={completed.length}
          />
          <Metric
            icon={ListOrdered}
            label="Queue length"
            value={q.length}
            hint="Including current checkout"
          />
        </div>
      )}
      <section className="dispatch-panel">
        <div>
          <span className="micro-label">
            {billing ? "Currently serving" : "Next customer"}
          </span>
          <h3>{front ? front.customerName : "Ready for a customer"}</h3>
          <p>
            {front
              ? `${front.number} / ${front.productCount} products / Arrived ${time(front.arrivalAt)}`
              : "The next generated token will appear here."}
          </p>
          {billing && next && (
            <small>
              Up next: {next.customerName} ({next.number})
            </small>
          )}
        </div>
        <div className="inline-actions">
          {front?.status === "WAITING" && (
            <button
              disabled={pending || c.status !== "ACTIVE"}
              className="btn primary"
              onClick={() => transition(front, "CALLED")}
            >
              <Megaphone size={16} />
              Call next customer
            </button>
          )}
          {front?.status === "CALLED" && (
            <>
              <button
                className="btn secondary"
                disabled={pending}
                onClick={() => transition(front, "MISSED")}
              >
                <UserX size={15} />
                Mark missed
              </button>
              <button
                className="btn primary"
                disabled={pending || c.status !== "ACTIVE"}
                onClick={() => transition(front, "BILLING")}
              >
                <Play size={15} />
                Start billing
              </button>
            </>
          )}
          {front?.status === "BILLING" && (
            <button
              className="btn primary"
              disabled={pending}
              onClick={() => transition(front, "SERVED")}
            >
              <Check size={16} />
              Mark as served
            </button>
          )}
        </div>
      </section>
      <section className="panel">
        <PanelHeading
          icon={ListOrdered}
          title="Live customer queue"
          count={q.length}
          action={<LiveLabel />}
        />
        <QueueTable counter={c} controls />
      </section>
      {!queueOnly && completed.length > 0 && (
        <section className="panel section-gap">
          <PanelHeading icon={Ticket} title="Recently completed" />
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Token</th>
                  <th>Customer</th>
                  <th>Products</th>
                  <th>Completed</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {completed
                  .sort((a, b) => b.completedAt! - a.completedAt!)
                  .slice(0, 4)
                  .map((t) => (
                    <tr key={t.id}>
                      <td className="token-link">{t.number}</td>
                      <td>{t.customerName}</td>
                      <td>{t.productCount}</td>
                      <td>{time(t.completedAt!)}</td>
                      <td>
                        <Status value={t.status} />
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
