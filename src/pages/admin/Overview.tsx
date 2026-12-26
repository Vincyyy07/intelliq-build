import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Clock3,
  CreditCard,
  History,
  Hourglass,
  ListOrdered,
  Search,
  Sparkles,
  Store,
  Timer,
  UsersRound,
  UserX,
} from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { useApp } from "@/context/AppContext";
import {
  EmptyState,
  LiveLabel,
  Metric,
  PageTitle,
  PanelHeading,
  Spinner,
  Status,
  TextLink,
} from "@/components/ui";
import {
  analyticsService,
  type AllocationRecommendation,
  type BottleneckAlert,
  type ForecastSummary,
} from "@/services/analyticsService";
import { apiRequest } from "@/services/apiClient";
import { orderedQueue } from "@/services/predictionService";
import {
  queueService,
  type CounterRecommendation,
} from "@/services/queueService";
import { AnalyticsCharts, QueueChart } from "@/features/analytics/Charts";
import { QueueTable } from "@/features/queue/QueueTable";
import { isActiveToken } from "@/types";
import {
  counterLabel,
  date,
  errorText,
  time,
  titleCase,
  waitLabel,
} from "@/utils/format";

interface AIInsightsPayload {
  evaluation: {
    train_period: string;
    test_period: string;
    test_rows: number;
    service_time_model: {
      algorithm: string;
      metrics: { mae_min: number; rmse_min: number; r2: number };
    };
    waiting_time_model: {
      algorithm: string;
      metrics: { mae_min: number; rmse_min: number; r2: number };
    };
  } | null;
  top_features?: Record<
    string,
    Array<{ feature: string; importance_mean_mae: number }>
  >;
}

