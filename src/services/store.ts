import type {
  Counter,
  CounterStatus,
  DemoState,
  Notice,
  NoticeKind,
  QueueEvent,
  Role,
  Token,
  TokenStatus,
  User,
} from "@/types";
import {
  WS_BASE_URL,
  apiRequest,
  getAccessToken,
  registerUnauthorizedHandler,
} from "./apiClient";

export interface LiveNoticeEvent {
  id: string;
  kind: string;
  title: string;
  body: string;
  tokenId?: string;
}

const listeners = new Set<() => void>();
const noticeListeners = new Set<(event: LiveNoticeEvent) => void>();
const emit = () => listeners.forEach((fn) => fn());
const emitNotice = (event: LiveNoticeEvent) =>
  noticeListeners.forEach((fn) => fn(event));

const emptyState = (): DemoState => ({
  version: 1,
  generation: "backend",
  revision: 0,
  createdAt: Date.now(),
  users: [],
  counters: [],
  tokens: [],
  events: [],
  notifications: [],
  sequences: {},
  nextCounter: 1,
});

let snapshot: DemoState = emptyState();
let currentUser: User | null = null;
let socket: WebSocket | null = null;
let reconnectTimer: number | null = null;
let hydratePromise: Promise<void> | null = null;

interface BackendUser {
  id: string;
  name: string;
  email: string;
  role: Role | string;
}

interface BackendCounter {
  id: string;
  number: number;
  name: string;
  status: CounterStatus;
  staff_id: string | null;
  next_sequence: number;
  created_at: string;
}

interface BackendToken {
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
  called_at: string | null;
  billing_at: string | null;
  completed_at: string | null;
  entry_wait_min: number;
  last_reported_wait_min: number;
  predicted_service_min?: number;
  estimated_wait_min?: number | null;
  position?: number | null;
  people_ahead?: number;
  service_type?: string;
  priority_category?: string;
  priority_score?: number;
  is_virtual?: boolean;
}

interface BackendNotification {
  id: string;
  user_id: string;
  kind: NoticeKind;
  title: string;
  body: string;
  created_at: string;
  is_read: boolean;
  token_id: string | null;
}

interface WorkspacePayload {
  user: BackendUser;
  users: BackendUser[];
  counters: BackendCounter[];
  tokens: BackendToken[];
  notifications: BackendNotification[];
  events: QueueEvent[];
}

const ts = (iso: string | null | undefined) =>
  iso ? new Date(iso).getTime() : undefined;

function mapWorkspace(data: WorkspacePayload): DemoState {
  const users: User[] = data.users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role as User["role"],
  }));

  const counters: Counter[] = data.counters.map((c) => ({
    id: c.id,
    number: c.number,
    name: c.name,
    status: c.status === "PAUSED" ? "PAUSED" : "ACTIVE",
    staffId: c.staff_id,
    createdAt: ts(c.created_at) ?? Date.now(),
  }));

  const tokens: Token[] = data.tokens.map((t) => ({
    id: t.id,
    number: t.number,
    sequence: t.sequence,
    counterId: t.counter_id,
    customerId: t.customer_id,
    customerName: t.customer_name,
    productCount: t.product_count,
    status: t.status,
    arrivalAt: ts(t.arrival_at) ?? Date.now(),
    createdAt: ts(t.created_at) ?? Date.now(),
    updatedAt: ts(t.updated_at) ?? Date.now(),
    calledAt: ts(t.called_at),
    billingAt: ts(t.billing_at),
    completedAt: ts(t.completed_at),
    entryWait: t.entry_wait_min,
    lastReportedWait: t.last_reported_wait_min,
    serviceType: t.service_type,
    priorityCategory: t.priority_category,
    priorityScore: t.priority_score,
    isVirtual: t.is_virtual,
    predictedServiceMin: t.predicted_service_min,
    position: t.position ?? null,
    peopleAhead: t.people_ahead,
    estimatedWaitMin: t.estimated_wait_min,
  }));

  const notifications: Notice[] = data.notifications.map((n) => ({
    id: n.id,
    userId: n.user_id,
    kind: n.kind,
    title: n.title,
    body: n.body,
    at: ts(n.created_at) ?? Date.now(),
    read: n.is_read,
    tokenId: n.token_id ?? undefined,
  }));

  const sequences: Record<string, number> = {};
  for (const c of data.counters) sequences[c.id] = c.next_sequence;

  return {
    version: 1,
    generation: "backend",
    revision: snapshot.revision + 1,
    createdAt: snapshot.createdAt,
    users,
    counters,
    tokens,
    events: data.events,
    notifications,
    sequences,
    nextCounter:
      counters.reduce((m, c) => Math.max(m, c.number), 0) + 1,
  };
}

