import { z } from "zod";
import type { DemoState, ScanReceipt, Token, TokenStatus } from "@/types";
import { apiRequest } from "./apiClient";
import { requireRole } from "./authService";
import { orderedQueue, predictionService } from "./predictionService";
import { store } from "./store";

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
    .max(999, "Enter 999 products or fewer."),
  priorityCategory: z.string().optional(),
  isVirtual: z.boolean().optional(),
});
export type JoinInput = z.infer<typeof joinSchema>;

export const activeFor = (s: DemoState, userId: string) =>
  s.tokens.find(
    (t) =>
      t.customerId === userId &&
      ["WAITING", "CALLED", "BILLING"].includes(t.status),
  );

export function queuePreview(
  s: DemoState,
  counterId: string,
  now = Date.now(),
) {
  const counter = s.counters.find((c) => c.id === counterId);
  if (!counter) {
    throw new Error("This counter no longer exists. Scan another counter.");
  }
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

interface StoredScan extends ScanReceipt {
  scanToken?: string;
}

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
    ) {
      throw new Error(
        "Unknown checkout QR. Choose a counter from this workspace.",
      );
    }
    const receipt: StoredScan = {
      counterId: data.counterId!,
      userId: user.id,
      arrivalAt: Date.now(),
      generation: s.generation,
    };
    sessionStorage.setItem("intelliq.scan", JSON.stringify(receipt));
    return receipt;
  },
  async validateRemote(raw: string): Promise<StoredScan> {
    const user = requireRole("customer");
    const res = await apiRequest<{
      counter_id: string;
      scan_token: string;
    }>("/api/queue/scan/validate", {
      method: "POST",
      body: JSON.stringify({ qr_payload: raw }),
    });
    const receipt: StoredScan = {
      counterId: res.counter_id,
      userId: user.id,
      arrivalAt: Date.now(),
      generation: store.get().generation,
      scanToken: res.scan_token,
    };
    sessionStorage.setItem("intelliq.scan", JSON.stringify(receipt));
    return receipt;
  },
  current(): StoredScan | null {
    try {
      const r: StoredScan = JSON.parse(
        sessionStorage.getItem("intelliq.scan") ?? "null",
      );
      const s = store.get();
      if (
        !r ||
        r.userId !== requireRole("customer").id ||
        !Number.isFinite(r.arrivalAt) ||
        Date.now() - r.arrivalAt > 30 * 60_000 ||
        !s.counters.some((c) => c.id === r.counterId)
      ) {
        return null;
      }
      return r;
    } catch {
      return null;
    }
  },
};

export interface CounterRecommendation {
  counter_id: string;
  counter_number: number;
  counter_name: string;
  service_type: string;
  queue_length: number;
  estimated_wait_min: number;
  has_staff: boolean;
  is_recommended: boolean;
}

export interface PriorityOption {
  code: string;
  name: string;
  weight: number;
  aging_minutes: number;
  aging_boost: number;
  requires_verification: boolean;
  is_eligible: boolean;
  ineligible_reason: string | null;
}

export interface QueueService {
  generate(input: JoinInput): Promise<Token>;
  transition(id: string, target: TokenStatus): Promise<void>;
  transfer(id: string, targetCounterId: string): Promise<Token>;
  recommendations(
    itemsCount?: number,
    serviceType?: string,
    excludeCounterId?: string,
  ): Promise<CounterRecommendation[]>;
  priorityOptions(): Promise<PriorityOption[]>;
  refreshEstimates(): Promise<void>;
}

