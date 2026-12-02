import type { Role, User } from "@/types";
import {
  apiRequest,
  clearAccessToken,
  getAccessToken,
  setAccessToken,
} from "./apiClient";
import { store } from "./store";

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

interface AuthTokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  user: {
    id: string;
    name: string;
    email: string;
    role: Role;
  };
}

export interface AuthService {
  userId(): string | null;
  current(): User | null;
  login(email: string, password: string, remember: boolean): Promise<User>;
  register(
    name: string,
    email: string,
    password: string,
    remember?: boolean,
  ): Promise<User>;
  quickLogin(role: Role, remember?: boolean): Promise<User>;
  logout(): void;
}

export const authService: AuthService = {
  userId() {
    if (!getAccessToken()) return null;
    return store.currentUser()?.id ?? null;
  },
  current() {
    if (!getAccessToken()) return null;
    return store.currentUser();
  },
  async login(email, password, remember) {
    const res = await apiRequest<AuthTokenResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email: email.trim().toLowerCase(),
        password,
      }),
    });
    setAccessToken(res.access_token, remember);
    await store.hydrate();
    store.connectRealtime();
    emit();
    return res.user;
  },
  async register(name, email, password, remember = false) {
    const res = await apiRequest<AuthTokenResponse>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        name: name.trim(),
        email: email.trim().toLowerCase(),
        password,
      }),
    });
    setAccessToken(res.access_token, remember);
    await store.hydrate();
    store.connectRealtime();
    emit();
    return res.user;
  },
  async quickLogin(role, remember = false) {
    const emailMap: Record<Role, string> = {
      customer: "customer@intelliq.demo",
      staff: "staff@intelliq.demo",
      admin: "admin@intelliq.demo",
    };
    return this.login(emailMap[role], "Demo123!", remember);
  },
  logout() {
    if (getAccessToken()) {
      void apiRequest("/api/auth/logout", { method: "POST" }).catch(() => {});
    }
    clearAccessToken();
    store.clear();
    emit();
  },
};

export const subscribeAuth = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export async function restoreSession(): Promise<User | null> {
  if (!getAccessToken()) return null;
  try {
    await store.hydrate();
    store.connectRealtime();
    emit();
    return store.currentUser();
  } catch {
    clearAccessToken();
    store.clear();
    emit();
    return null;
  }
}

export function requireRole(...roles: Role[]): User {
  const user = authService.current();
  if (!user || !roles.includes(user.role)) {
    throw new Error("Your account does not have permission for this action.");
  }
  return user;
}
