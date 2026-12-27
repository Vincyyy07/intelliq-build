import type { DemoState } from "@/types";
import { counterLabel, minute } from "@/utils/format";
import { apiRequest } from "./apiClient";
import { orderedQueue } from "./predictionService";

const avg = (arr: number[]) =>
  arr.length
    ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10
    : null;

function summarize(s: DemoState, now: number, days = 1) {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  midnight.setDate(midnight.getDate() - days + 1);
  const start = midnight.getTime(),
    rows = s.tokens.filter((t) => t.arrivalAt >= start && t.arrivalAt <= now);
  const actual = rows
    .filter((t) => t.billingAt !== undefined)
    .map((t) => Math.max(0, (t.billingAt! - t.arrivalAt) / minute));
  const counters = s.counters.map((c) => {
    const busy = s.tokens
      .filter((t) => t.counterId === c.id && t.billingAt !== undefined)
      .reduce(
        (sum, t) =>
          sum +
          Math.max(
            0,
            Math.min(t.completedAt ?? now, now) - Math.max(t.billingAt!, start),
          ),
        0,
      );
    return {
      name: counterLabel(c.number),
      queue: orderedQueue(s, c.id).filter((t) => t.status !== "BILLING").length,
      utilization: Math.min(
        100,
        Math.round(
          (busy / Math.max(1, now - Math.max(start, c.createdAt))) * 100,
        ),
      ),
    };
  });
  const hours = Array.from({ length: 24 }, (_, hour) => {
    const items = rows.filter((t) => new Date(t.arrivalAt).getHours() === hour);
    return {
      hour: `${String(hour).padStart(2, "0")}:00`,
      arrivals: items.length,
      predicted: avg(items.map((t) => t.entryWait)),
      actual: avg(
        items
          .filter((t) => t.billingAt)
          .map((t) => (t.billingAt! - t.arrivalAt) / minute),
      ),
    };
  });
  const outcomes = ["SERVED", "MISSED"].map((status) => ({
    name: status === "SERVED" ? "Completed" : "Missed",
    value: s.tokens.filter(
      (t) =>
        t.status === status &&
        t.completedAt !== undefined &&
        t.completedAt >= start &&
        t.completedAt <= now,
    ).length,
  }));
  return {
    customers: new Set(rows.map((t) => t.customerId)).size,
    waiting: s.tokens.filter(
      (t) => t.status === "WAITING" || t.status === "CALLED",
    ).length,
    billing: s.tokens.filter((t) => t.status === "BILLING").length,
    completed: outcomes[0].value,
    missed: outcomes[1].value,
    active: s.counters.filter((c) => c.status === "ACTIVE").length,
    predicted: avg(rows.map((t) => t.entryWait)),
    actual: avg(actual),
    counters,
    hours,
    outcomes,
    count: rows.length,
  };
}

export interface ForecastHour {
  hour: number;
  hour_label: string;
  historical_avg_arrivals: number;
  weekday_avg_arrivals?: number;
  live_arrivals?: number;
  scheduled_appointments?: number;
  forecast_arrivals: number;
  is_peak_predicted: boolean;
  recommended_counters: number;
}

export interface ForecastSummary {
  target_date: string;
  day_of_week: number;
  day_name?: string;
  methodology: string;
  live_tokens_used?: number;
  peak_hours: string[];
  hourly_series: ForecastHour[];
}

export interface BottleneckAlert {
  id: string;
  counter_id: string | null;
  severity: string;
  reason_code: string;
  message: string;
  recommendation: string;
  is_resolved: boolean;
  created_at: string;
}

export interface AllocationRecommendation {
  action: string;
  priority: string;
  counter_id: string | null;
  counter_name: string | null;
  suggested_staff_id: string | null;
  suggested_staff_name: string | null;
  reason: string;
  requires_admin_confirmation: boolean;
}

export interface AnalyticsService {
  summarize: typeof summarize;
  fetchForecasts(targetDate?: string): Promise<ForecastSummary>;
  fetchBottlenecks(): Promise<BottleneckAlert[]>;
  resolveBottleneck(id: string): Promise<BottleneckAlert>;
  fetchAllocationRecommendations(): Promise<AllocationRecommendation[]>;
}

export const analyticsService: AnalyticsService = {
  summarize,
  fetchForecasts: (targetDate?: string) =>
    apiRequest<ForecastSummary>(
      targetDate
        ? `/api/analytics/forecasts?target_date=${encodeURIComponent(targetDate)}`
        : "/api/analytics/forecasts",
    ),
  fetchBottlenecks: () => apiRequest<BottleneckAlert[]>("/api/analytics/bottlenecks"),
  resolveBottleneck: (id: string) =>
    apiRequest<BottleneckAlert>(`/api/analytics/bottlenecks/${id}/resolve`, {
      method: "POST",
    }),
  fetchAllocationRecommendations: () =>
    apiRequest<AllocationRecommendation[]>(
      "/api/analytics/allocation-recommendations",
    ),
};
