import { useState } from "react";
import {
  Activity,
  CheckCircle2,
  Clock3,
  CreditCard,
  FlaskConical,
  Hourglass,
  ListOrdered,
  Store,
  Timer,
  UsersRound,
  UserX,
} from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { useApp } from "@/context/AppContext";
import {
  LiveLabel,
  Metric,
  PageTitle,
  PanelHeading,
  Status,
  TextLink,
} from "@/components/ui";
import { analyticsService } from "@/services/analyticsService";
import { orderedQueue } from "@/services/predictionService";
import { AnalyticsCharts, QueueChart } from "@/features/analytics/Charts";
import { QueueTable } from "@/features/queue/QueueTable";
import { counterLabel, time } from "@/utils/format";

export function AdminOverview() {
  const { state, now } = useApp(),
    d = analyticsService.summarize(state, now);
  const metrics = [
    { icon: UsersRound, label: "Customers today", value: d.customers },
    { icon: ListOrdered, label: "Waiting customers", value: d.waiting },
    { icon: CreditCard, label: "Currently billing", value: d.billing },
    { icon: CheckCircle2, label: "Completed tokens", value: d.completed },
    { icon: UserX, label: "Missed tokens", value: d.missed },
    {
      icon: Store,
      label: "Active counters",
      value: `${d.active} / ${state.counters.length}`,
    },
    {
      icon: Hourglass,
      label: "Avg. predicted wait",
      value: d.predicted === null ? "No data" : `${d.predicted} min`,
    },
    {
      icon: Timer,
      label: "Avg. actual wait",
      value: d.actual === null ? "No data" : `${d.actual} min`,
    },
  ];
  return (
    <>
      <PageTitle
        eyebrow="Admin workspace"
        title="Operations overview"
        description="A live picture of today's checkouts across every counter."
        action={
          <span className="demo-label">
            <FlaskConical size={14} />
            Local demo data
          </span>
        }
      />
      <div className="metrics-grid admin-metrics">
        {metrics.map((m) => (
          <Metric key={m.label} {...m} />
        ))}
      </div>
      <div className="two-column admin-overview">
        <QueueChart data={d} />
        <section className="panel">
          <PanelHeading
            icon={Store}
            title="Counter activity"
            action={
              <TextLink to="/admin/counters" arrow={false}>
                Manage
              </TextLink>
            }
          />
          <div className="counter-activity">
            {state.counters.map((c) => (
              <Link key={c.id} to={`/admin/monitor?counter=${c.id}`}>
                <span className="counter-symbol">
                  <Store size={18} />
                </span>
                <span>
                  <strong>{c.name}</strong>
                  <small>
                    {counterLabel(c.number)} /{" "}
                    {orderedQueue(state, c.id).length} in queue
                  </small>
                </span>
                <Status value={c.status} />
              </Link>
            ))}
          </div>
        </section>
      </div>
      <section className="panel section-gap">
        <PanelHeading
          icon={Activity}
          title="Recent queue activity"
          action={<LiveLabel />}
        />
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Event</th>
                <th>Counter</th>
                <th>Token</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              {[...state.events]
                .sort((a, b) => b.at - a.at)
                .slice(0, 5)
                .map((e) => (
                  <tr key={e.id}>
                    <td className="event-name">
                      {e.type.toLowerCase().replace(/_/g, " ")}
                    </td>
                    <td>
                      {state.counters.find((c) => c.id === e.counterId)?.name ??
                        "Workspace"}
                    </td>
                    <td>
                      {state.tokens.find((t) => t.id === e.tokenId)?.number ??
                        "Not applicable"}
                    </td>
                    <td>{time(e.at)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
export function AnalyticsPage() {
  const [days, setDays] = useState(1),
    { state, now } = useApp(),
    data = analyticsService.summarize(state, now, days);
  return (
    <>
      <PageTitle
        eyebrow="Admin workspace"
        title="Queue analytics"
        description="Explore queue performance using your seeded and recorded demo visits."
        action={
          <select
            aria-label="Analytics date range"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            <option value={1}>Today</option>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
          </select>
        }
      />
      <div className="analytics-note">
        <FlaskConical size={15} />
        Demo analytics<span>{data.count} visits in this period</span>
      </div>
      <AnalyticsCharts data={data} />
    </>
  );
}
export function MonitorPage() {
  const { state } = useApp(),
    [params, setParams] = useSearchParams(),
    selected = params.get("counter") ?? "all";
  const counters = state.counters.filter(
    (c) => selected === "all" || c.id === selected,
  );
  return (
    <>
      <PageTitle
        eyebrow="Admin workspace"
        title="Queue monitor"
        description="Inspect live queues, estimated waits, and checkouts at every counter."
        action={
          <select
            aria-label="Monitor counter"
            value={selected}
            onChange={(e) =>
              setParams(
                e.target.value === "all" ? {} : { counter: e.target.value },
              )
            }
          >
            <option value="all">All counters</option>
            {state.counters.map((c) => (
              <option key={c.id} value={c.id}>
                {counterLabel(c.number)}: {c.name}
              </option>
            ))}
          </select>
        }
      />
      <div className="dashboard-stack">
        {counters.length ? (
          counters.map((c) => (
            <section className="panel" key={c.id}>
              <PanelHeading
                icon={Store}
                title={`${counterLabel(c.number)} / ${c.name}`}
                action={<Status value={c.status} />}
              />
              <div className="monitor-caption">
                <Clock3 size={14} />
                Billing:{" "}
                {orderedQueue(state, c.id).find((t) => t.status === "BILLING")
                  ?.number ?? "None"}
                <span />
                Next:{" "}
                {orderedQueue(state, c.id).find(
                  (t) => t.status === "WAITING" || t.status === "CALLED",
                )?.number ?? "No waiting customers"}
              </div>
              <QueueTable counter={c} />
            </section>
          ))
        ) : (
          <section className="panel panel-body">
            <p>This counter is no longer available.</p>
            <Link className="text-link" to="/admin/monitor">
              View all counters
            </Link>
          </section>
        )}
      </div>
    </>
  );
}
