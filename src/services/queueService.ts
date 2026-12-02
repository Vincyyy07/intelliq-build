import { z } from "zod";
import {
  isActiveToken,
  type DemoState,
  type ScanReceipt,
  type Token,
  type TokenStatus,
} from "@/types";
import { counterLabel, minute, ordinal, uid, waitLabel } from "@/utils/format";
import { requireRole } from "./authService";
import {
  orderedQueue,
  predictionConfig,
  predictionService,
  tokenMetrics,
} from "./predictionService";
import { addNotice, store, transaction } from "./store";

export const joinSchema = z.object({
  customerName: z
    .string()
    .trim()
    .min(2, "Enter at least 2 characters.")
    .max(60, "Use 60 characters or fewer."),
  productCount: z
    .number({ error: "Enter the number of products." })
    .int("Use a whole number.")
    .min(1, "Add at least one product.")
    .max(999, "The demo supports up to 999 products."),
});
export type JoinInput = z.infer<typeof joinSchema>;
export const activeFor = (s: DemoState, userId: string) =>
  s.tokens.find((t) => t.customerId === userId && isActiveToken(t));
export function queuePreview(
  s: DemoState,
  counterId: string,
  now = Date.now(),
) {
  const counter = s.counters.find((c) => c.id === counterId);
  if (!counter)
    throw new Error("This counter no longer exists. Scan another counter.");
  const queue = orderedQueue(s, counterId);
  return {
    counter,
    length: queue.length,
    waiting: queue.filter((t) => t.status !== "BILLING").length,
    position: queue.length + 1,
    wait: predictionService.estimate(counter, queue, now),
  };
}
export const qrPayload = (counterId: string) =>
  JSON.stringify({ type: "intelliq.counter", version: 1, counterId });
export const scanService = {
  receive(raw: string): ScanReceipt {
    const user = requireRole("customer");
    let data: { type?: string; version?: number; counterId?: string };
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error(
        "This is not an IntelliQ checkout QR code. Please scan a counter QR.",
      );
    }
    const s = store.get();
    if (
      !data ||
      data.type !== "intelliq.counter" ||
      data.version !== 1 ||
      !s.counters.some((c) => c.id === data.counterId)
    )
      throw new Error(
        "Unknown checkout QR. Choose a counter from this demo workspace.",
      );
    const receipt = {
      counterId: data.counterId!,
      userId: user.id,
      arrivalAt: Date.now(),
      generation: s.generation,
    };
    sessionStorage.setItem("intelliq.scan", JSON.stringify(receipt));
    return receipt;
  },
  current(): ScanReceipt | null {
    try {
      const r: ScanReceipt = JSON.parse(
        sessionStorage.getItem("intelliq.scan") ?? "null",
      );
      const s = store.get();
      if (
        !r ||
        r.userId !== requireRole("customer").id ||
        r.generation !== s.generation ||
        !Number.isFinite(r.arrivalAt) ||
        r.arrivalAt > Date.now() ||
        Date.now() - r.arrivalAt > 30 * minute ||
        !s.counters.some((c) => c.id === r.counterId)
      )
        return null;
      return r;
    } catch {
      return null;
    }
  },
};
export function audit(
  s: DemoState,
  actorId: string,
  type: string,
  counterId?: string,
  tokenId?: string,
) {
  s.events.push({
    id: uid(),
    actorId,
    type,
    counterId,
    tokenId,
    at: Date.now(),
  });
}
function reconcile(before: DemoState, after: DemoState) {
  const now = Date.now();
  for (const t of after.tokens.filter(isActiveToken)) {
    const old = before.tokens.find((q) => q.id === t.id);
    if (!old || old.status !== t.status) continue;
    const prev = tokenMetrics(before, old, now),
      next = tokenMetrics(after, t, now);
    if (next.position !== prev.position && next.position !== null) {
      addNotice(
        after,
        t.customerId,
        "position",
        next.position === 1 ? "You're next in line" : "Your queue is moving",
        `You're now ${ordinal(next.position)} in line. Estimated wait: ${waitLabel(next.wait)}.`,
        t.id,
      );
    } else if (
      next.wait !== null &&
      Math.abs(next.wait - t.lastReportedWait) >=
        predictionConfig.notificationThresholdMinutes
    ) {
      addNotice(
        after,
        t.customerId,
        "estimate",
        "Wait estimate updated",
        `The new demo estimate for ${t.number} is ${waitLabel(next.wait).toLowerCase()}.`,
        t.id,
      );
    } else continue;
    t.lastReportedWait = next.wait ?? t.lastReportedWait;
    t.updatedAt = now;
  }
}
export const queueTransaction = <T>(fn: (s: DemoState) => T) =>
  transaction((s) => {
    const before = structuredClone(s);
    const result = fn(s);
    reconcile(before, s);
    return result;
  });