const PUSH_PREF_KEY = "intelliq.push_enabled";

export function isPushEnabled(): boolean {
  return localStorage.getItem(PUSH_PREF_KEY) !== "false";
}

export function setPushEnabled(enabled: boolean): void {
  localStorage.setItem(PUSH_PREF_KEY, enabled ? "true" : "false");
}

export async function requestPushPermission(): Promise<
  NotificationPermission | "unsupported"
> {
  if (typeof Notification === "undefined") return "unsupported";
  if (Notification.permission === "granted") {
    setPushEnabled(true);
    return "granted";
  }
  const result = await Notification.requestPermission();
  if (result === "granted") {
    setPushEnabled(true);
    try {
      const n = new Notification("IntelliQ Push Alerts Enabled", {
        body: "You will receive live queue and appointment updates here.",
        tag: "intelliq-push-enabled",
      });
      n.onclick = () => window.focus();
    } catch {
      // Ignore browser notification restrictions
    }
  }
  return result;
}

function maybeShowBrowserNotice(title: string, body: string, tokenId?: string) {
  if (
    typeof Notification !== "undefined" &&
    Notification.permission === "granted" &&
    isPushEnabled()
  ) {
    try {
      const n = new Notification(title, {
        body,
        tag: tokenId || `${title}-${Date.now()}`,
      });
      n.onclick = () => {
        window.focus();
        n.close();
      };
    } catch {
      // Ignore browser notification restrictions
    }
  }
}

export const store = {
  get(): DemoState {
    return snapshot;
  },
  currentUser(): User | null {
    return currentUser;
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
  subscribeNotices(fn: (event: LiveNoticeEvent) => void) {
    noticeListeners.add(fn);
    return () => {
      noticeListeners.delete(fn);
    };
  },
  async hydrate(): Promise<void> {
    if (!getAccessToken()) {
      currentUser = null;
      snapshot = emptyState();
      emit();
      return;
    }
    if (hydratePromise) return hydratePromise;
    hydratePromise = (async () => {
      try {
        const data = await apiRequest<WorkspacePayload>("/api/queue/workspace");
        currentUser = {
          id: data.user.id,
          name: data.user.name,
          email: data.user.email,
          role: data.user.role as User["role"],
        };
        snapshot = mapWorkspace(data);
        emit();
      } finally {
        hydratePromise = null;
      }
    })();
    return hydratePromise;
  },
  connectRealtime(): void {
    const token = getAccessToken();
    if (!token) return;
    if (
      socket &&
      (socket.readyState === WebSocket.OPEN ||
        socket.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    try {
      const ws = new WebSocket(
        `${WS_BASE_URL}/ws/queue?token=${encodeURIComponent(token)}`,
      );
      socket = ws;

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as {
            type?: string;
            kind?: string;
            title?: string;
            body?: string;
            token_id?: string | null;
          };
          if (msg.type === "notification" && msg.title && msg.body) {
            emitNotice({
              id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              kind: msg.kind ?? "created",
              title: msg.title,
              body: msg.body,
              tokenId: msg.token_id ?? undefined,
            });
            maybeShowBrowserNotice(msg.title, msg.body, msg.token_id ?? undefined);
          }
          if (msg.type === "queue_updated" || msg.type === "notification") {
            void store.hydrate();
          }
        } catch {
          // Ignore malformed WS frame
        }
      };

      ws.onclose = () => {
        if (socket === ws) socket = null;
        if (getAccessToken() && reconnectTimer === null) {
          reconnectTimer = window.setTimeout(() => {
            reconnectTimer = null;
            store.connectRealtime();
          }, 5000);
        }
      };
    } catch {
      // Polling fallback in AppContext handles updates if WebSocket fails
    }
  },
  disconnectRealtime(): void {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (socket) {
      socket.close();
      socket = null;
    }
  },
  clear(): void {
    store.disconnectRealtime();
    currentUser = null;
    snapshot = emptyState();
    emit();
  },
};

registerUnauthorizedHandler(() => {
  store.clear();
});

export async function resetDemo(): Promise<void> {
  await store.hydrate();
}
