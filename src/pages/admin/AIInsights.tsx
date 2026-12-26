import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock3,
  RefreshCw,
  Sparkles,
  Store,
  TrendingUp,
  UsersRound,
} from "lucide-react";
import {
  EmptyState,
  LiveLabel,
  Metric,
  PageTitle,
  PanelHeading,
  Spinner,
  Status,
} from "@/components/ui";
import { useApp } from "@/context/AppContext";
import {
  analyticsService,
  type AllocationRecommendation,
  type BottleneckAlert,
  type ForecastSummary,
} from "@/services/analyticsService";
import { apiRequest } from "@/services/apiClient";
import { counterLabel, errorText } from "@/utils/format";

interface AIInsightsPayload {
  gemini_configured?: boolean;
  gemini_model?: string | null;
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

export function AIInsightsPage() {
  const { state, now, notify } = useApp();
  const [forecast, setForecast] = useState<ForecastSummary | null>(null);
  const [alerts, setAlerts] = useState<BottleneckAlert[]>([]);
  const [allocations, setAllocations] = useState<AllocationRecommendation[]>(
    [],
  );
  const [mlInsights, setMlInsights] = useState<AIInsightsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const summary = useMemo(
    () => analyticsService.summarize(state, now, 1),
    [state, now],
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [fc, bn, al, ml] = await Promise.all([
        analyticsService.fetchForecasts(),
        analyticsService.fetchBottlenecks(),
        analyticsService.fetchAllocationRecommendations(),
        apiRequest<AIInsightsPayload>("/api/ai/insights"),
      ]);
      setForecast(fc);
      setAlerts(bn.filter((a) => !a.is_resolved));
      setAllocations(al);
      setMlInsights(ml);
    } catch (err) {
      notify(errorText(err), "error");
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, state.revision]);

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

  // Derive natural-language executive insights strictly from live data
  const executiveInsights = useMemo(() => {
    const items: Array<{ title: string; detail: string; tone: string }> = [];

    // 1. Peak hours
    const busiestObserved = [...summary.hours]
      .filter((h) => h.arrivals > 0)
      .sort((a, b) => b.arrivals - a.arrivals)[0];
    if (forecast?.peak_hours?.length) {
      items.push({
        title: "Peak hours forecasted",
        detail: `Expected peak windows for ${forecast.target_date}: ${forecast.peak_hours.join(", ")}${
          busiestObserved
            ? `. Busiest observed hour today so far: ${busiestObserved.hour} (${busiestObserved.arrivals} arrivals).`
            : "."
        }`,
        tone: "info",
      });
    } else if (busiestObserved) {
      items.push({
        title: "Observed peak arrival hour",
        detail: `Today's busiest hour so far is ${busiestObserved.hour} with ${busiestObserved.arrivals} customer arrival${busiestObserved.arrivals === 1 ? "" : "s"}.`,
        tone: "info",
      });
    } else {
      items.push({
        title: "Peak hour demand",
        detail:
          "No peak congestion hours detected yet today. Forecasts will update automatically as checkouts arrive.",
        tone: "ok",
      });
    }

    // 2. Arrival trend & completion
    items.push({
      title: "Customer arrival & throughput trend",
      detail: `${summary.count} queue visit${summary.count === 1 ? "" : "s"} recorded today across ${summary.customers} unique customer${summary.customers === 1 ? "" : "s"}. Currently ${summary.waiting} waiting, ${summary.billing} billing, ${summary.completed} completed, and ${summary.missed} missed.`,
      tone: summary.missed > summary.completed && summary.missed > 0 ? "warn" : "ok",
    });

    // 3. Overloaded counter / congestion check
    const overloaded = [...summary.counters]
      .filter((c) => c.queue > 0 || c.utilization > 0)
      .sort((a, b) => b.queue - a.queue || b.utilization - a.utilization)[0];
    if (alerts.length > 0) {
      items.push({
        title: `Queue congestion detected (${alerts.length} active alert${alerts.length === 1 ? "" : "s"})`,
        detail: `${alerts[0].message} — ${alerts[0].recommendation}`,
        tone: "warn",
      });
    } else if (overloaded && overloaded.queue >= 3) {
      items.push({
        title: `Highest load: ${overloaded.name}`,
        detail: `${overloaded.name} currently holds ${overloaded.queue} waiting customer${overloaded.queue === 1 ? "" : "s"} (${overloaded.utilization}% utilization). Consider steering new customers to less busy counters.`,
        tone: "warn",
      });
    } else {
      items.push({
        title: "Counter load balance",
        detail: overloaded
          ? `Highest current load is ${overloaded.name} with ${overloaded.queue} waiting (${overloaded.utilization}% utilization). No congestion alerts active.`
          : "All counters are currently uncongested with balanced load.",
        tone: "ok",
      });
    }

    // 4. Average waiting time & prediction drift
    if (summary.predicted !== null && summary.actual !== null) {
      const diff = Math.round((summary.actual - summary.predicted) * 10) / 10;
      const relation =
        Math.abs(diff) <= 1
          ? "closely matching"
          : diff > 0
            ? `running ${diff} min above`
            : `running ${Math.abs(diff)} min below`;
      items.push({
        title: "Average waiting time analysis",
        detail: `Actual average wait is ${summary.actual} min, ${relation} the Gradient Boosting predicted average of ${summary.predicted} min.`,
        tone: diff > 2 ? "warn" : "ok",
      });
    } else if (summary.predicted !== null) {
      items.push({
        title: "Average waiting time analysis",
        detail: `Predicted average wait today is ${summary.predicted} min. Actual average will populate once waiting tokens enter billing.`,
        tone: "info",
      });
    } else {
      items.push({
        title: "Average waiting time analysis",
        detail:
          "No queue tokens have been recorded today yet to compare predicted vs. actual waiting times.",
        tone: "info",
      });
    }

    // 5. Open counter & staffing recommendation
    if (allocations.length > 0) {
      const top = allocations[0];
      items.push({
        title: "Counter & staff recommendation",
        detail: `${top.action.replace(/_/g, " ")} (${top.priority}): ${top.reason}${top.suggested_staff_name ? ` Suggested staff: ${top.suggested_staff_name}.` : ""}`,
        tone: "warn",
      });
    } else {
      items.push({
        title: "Counter & staff recommendation",
        detail: `${summary.active} of ${state.counters.length} counters are active. Current staffing matches live demand; no additional counters required right now.`,
        tone: "ok",
      });
    }

    return items;
  }, [summary, forecast, alerts, allocations, state.counters.length]);

