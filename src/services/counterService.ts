import { z } from "zod";
import type { Counter, CounterStatus } from "@/types";
import { requireRole } from "./authService";
import { audit, queueTransaction } from "./queueService";
import { orderedQueue } from "./predictionService";
import { addNotice } from "./store";

export const counterSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Enter a counter name.")
    .max(45, "Use 45 characters or fewer."),
});
export interface CounterService {
  save(name: string, id?: string): Promise<Counter>;
  setStatus(id: string, status: CounterStatus): Promise<void>;
  assign(staffId: string, counterId: string | null): Promise<void>;
  remove(id: string): Promise<void>;
}
export const counterService: CounterService = {
  async save(name, id) {
    const user = requireRole("admin"),
      valid = counterSchema.parse({ name });
    return queueTransaction((s) => {
      if (
        s.counters.some(
          (c) =>
            c.id !== id && c.name.toLowerCase() === valid.name.toLowerCase(),
        )
      )
        throw new Error("A counter already uses this name.");
      let c = s.counters.find((c) => c.id === id);
      if (id && !c) throw new Error("Counter not found.");
      if (c) c.name = valid.name;
      else {
        const number = s.nextCounter++;
        c = {
          id: `c${number}`,
          number,
          name: valid.name,
          status: "ACTIVE",
          staffId: null,
          createdAt: Date.now(),
        };
        s.counters.push(c);
        s.sequences[c.id] = 0;
      }
      audit(s, user.id, id ? "COUNTER_EDITED" : "COUNTER_CREATED", c.id);
      return c;
    });
  },
  async setStatus(id, status) {
    const user = requireRole("staff", "admin");
    await queueTransaction((s) => {
      const c = s.counters.find((c) => c.id === id);
      if (!c || (user.role === "staff" && c.staffId !== user.id))
        throw new Error("This counter is not assigned to you.");
      if (c.status === status) return;
      c.status = status;
      for (const t of orderedQueue(s, id))
        addNotice(
          s,
          t.customerId,
          status === "PAUSED" ? "paused" : "resumed",
          status === "PAUSED"
            ? "Your counter is paused"
            : "Your counter has reopened",
          status === "PAUSED"
            ? "Your place is saved. Estimates resume when the counter reopens."
            : "Your queue is moving again. View your updated estimate.",
          t.id,
        );
      for (const id of new Set(["admin", ...(c.staffId ? [c.staffId] : [])]))
        addNotice(
          s,
          id,
          status === "PAUSED" ? "paused" : "resumed",
          `${c.name} ${status === "PAUSED" ? "paused" : "resumed"}`,
          `Counter ${c.number} is now ${status.toLowerCase()}.`,
        );
      audit(s, user.id, `COUNTER_${status}`, c.id);
    });
  },
  async assign(staffId, counterId) {
    const user = requireRole("admin");
    await queueTransaction((s) => {
      if (!s.users.some((u) => u.id === staffId && u.role === "staff"))
        throw new Error("Staff account not found.");
      const target = s.counters.find((c) => c.id === counterId);
      if (counterId && !target) throw new Error("Counter not found.");
      for (const c of s.counters) if (c.staffId === staffId) c.staffId = null;
      if (target) target.staffId = staffId;
      audit(s, user.id, "STAFF_ASSIGNED", counterId ?? undefined);
    });
  },
  async remove(id) {
    const user = requireRole("admin");
    await queueTransaction((s) => {
      if (orderedQueue(s, id).length)
        throw new Error(
          "This counter has an active queue. Pause it to stop new arrivals, then finish the existing visits before removal.",
        );
      if (s.tokens.some((t) => t.counterId === id))
        throw new Error(
          "This counter has visit history. Pause it instead to keep historical tokens available.",
        );
      s.counters = s.counters.filter((c) => c.id !== id);
      audit(s, user.id, "COUNTER_REMOVED", id);
    });
  },
};