export const queueService: QueueService = {
  async generate(input) {
    const valid = joinSchema.parse(input);
    requireRole("customer");
    const scan = scanService.current();
    if (!scan) {
      throw new Error(
        "Your scan expired. Please scan or select the counter again.",
      );
    }

    const res = await apiRequest<{
      id: string;
      number: string;
      sequence: number;
      counter_id: string;
      customer_id: string;
      customer_name: string;
      product_count: number;
      status: TokenStatus;
      arrival_at: string;
      created_at: string;
      updated_at: string;
      entry_wait_min: number;
      last_reported_wait_min: number;
      service_type?: string;
      priority_category?: string;
      priority_score?: number;
      is_virtual?: boolean;
      predicted_service_min?: number;
      position?: number | null;
      people_ahead?: number;
      estimated_wait_min?: number | null;
    }>("/api/queue/tokens", {
      method: "POST",
      body: JSON.stringify({
        counter_id: scan.counterId,
        customer_name: valid.customerName,
        product_count: valid.productCount,
        priority_category: valid.priorityCategory ?? "REGULAR",
        is_virtual: valid.isVirtual ?? false,
        scan_token: scan.scanToken ?? null,
      }),
    });

    sessionStorage.removeItem("intelliq.scan");
    await store.hydrate();

    return {
      id: res.id,
      number: res.number,
      sequence: res.sequence,
      counterId: res.counter_id,
      customerId: res.customer_id,
      customerName: res.customer_name,
      productCount: res.product_count,
      status: res.status,
      arrivalAt: new Date(res.arrival_at).getTime(),
      createdAt: new Date(res.created_at).getTime(),
      updatedAt: new Date(res.updated_at).getTime(),
      entryWait: res.entry_wait_min,
      lastReportedWait: res.last_reported_wait_min,
      serviceType: res.service_type,
      priorityCategory: res.priority_category,
      priorityScore: res.priority_score,
      isVirtual: res.is_virtual,
      predictedServiceMin: res.predicted_service_min,
      position: res.position ?? null,
      peopleAhead: res.people_ahead,
      estimatedWaitMin: res.estimated_wait_min,
    };
  },

  async transition(id, target) {
    const user = requireRole("customer", "staff", "admin");
    if (user.role === "customer" && target === "CANCELLED") {
      await apiRequest(`/api/queue/tokens/${id}/cancel`, { method: "POST" });
    } else {
      const actionMap: Partial<Record<TokenStatus, string>> = {
        CALLED: "call",
        BILLING: "start",
        SERVED: "complete",
        MISSED: "miss",
        WAITING: "recall",
      };
      const action = actionMap[target];
      if (!action) {
        throw new Error(`Unsupported token transition: ${target}`);
      }
      await apiRequest(`/api/staff/tokens/${id}/${action}`, { method: "POST" });
    }
    await store.hydrate();
  },

  async transfer(id, targetCounterId) {
    requireRole("customer", "staff", "admin");
    const res = await apiRequest<{
      id: string;
      number: string;
      sequence: number;
      counter_id: string;
      customer_id: string;
      customer_name: string;
      product_count: number;
      status: TokenStatus;
      arrival_at: string;
      created_at: string;
      updated_at: string;
      entry_wait_min: number;
      last_reported_wait_min: number;
      service_type?: string;
      priority_category?: string;
      priority_score?: number;
      is_virtual?: boolean;
      predicted_service_min?: number;
      position?: number | null;
      people_ahead?: number;
      estimated_wait_min?: number | null;
    }>(`/api/queue/tokens/${id}/transfer`, {
      method: "POST",
      body: JSON.stringify({ target_counter_id: targetCounterId }),
    });
    await store.hydrate();
    return {
      id: res.id,
      number: res.number,
      sequence: res.sequence,
      counterId: res.counter_id,
      customerId: res.customer_id,
      customerName: res.customer_name,
      productCount: res.product_count,
      status: res.status,
      arrivalAt: new Date(res.arrival_at).getTime(),
      createdAt: new Date(res.created_at).getTime(),
      updatedAt: new Date(res.updated_at).getTime(),
      entryWait: res.entry_wait_min,
      lastReportedWait: res.last_reported_wait_min,
      serviceType: res.service_type,
      priorityCategory: res.priority_category,
      priorityScore: res.priority_score,
      isVirtual: res.is_virtual,
      predictedServiceMin: res.predicted_service_min,
      position: res.position ?? null,
      peopleAhead: res.people_ahead,
      estimatedWaitMin: res.estimated_wait_min,
    };
  },

  async recommendations(itemsCount = 1, serviceType, excludeCounterId) {
    const params = new URLSearchParams({ items_count: String(itemsCount) });
    if (serviceType) params.set("service_type", serviceType);
    if (excludeCounterId) params.set("exclude_counter_id", excludeCounterId);
    return apiRequest<CounterRecommendation[]>(
      `/api/queue/recommendations?${params.toString()}`,
    );
  },

  async priorityOptions() {
    return apiRequest<PriorityOption[]>("/api/queue/priority-options");
  },

  async refreshEstimates() {
    await store.hydrate();
  },
};