  const ev = mlInsights?.evaluation;
  const openCounterRec = allocations.filter((a) =>
    a.action.toLowerCase().includes("open"),
  ).length;
  const forecastHours = (forecast?.hourly_series ?? []).filter(
    (h) => h.forecast_arrivals > 0 || h.historical_avg_arrivals > 0 || h.is_peak_predicted,
  );

  return (
    <>
      <PageTitle
        eyebrow="Admin workspace"
        title="AI Insights & Recommendations"
        description="Live operational intelligence powered by queue analytics, bottleneck detection, staffing optimization, and the deployed Gradient Boosting models."
        action={
          <button
            type="button"
            className="btn secondary"
            disabled={loading}
            onClick={() => void loadAll()}
          >
            {loading ? <Spinner /> : <RefreshCw size={15} />}
            Refresh insights
          </button>
        }
      />

      <div className="metrics-grid admin-metrics">
        <Metric
          icon={AlertTriangle}
          label="Active bottleneck alerts"
          value={alerts.length}
        />
        <Metric
          icon={UsersRound}
          label="Staff / counter actions"
          value={allocations.length}
        />
        <Metric
          icon={Clock3}
          label="Forecasted peak hours"
          value={forecast?.peak_hours.length ?? 0}
        />
        <Metric
          icon={Store}
          label="Open-counter suggestions"
          value={openCounterRec}
        />
      </div>

      <section className="panel section-gap">
        <PanelHeading
          icon={Sparkles}
          title="Executive AI insights (live queue data)"
          count={executiveInsights.length}
          action={<LiveLabel />}
        />
        <div className="panel-body">
          {loading && !forecast ? (
            <div className="rec-loading">
              <Spinner /> Generating live insights from queue records...
            </div>
          ) : (
            <div className="insights-grid">
              {executiveInsights.map((item) => (
                <div key={item.title} className="insight-box">
                  <h3>
                    {item.tone === "warn" ? (
                      <AlertTriangle size={15} />
                    ) : item.tone === "ok" ? (
                      <CheckCircle2 size={15} />
                    ) : (
                      <TrendingUp size={15} />
                    )}
                    {item.title}
                  </h3>
                  <p className="small muted">{item.detail}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <div className="two-column section-gap">
        <section className="panel">
          <PanelHeading
            icon={AlertTriangle}
            title="Active bottleneck & congestion alerts"
            count={alerts.length}
          />
          <div className="panel-body">
            {alerts.length === 0 ? (
              <EmptyState icon={CheckCircle2} title="No active bottlenecks">
                Queue flow is healthy across all monitored counters.
              </EmptyState>
            ) : (
              <div className="insight-list">
                {alerts.map((a) => (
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
        </section>

        <section className="panel">
          <PanelHeading
            icon={UsersRound}
            title="Staff allocation & counter recommendations"
            count={allocations.length}
          />
          <div className="panel-body">
            {allocations.length === 0 ? (
              <EmptyState icon={Store} title="Staffing is balanced">
                No additional counters or staff reassignments are needed right
                now.
              </EmptyState>
            ) : (
              <div className="insight-list">
                {allocations.map((rec, i) => (
                  <div key={i} className="insight-item">
                    <div>
                      <strong>
                        {rec.action.replace(/_/g, " ")} • {rec.priority}
                      </strong>
                      <small>
                        {rec.reason}
                        {rec.counter_name ? ` Counter: ${rec.counter_name}.` : ""}
                        {rec.suggested_staff_name
                          ? ` Suggested staff: ${rec.suggested_staff_name}.`
                          : ""}
                      </small>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      <section className="panel section-gap">
        <PanelHeading
          icon={BarChart3}
          title="Hourly arrival forecast & counter capacity"
          count={forecastHours.length}
          action={
            forecast ? (
              <span className="small muted">
                {forecast.target_date} • {forecast.methodology}
              </span>
            ) : undefined
          }
        />
        {forecastHours.length === 0 ? (
          <EmptyState icon={Clock3} title="No hourly forecast series yet">
            Hourly arrival projections will appear once forecast data is
            available.
          </EmptyState>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Hour</th>
                  <th>Historical Avg</th>
                  <th>Forecast Arrivals</th>
                  <th>Peak Risk</th>
                  <th>Recommended Counters</th>
                </tr>
              </thead>
              <tbody>
                {forecastHours.map((h) => (
                  <tr key={h.hour}>
                    <td className="medium-text">{h.hour_label}</td>
                    <td>{h.historical_avg_arrivals.toFixed(1)}</td>
                    <td>{h.forecast_arrivals.toFixed(1)}</td>
                    <td>
                      <Status value={h.is_peak_predicted ? "HIGH" : "ACTIVE"} />
                    </td>
                    <td>{h.recommended_counters}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel section-gap">
        <PanelHeading
          icon={Activity}
          title="Counter demand snapshot"
          count={state.counters.length}
        />
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Counter</th>
                <th>Status</th>
                <th>Waiting Queue</th>
                <th>Utilization</th>
              </tr>
            </thead>
            <tbody>
              {state.counters.map((c, idx) => {
                const stat = summary.counters[idx];
                return (
                  <tr key={c.id}>
                    <td className="medium-text">
                      {counterLabel(c.number)} — {c.name}
                    </td>
                    <td>
                      <Status value={c.status} />
                    </td>
                    <td>{stat?.queue ?? 0}</td>
                    <td>{stat?.utilization ?? 0}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {ev && (
        <section className="panel section-gap">
          <PanelHeading
            icon={Sparkles}
            title="Deployed ML model metrics (Gradient Boosting Regressor)"
          />
          <div className="panel-body">
            <p className="small muted" style={{ marginBottom: 12 }}>
              Chronological held-out test split: {ev.test_period} ({ev.test_rows}{" "}
              records). Train period: {ev.train_period}.
            </p>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Target</th>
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
                      {(mlInsights?.top_features?.service_time ?? [])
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
                      {(mlInsights?.top_features?.waiting_time ?? [])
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