export function AdminOverview() {
  const { state, now, notify } = useApp(),
    d = analyticsService.summarize(state, now);
  const [counterRecs, setCounterRecs] = useState<
    Record<string, CounterRecommendation>
  >({});
  const [eventFilter, setEventFilter] = useState<"all" | "transfers">("all");
  const [forecast, setForecast] = useState<ForecastSummary | null>(null);
  const [alerts, setAlerts] = useState<BottleneckAlert[]>([]);
  const [allocations, setAllocations] = useState<AllocationRecommendation[]>(
    [],
  );
  const [insightsLoading, setInsightsLoading] = useState(true);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const loadInsights = useCallback(async () => {
    setInsightsLoading(true);
    try {
      const [fc, bn, al] = await Promise.all([
        analyticsService.fetchForecasts(),
        analyticsService.fetchBottlenecks(),
        analyticsService.fetchAllocationRecommendations(),
      ]);
      setForecast(fc);
      setAlerts(bn.filter((a) => !a.is_resolved));
      setAllocations(al);
    } catch {
      // Keep base metrics functional even if insights call fails transiently
    } finally {
      setInsightsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInsights();
  }, [loadInsights, state.revision]);

  useEffect(() => {
    let cancelled = false;
    void queueService
      .recommendations(1)
      .then((rows) => {
        if (cancelled) return;
        const map: Record<string, CounterRecommendation> = {};
        for (const r of rows) map[r.counter_id] = r;
        setCounterRecs(map);
      })
      .catch(() => {
        // Keep queue length display even if prediction call fails
      });
    return () => {
      cancelled = true;
    };
  }, [state.revision]);

  const resolveAlert = async (id: string) => {
    setResolvingId(id);
    try {
      await analyticsService.resolveBottleneck(id);
      setAlerts((prev) => prev.filter((a) => a.id !== id));
      notify("Bottleneck alert marked resolved.");
    } catch (err) {
      notify(errorText(err), "error");
    } finally {
      setResolvingId(null);
    }
  };

  const transferCount = state.events.filter(
    (e) => e.type === "TOKEN_TRANSFERRED",
  ).length;
  const visibleEvents = [...state.events]
    .filter((e) => eventFilter === "all" || e.type === "TOKEN_TRANSFERRED")
    .sort((a, b) => b.at - a.at)
    .slice(0, eventFilter === "transfers" ? 10 : 6);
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
            <Activity size={14} />
            Live AI &amp; DB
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
            {state.counters.map((c) => {
              const rec = counterRecs[c.id];
              const qLen = orderedQueue(state, c.id).length;
              return (
                <Link key={c.id} to={`/admin/monitor?counter=${c.id}`}>
                  <span className="counter-symbol">
                    <Store size={18} />
                  </span>
                  <span>
                    <strong>{c.name}</strong>
                    <small>
                      {counterLabel(c.number)} • {qLen} in queue •{" "}
                      {c.status !== "ACTIVE"
                        ? "Unavailable"
                        : rec
                          ? `Est. wait ${waitLabel(rec.estimated_wait_min)}`
                          : "Available"}
                    </small>
                  </span>
                  <Status value={c.status} />
                </Link>
              );
            })}
          </div>
        </section>
      </div>

      <section className="panel section-gap">
        <PanelHeading
          icon={Sparkles}
          title="AI insights & recommendations"
          count={alerts.length + allocations.length}
          action={
            <div className="event-filter-group">
              <TextLink to="/admin/insights" arrow={false}>
                Open AI Insights
              </TextLink>
              <LiveLabel />
            </div>
          }
        />
        <div className="panel-body">
          {insightsLoading && !forecast ? (
            <div className="rec-loading">
              <Spinner /> Analyzing forecasts, bottlenecks, and staffing...
            </div>
          ) : (
            <div className="insights-grid">
              <div className="insight-box">
                <h3>
                  <Clock3 size={15} /> Peak-hour forecast
                </h3>
                {forecast && forecast.peak_hours.length > 0 ? (
                  <>
                    <p className="small muted">
                      {forecast.target_date} • {forecast.methodology}
                    </p>
                    <div className="insight-chips">
                      {forecast.peak_hours.map((h) => (
                        <span key={h} className="priority-chip">
                          {h}
                        </span>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="small muted">No peak hours forecasted today.</p>
                )}
              </div>

              <div className="insight-box">
                <h3>
                  <AlertTriangle size={15} /> Bottleneck alerts ({alerts.length})
                </h3>
                {alerts.length === 0 ? (
                  <p className="small muted">
                    No active congestion or bottleneck alerts.
                  </p>
                ) : (
                  <div className="insight-list">
                    {alerts.slice(0, 3).map((a) => (
                      <div key={a.id} className="insight-item">
                        <div>
                          <strong>
                            [{a.severity}] {a.message}
                          </strong>
                          <small>{a.recommendation}</small>
                        </div>
                        <button
                          type="button"
                          className="btn secondary small-btn"
                          disabled={resolvingId === a.id}
                          onClick={() => void resolveAlert(a.id)}
                        >
                          {resolvingId === a.id ? <Spinner /> : "Resolve"}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="insight-box">
                <h3>
                  <UsersRound size={15} /> Staff &amp; counter recommendations (
                  {allocations.length})
                </h3>
                {allocations.length === 0 ? (
                  <p className="small muted">
                    Staffing and open counters are currently balanced.
                  </p>
                ) : (
                  <div className="insight-list">
                    {allocations.slice(0, 3).map((rec, i) => (
                      <div key={i} className="insight-item">
                        <div>
                          <strong>
                            {rec.action.replace(/_/g, " ")} ({rec.priority})
                          </strong>
                          <small>
                            {rec.reason}
                            {rec.suggested_staff_name
                              ? ` Suggested: ${rec.suggested_staff_name}.`
                              : ""}
                          </small>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="panel section-gap">
        <PanelHeading
          icon={Activity}
          title="Recent queue activity"
          action={
            <div className="event-filter-group">
              <div className="appt-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={eventFilter === "all"}
                  className={eventFilter === "all" ? "active" : ""}
                  onClick={() => setEventFilter("all")}
                >
                  All
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={eventFilter === "transfers"}
                  className={eventFilter === "transfers" ? "active" : ""}
                  onClick={() => setEventFilter("transfers")}
                >
                  <ArrowRightLeft size={12} /> Transfers ({transferCount})
                </button>
              </div>
              <LiveLabel />
            </div>
          }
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
              {visibleEvents.length === 0 ? (
                <tr>
                  <td colSpan={4} className="empty-table-cell">
                    {eventFilter === "transfers"
                      ? "No token transfers recorded yet."
                      : "No queue activity recorded yet."}
                  </td>
                </tr>
              ) : (
                visibleEvents.map((e) => (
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
                ))
              )}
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
  const [insights, setInsights] = useState<AIInsightsPayload | null>(null);

  useEffect(() => {
    void apiRequest<AIInsightsPayload>("/api/ai/insights")
      .then(setInsights)
      .catch(() => {
        // Keep charts visible if insights endpoint fails
      });
  }, []);

  const ev = insights?.evaluation;
  return (
    <>
      <PageTitle
        eyebrow="Admin workspace"
        title="Queue analytics"
        description="Explore live queue performance, historical checkout analytics, and Gradient Boosting model metrics."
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
        <Activity size={15} />
        Queue analytics<span>{data.count} visits in this period</span>
      </div>
      <AnalyticsCharts data={data} />

      {ev && (
        <section className="panel section-gap">
          <PanelHeading
            icon={Sparkles}
            title="Deployed AI model performance (Gradient Boosting Regressor)"
          />
          <div className="panel-body">
            <p className="small muted" style={{ marginBottom: 12 }}>
              Evaluated on chronological held-out test split: {ev.test_period} (
              {ev.test_rows} records). Train period: {ev.train_period}.
            </p>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Model</th>
                    <th>Algorithm</th>
                    <th>MAE (min)</th>
                    <th>RMSE (min)</th>
                    <th>R² Score</th>
                    <th>Top Features (ΔMAE)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="medium-text">Service-Time</td>
                    <td>{ev.service_time_model.algorithm}</td>
                    <td>{ev.service_time_model.metrics.mae_min.toFixed(4)}</td>
                    <td>{ev.service_time_model.metrics.rmse_min.toFixed(4)}</td>
                    <td>{ev.service_time_model.metrics.r2.toFixed(4)}</td>
                    <td>
                      {(insights?.top_features?.service_time ?? [])
                        .slice(0, 3)
                        .map(
                          (f) =>
                            `${f.feature} (${f.importance_mean_mae.toFixed(3)})`,
                        )
                        .join(", ") || "—"}
                    </td>
                  </tr>
                  <tr>
                    <td className="medium-text">Waiting-Time</td>
                    <td>{ev.waiting_time_model.algorithm}</td>
                    <td>{ev.waiting_time_model.metrics.mae_min.toFixed(4)}</td>
                    <td>{ev.waiting_time_model.metrics.rmse_min.toFixed(4)}</td>
                    <td>{ev.waiting_time_model.metrics.r2.toFixed(4)}</td>
                    <td>
                      {(insights?.top_features?.waiting_time ?? [])
                        .slice(0, 3)
                        .map(
                          (f) =>
                            `${f.feature} (${f.importance_mean_mae.toFixed(3)})`,
                        )
                        .join(", ") || "—"}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}
    </>
  );
}

export function MonitorPage() {
  const { state } = useApp(),
    [params, setParams] = useSearchParams(),
    selected = params.get("counter") ?? "all";
  const [historyQuery, setHistoryQuery] = useState("");
  const [historyStatus, setHistoryStatus] = useState("ALL");

  const counters = state.counters.filter(
    (c) => selected === "all" || c.id === selected,
  );
  const historyTokens = state.tokens
    .filter(
      (t) =>
        !isActiveToken(t) &&
        (selected === "all" || t.counterId === selected) &&
        (historyStatus === "ALL" || t.status === historyStatus) &&
        `${t.number} ${t.customerName}`
          .toLowerCase()
          .includes(historyQuery.toLowerCase()),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 50);

  return (
    <>
      <PageTitle
        eyebrow="Admin workspace"
        title="Queue monitor"
        description="Inspect live queues, manage tokens, and review queue history across every counter."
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
              <QueueTable counter={c} controls />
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

      <section className="panel section-gap">
        <PanelHeading
          icon={History}
          title="Queue history"
          count={historyTokens.length}
        />
        <div className="filter-bar">
          <label className="search-box">
            <Search size={16} />
            <input
              aria-label="Search queue history"
              placeholder="Search token or customer..."
              value={historyQuery}
              onChange={(e) => setHistoryQuery(e.target.value)}
            />
          </label>
          <select
            aria-label="Filter history status"
            value={historyStatus}
            onChange={(e) => setHistoryStatus(e.target.value)}
          >
            <option value="ALL">All outcomes</option>
            {["SERVED", "MISSED", "CANCELLED"].map((s) => (
              <option key={s} value={s}>
                {titleCase(s)}
              </option>
            ))}
          </select>
        </div>
        {historyTokens.length === 0 ? (
          <EmptyState icon={History} title="No historical tokens yet">
            Completed, missed, and cancelled tokens will appear here.
          </EmptyState>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Token</th>
                  <th>Customer</th>
                  <th>Counter</th>
                  <th>Arrived</th>
                  <th>Entry wait</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {historyTokens.map((t) => {
                  const c = state.counters.find((x) => x.id === t.counterId);
                  return (
                    <tr key={t.id}>
                      <td>
                        <Link
                          className="token-link"
                          to={`/admin/token/${t.id}`}
                        >
                          {t.number}
                        </Link>
                      </td>
                      <td>{t.customerName}</td>
                      <td>{c ? counterLabel(c.number) : "Counter"}</td>
                      <td>
                        {date(t.arrivalAt)} <small>{time(t.arrivalAt)}</small>
                      </td>
                      <td>{waitLabel(t.entryWait)}</td>
                      <td>
                        <Status value={t.status} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
