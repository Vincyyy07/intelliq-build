import { type DemoState, type Notice, type NoticeKind } from "@/types";
import { seedDemo } from "./seed";
import { uid } from "@/utils/format";

export const STATE_KEY = "intelliq.workspace.v1";
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());
function readPersisted(): DemoState | null {
  const raw = localStorage.getItem(STATE_KEY);
  if (!raw) return null;
  const parsed = JSON.parse(raw) as DemoState;
  if (
    parsed.version !== 1 ||
    !Array.isArray(parsed.tokens) ||
    !Array.isArray(parsed.counters) ||
    !Array.isArray(parsed.users) ||
    !Array.isArray(parsed.notifications)
  )
    throw new Error(
      "This workspace is not compatible. Reset demo data to recover.",
    );
  return parsed;
}
let snapshot: DemoState;
export const store = {
  get(): DemoState {
    if (!snapshot) {
      const saved = readPersisted();
      snapshot = saved ?? seedDemo();
      if (!saved) localStorage.setItem(STATE_KEY, JSON.stringify(snapshot));
    }
    return snapshot;
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
};
window.addEventListener("storage", (e) => {
  if (e.key === STATE_KEY && e.newValue) {
    snapshot = readPersisted()!;
    emit();
  }
});

// IndexedDB read/write transactions serialize writers on browsers without Web Locks.
async function withWriteLock<T>(work: () => T): Promise<T> {
  if (navigator.locks)
    return navigator.locks.request("intelliq-workspace-write", work);
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open("intelliq-locks", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("mutex");
    open.onerror = () =>
      reject(
        new Error(
          "Local storage is unavailable. Enable browser storage and try again.",
        ),
      );
    open.onsuccess = () => {
      const db = open.result,
        tx = db.transaction("mutex", "readwrite");
      let result: T;
      tx.objectStore("mutex").get("writer").onsuccess = () => {
        try {
          result = work();
        } catch (e) {
          tx.abort();
          reject(e);
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve(result);
      };
      tx.onabort = tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error("The queue update could not be saved."));
      };
    };
  });
}
export async function transaction<T>(change: (s: DemoState) => T): Promise<T> {
  return withWriteLock(() => {
    const next = readPersisted() ?? structuredClone(store.get());
    const result = change(next);
    next.revision++;
    localStorage.setItem(STATE_KEY, JSON.stringify(next));
    snapshot = next;
    emit();
    return result;
  });
}
export function addNotice(
  s: DemoState,
  userId: string,
  kind: NoticeKind,
  title: string,
  body: string,
  tokenId?: string,
) {
  const notice: Notice = {
    id: uid(),
    userId,
    kind,
    title,
    body,
    at: Date.now(),
    read: false,
    tokenId,
  };
  s.notifications.unshift(notice);
}
export async function resetDemo() {
  await withWriteLock(() => {
    const fresh = seedDemo();
    localStorage.setItem(STATE_KEY, JSON.stringify(fresh));
    snapshot = fresh;
    emit();
  });
}
