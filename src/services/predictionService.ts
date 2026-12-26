import {
  isActiveToken,
  type Counter,
  type DemoState,
  type QueueMetrics,
  type Token,
} from "@/types";
import { minute } from "@/utils/format";
import { apiRequest } from "./apiClient";

export const predictionConfig = {
  setupSeconds: 60,
  secondsPerItem: 20,
  handoverSeconds: 15,
  notificationThresholdMinutes: 3,
};

export interface PredictionApiResponse {
  predicted_minutes: number;
  model_type: string;
  used_ml_model: boolean;
  features_used: Record<string, unknown>;
}

export interface PredictionService {
  serviceSeconds: (items: number) => number;
  estimate: (counter: Counter, ahead: Token[], now: number) => number | null;
  predictServiceTime: (
    itemsCount: number,
    serviceType?: string,
  ) => Promise<PredictionApiResponse>;
  predictWaitingTime: (
    queueLength: number,
    itemsCount: number,
    serviceType?: string,
  ) => Promise<PredictionApiResponse>;
}

export const predictionService: PredictionService = {
  serviceSeconds: (items) =>
    predictionConfig.setupSeconds +
    Math.max(1, items) * predictionConfig.secondsPerItem +
    predictionConfig.handoverSeconds,
  estimate(counter, ahead, now) {
    if (counter.status !== "ACTIVE") return null;
    const seconds = ahead.reduce((sum, t) => {
      const elapsed =
        t.status === "BILLING" && t.billingAt
          ? Math.max(0, (now - t.billingAt) / 1000)
          : 0;
      return sum + Math.max(0, this.serviceSeconds(t.productCount) - elapsed);
    }, 0);
    return Math.max(0, Math.ceil(seconds / 60));
  },
  async predictServiceTime(itemsCount, serviceType = "standard") {
    return apiRequest<PredictionApiResponse>("/api/predictions/service-time", {
      method: "POST",
      body: JSON.stringify({
        items_count: itemsCount,
        service_type: serviceType,
      }),
    });
  },
  async predictWaitingTime(queueLength, itemsCount, serviceType = "standard") {
    return apiRequest<PredictionApiResponse>("/api/predictions/waiting-time", {
      method: "POST",
      body: JSON.stringify({
        queue_length: queueLength,
        items_count: itemsCount,
        service_type: serviceType,
      }),
    });
  },
};

export const orderedQueue = (s: DemoState, counterId: string) =>
  s.tokens
    .filter((t) => t.counterId === counterId && isActiveToken(t))
    .sort((a, b) => {
      // Respect backend priority-and-aging-ordered position when provided
      if (typeof a.position === "number" && typeof b.position === "number") {
        if (a.position !== b.position) return a.position - b.position;
      } else if (typeof a.position === "number") {
        return -1;
      } else if (typeof b.position === "number") {
        return 1;
      }
      return a.sequence - b.sequence;
    });

export function tokenMetrics(
  s: DemoState,
  t: Token,
  now = Date.now(),
): QueueMetrics {
  if (!isActiveToken(t)) {
    return { position: null, ahead: 0, wait: 0, startAt: t.billingAt ?? null };
  }
  const queue = orderedQueue(s, t.counterId);
  const index = queue.findIndex((q) => q.id === t.id);
  const counter = s.counters.find((c) => c.id === t.counterId);
  if (!counter || index === -1) {
    const fallbackWait = t.estimatedWaitMin ?? t.lastReportedWait;
    return {
      position: t.position ?? null,
      ahead: t.peopleAhead ?? 0,
      wait: fallbackWait,
      startAt:
        t.billingAt ??
        (fallbackWait !== null ? now + fallbackWait * minute : null),
    };
  }
  const position = typeof t.position === "number" ? t.position : index + 1;
  const ahead =
    typeof t.peopleAhead === "number" ? t.peopleAhead : Math.max(0, position - 1);
  const localWait =
    t.status === "BILLING"
      ? 0
      : predictionService.estimate(counter, queue.slice(0, index), now) ?? 0;
  const wait =
    counter.status !== "ACTIVE"
      ? null
      : t.status === "BILLING"
        ? 0
        : typeof t.estimatedWaitMin === "number"
          ? t.estimatedWaitMin
          : Math.max(t.lastReportedWait, localWait);
  return {
    position,
    ahead,
    wait,
    startAt:
      t.billingAt ??
      (counter.status === "ACTIVE" && wait !== null
        ? now + wait * minute
        : null),
  };
}
