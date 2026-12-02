import type { Role, User } from "@/types";
import { store } from "./store";

export const DEMO_PASSWORD = "Demo123!";
const SESSION = "intelliq.session",
  REMEMBER = "intelliq.remember";
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());
export interface AuthService {
  userId(): string | null;
  current(): User | null;
  login(email: string, password: string, remember: boolean): Promise<User>;
  demo(role: Role, remember?: boolean): User;
  logout(): void;
}
function establish(id: string, remember: boolean) {
  sessionStorage.setItem(SESSION, id);
  if (remember) localStorage.setItem(REMEMBER, id);
  else localStorage.removeItem(REMEMBER);
  emit();
  return store.get().users.find((u) => u.id === id)!;
}
export const authService: AuthService = {
  userId() {
    let id = sessionStorage.getItem(SESSION);
    if (!id) {
      id = localStorage.getItem(REMEMBER);
      if (id) sessionStorage.setItem(SESSION, id);
    }
    return id && id !== "signed-out" ? id : null;
  },
  current() {
    return store.get().users.find((u) => u.id === this.userId()) ?? null;
  },
  async login(email, password, remember) {
    await new Promise((r) => setTimeout(r, 260));
    const user = store
      .get()
      .users.find(
        (u) =>
          ["admin", "customer", "staff"].includes(u.id) &&
          u.email === email.trim().toLowerCase(),
      );
    if (!user || password !== DEMO_PASSWORD)
      throw new Error(
        "That email and password do not match a demo account. Use the development credentials below.",
      );
    return establish(user.id, remember);
  },
  demo(role, remember = false) {
    return establish(role, remember);
  },
  logout() {
    sessionStorage.setItem(SESSION, "signed-out");
    localStorage.removeItem(REMEMBER);
    sessionStorage.removeItem("intelliq.scan");
    emit();
  },
};
export const subscribeAuth = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export function openDemoPreview() {
  if (!sessionStorage.getItem(SESSION) && !authService.current())
    authService.demo("customer");
}
export function requireRole(...roles: Role[]): User {
  const user = authService.current();
  if (!user || !roles.includes(user.role))
    throw new Error("Your demo account does not have access to this action.");
  return user;
}
