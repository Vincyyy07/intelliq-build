import {
  isActiveToken,
  type Counter,
  type DemoState,
  type QueueMetrics,
  type Token,
} from "@/types";
import { minute } from "@/utils/format";

// Replace this adapter with an HTTP predictor when the trained model is available.
export const predictionConfig = {
  setupSeconds: 60,
  secondsPerItem: 20,
  handoverSeconds: 15,
  notificationThresholdMinutes: 3,
};
export interface PredictionService {
  serviceSeconds: (items: number) => number;
  estimate: (counter: Counter, ahead: Token[], now: number) => number | null;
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
};
export const orderedQueue = (s: DemoState, counterId: string) =>
  s.tokens
    .filter((t) => t.counterId === counterId && isActiveToken(t))
    .sort((a, b) => a.sequence - b.sequence);
export function tokenMetrics(
  s: DemoState,
  t: Token,
  now = Date.now(),
): QueueMetrics {
  if (!isActiveToken(t))
    return { position: null, ahead: 0, wait: 0, startAt: t.billingAt ?? null };
  const queue = orderedQueue(s, t.counterId);
  const index = queue.findIndex((q) => q.id === t.id);
  const counter = s.counters.find((c) => c.id === t.counterId)!;
  const wait =
    t.status === "BILLING"
      ? 0
      : predictionService.estimate(counter, queue.slice(0, index), now);
  return {
    position: index + 1,
    ahead: index,
    wait,
    startAt: t.billingAt ?? (wait === null ? null : now + wait * minute),
  };
}
