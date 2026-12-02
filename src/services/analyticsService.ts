import type { DemoState } from "@/types";
import { orderedQueue } from "./predictionService";
import { counterLabel, minute } from "@/utils/format";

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
export interface AnalyticsService {
  summarize: typeof summarize;
}
export const analyticsService: AnalyticsService = { summarize };
