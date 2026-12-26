import { z } from "zod";
import type { Counter, CounterStatus } from "@/types";
import { apiRequest } from "./apiClient";
import { requireRole } from "./authService";
import { store } from "./store";

export const counterSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Enter a counter name.")
    .max(45, "Use 45 characters or fewer."),
});

interface BackendCounter {
  id: string;
  number: number;
  name: string;
  status: CounterStatus;
  staff_id: string | null;
  created_at: string;
}

export interface CounterService {
  save(name: string, id?: string): Promise<Counter>;
  setStatus(id: string, status: CounterStatus): Promise<void>;
  assign(staffId: string, counterId: string | null): Promise<void>;
  remove(id: string): Promise<void>;
}

export const counterService: CounterService = {
  async save(name, id) {
    requireRole("admin");
    const valid = counterSchema.parse({ name });
    const res = id
      ? await apiRequest<BackendCounter>(`/api/counters/${id}`, {
          method: "PUT",
          body: JSON.stringify({ name: valid.name }),
        })
      : await apiRequest<BackendCounter>("/api/counters", {
          method: "POST",
          body: JSON.stringify({ name: valid.name, service_type: "standard" }),
        });
    await store.hydrate();
    return {
      id: res.id,
      number: res.number,
      name: res.name,
      status: res.status,
      staffId: res.staff_id,
      createdAt: new Date(res.created_at).getTime(),
    };
  },
  async setStatus(id, status) {
    requireRole("staff", "admin");
    const action = status === "PAUSED" ? "pause" : "resume";
    await apiRequest(`/api/staff/counters/${id}/${action}`, {
      method: "POST",
    });
    await store.hydrate();
  },
  async assign(staffId, counterId) {
    requireRole("admin");
    if (counterId) {
      await apiRequest(`/api/counters/${counterId}/assign`, {
        method: "POST",
        body: JSON.stringify({ staff_id: staffId }),
      });
    } else {
      const current = store
        .get()
        .counters.find((c) => c.staffId === staffId);
      if (current) {
        await apiRequest(`/api/counters/${current.id}/assign`, {
          method: "POST",
          body: JSON.stringify({ staff_id: null }),
        });
      }
    }
    await store.hydrate();
  },
  async remove(id) {
    requireRole("admin");
    await apiRequest(`/api/counters/${id}`, {
      method: "DELETE",
    });
    await store.hydrate();
  },
};