export interface QueueService {
  generate(input: JoinInput): Promise<Token>;
  transition(id: string, target: TokenStatus): Promise<void>;
  refreshEstimates(): Promise<void>;
}
export const queueService: QueueService = {
  async generate(input) {
    const valid = joinSchema.parse(input),
      user = requireRole("customer");
    const created = await queueTransaction((s) => {
      const scan = scanService.current();
      if (!scan || scan.generation !== s.generation)
        throw new Error(
          "Your scan expired. Please scan or select the counter again.",
        );
      if (activeFor(s, user.id))
        throw new Error(
          "You already have an active token. Finish or cancel it before joining another queue.",
        );
      const preview = queuePreview(s, scan.counterId);
      if (preview.counter.status !== "ACTIVE")
        throw new Error(
          "This counter is paused. Please select an active counter.",
        );
      const sequence = (s.sequences[scan.counterId] ?? 0) + 1,
        now = Date.now();
      s.sequences[scan.counterId] = sequence;
      const token: Token = {
        ...valid,
        id: uid(),
        number: `C${preview.counter.number}-${String(sequence).padStart(3, "0")}`,
        sequence,
        customerId: user.id,
        counterId: scan.counterId,
        arrivalAt: scan.arrivalAt,
        createdAt: now,
        updatedAt: now,
        status: "WAITING",
        entryWait: preview.wait!,
        lastReportedWait: preview.wait!,
      };
      s.tokens.push(token);
      addNotice(
        s,
        user.id,
        "created",
        "Token generated",
        `Your token ${token.number} is ready to track.`,
        token.id,
      );
      if (preview.counter.staffId)
        addNotice(
          s,
          preview.counter.staffId,
          "created",
          "Customer joined your queue",
          `${token.customerName} joined with token ${token.number}.`,
          token.id,
        );
      audit(s, user.id, "TOKEN_CREATED", token.counterId, token.id);
      return token;
    });
    sessionStorage.removeItem("intelliq.scan");
    return created;
  },
  async transition(id, target) {
    const user = requireRole("customer", "staff", "admin");
    await queueTransaction((s) => {
      const t = s.tokens.find((t) => t.id === id);
      if (!t) throw new Error("This token could not be found.");
      const c = s.counters.find((c) => c.id === t.counterId)!;
      const front = orderedQueue(s, c.id)[0];
      if (
        user.role === "customer" &&
        (t.customerId !== user.id || target !== "CANCELLED")
      )
        throw new Error("You can only cancel your own token.");
      if (user.role === "staff" && c.staffId !== user.id)
        throw new Error("This counter is not assigned to you.");
      const allowed: Record<TokenStatus, TokenStatus[]> = {
        WAITING: ["CALLED", "CANCELLED"],
        CALLED: ["BILLING", "MISSED", "CANCELLED"],
        BILLING: ["SERVED"],
        SERVED: [],
        MISSED: [],
        CANCELLED: [],
      };
      if (!allowed[t.status].includes(target))
        throw new Error(
          "The token was already updated. This action is no longer available.",
        );
      if (
        ["CALLED", "BILLING"].includes(target) &&
        (t.id !== front?.id || c.status !== "ACTIVE")
      )
        throw new Error(
          "Only the next customer at an active counter can be called or billed.",
        );
      const now = Date.now();
      t.status = target;
      t.updatedAt = now;
      if (target === "CALLED") t.calledAt = now;
      if (target === "BILLING") t.billingAt = now;
      if (!isActiveToken(t)) t.completedAt = now;
      const detail = {
        CALLED: [
          "It's your turn",
          `Please go to ${counterLabel(c.number)} for checkout.`,
        ],
        BILLING: [
          "Billing started",
          `Your items are being checked out at ${c.name}.`,
        ],
        SERVED: [
          "Checkout completed",
          `Your token ${t.number} has been marked as served.`,
        ],
        MISSED: [
          "Turn marked as missed",
          "Scan a counter QR to rejoin when you are ready.",
        ],
        CANCELLED: [
          "Token cancelled",
          `${t.number} has been removed from the queue.`,
        ],
        WAITING: ["", ""],
      }[target];
      addNotice(
        s,
        t.customerId,
        target.toLowerCase() as
          | "called"
          | "billing"
          | "served"
          | "missed"
          | "cancelled",
        detail[0],
        detail[1],
        t.id,
      );
      audit(s, user.id, target, c.id, t.id);
    });
  },
  async refreshEstimates() {
    const s = store.get();
    if (
      s.tokens.some((t) => {
        if (t.status !== "WAITING") return false;
        const w = tokenMetrics(s, t).wait;
        return (
          w !== null &&
          Math.abs(w - t.lastReportedWait) >=
            predictionConfig.notificationThresholdMinutes
        );
      })
    )
      await queueTransaction(() => {});
  },
};
