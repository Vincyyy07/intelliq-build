import type { DemoState, Notice } from "@/types";
import { requireRole } from "./authService";
import { transaction } from "./store";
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
    const user = requireRole("customer", "staff", "admin");
    await transaction((s) => {
      s.notifications.forEach((n) => {
        if (n.userId === user.id && (!id || n.id === id)) n.read = true;
      });
    });
  },
};
