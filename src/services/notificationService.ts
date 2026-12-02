import type { DemoState, Notice } from "@/types";
import { apiRequest } from "./apiClient";
import { requireRole } from "./authService";
import { store } from "./store";

export interface NotificationService {
  list(s: DemoState, userId: string): Notice[];
  read(id?: string): Promise<void>;
}

export const notificationService: NotificationService = {
  list: (s, userId) =>
    s.notifications
      .filter((n) => n.userId === userId)
      .sort((a, b) => b.at - a.at),
  async read(id) {
    requireRole("customer", "staff", "admin");
    if (id) {
      await apiRequest(`/api/notifications/${id}/read`, { method: "PATCH" });
    } else {
      await apiRequest("/api/notifications/read-all", { method: "PATCH" });
    }
    await store.hydrate();
  },
};
