import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { BellRing, CheckCircle2, CircleAlert, X } from "lucide-react";
import { authService, restoreSession, subscribeAuth } from "@/services/authService";
import { getAccessToken } from "@/services/apiClient";
import { store, type LiveNoticeEvent } from "@/services/store";
import { queueService } from "@/services/queueService";
import type { DemoState, User } from "@/types";
import { Modal } from "@/components/ui";
import { errorText, uid } from "@/utils/format";

type ConfirmOptions = {
  title: string;
  body: string;
  label?: string;
  danger?: boolean;
};
type Toast = { id: string; text: string; kind: "success" | "error" };
interface AppValue {
  state: DemoState;
  user: User | null;
  restoring: boolean;
  now: number;
  notify: (text: string, kind?: Toast["kind"]) => void;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}
const Context = createContext<AppValue | null>(null);
export function AppProvider({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(store.subscribe, store.get),
    userId = useSyncExternalStore(subscribeAuth, authService.userId);
  const [now, setNow] = useState(Date.now),
    [restoring, setRestoring] = useState(() => Boolean(getAccessToken())),
    [toasts, setToasts] = useState<Toast[]>([]),
    [livePopups, setLivePopups] = useState<LiveNoticeEvent[]>([]);
  const [question, setQuestion] = useState<ConfirmOptions | null>(null),
    resolver = useRef<((n: boolean) => void) | null>(null);
  const notify = useCallback(
    (text: string, kind: Toast["kind"] = "success") => {
      const id = uid();
      setToasts((t) => [...t.slice(-2), { id, text, kind }]);
      window.setTimeout(
        () => setToasts((t) => t.filter((x) => x.id !== id)),
        5500,
      );
    },
    [],
  );
  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        resolver.current?.(false);
        resolver.current = resolve;
        setQuestion(options);
      }),
    [],
  );
  const answer = (value: boolean) => {
    resolver.current?.(value);
    resolver.current = null;
    setQuestion(null);
  };
  useEffect(() => {
    const unsubNotices = store.subscribeNotices((evt) => {
      setLivePopups((prev) => [...prev.slice(-2), evt]);
      window.setTimeout(() => {
        setLivePopups((prev) => prev.filter((p) => p.id !== evt.id));
      }, 6500);
    });
    void restoreSession().finally(() => setRestoring(false));
    const tick = () => {
      setNow(Date.now());
      if (authService.userId()) {
        void queueService
          .refreshEstimates()
          .catch((e) => notify(errorText(e), "error"));
      }
    };
    const id = setInterval(tick, 15000);
    window.addEventListener("focus", tick);
    return () => {
      unsubNotices();
      clearInterval(id);
      window.removeEventListener("focus", tick);
    };
  }, [notify]);
  const currentUser = authService.current();
  return (
    <Context.Provider
      value={{
        state,
        user:
          currentUser ?? state.users.find((u) => u.id === userId) ?? null,
        restoring,
        now: Math.max(now, Date.now()),
        notify,
        confirm,
      }}
    >
      {children}
      <div className="live-popup-stack" aria-live="polite">
        {livePopups.map((p) => (
          <div
            key={p.id}
            className={`live-popup live-popup-${p.kind}`}
            role="status"
          >
            <div className="live-popup-icon">
              <BellRing size={18} />
            </div>
            <div className="live-popup-body">
              <div className="live-popup-head">
                <strong>{p.title}</strong>
                <span>Just now</span>
              </div>
              <p>{p.body}</p>
            </div>
            <button
              className="icon-button"
              aria-label="Dismiss notification"
              onClick={() =>
                setLivePopups((ps) => ps.filter((x) => x.id !== p.id))
              }
            >
              <X size={15} />
            </button>
          </div>
        ))}
      </div>
      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>
            {t.kind === "success" ? (
              <CheckCircle2 size={19} />
            ) : (
              <CircleAlert size={19} />
            )}
            <span>{t.text}</span>
            <button
              className="icon-button"
              aria-label="Dismiss message"
              onClick={() => setToasts((ts) => ts.filter((x) => x.id !== t.id))}
            >
              <X size={15} />
            </button>
          </div>
        ))}
      </div>
      {question && (
        <Modal title={question.title} onClose={() => answer(false)}>
          <div className="dialog-body">
            <p>{question.body}</p>
          </div>
          <div className="dialog-actions">
            <button className="btn secondary" onClick={() => answer(false)}>
              Go back
            </button>
            <button
              className={`btn ${question.danger ? "danger" : "primary"}`}
              onClick={() => answer(true)}
            >
              {question.label ?? "Confirm"}
            </button>
          </div>
        </Modal>
      )}
    </Context.Provider>
  );
}
export function useApp() {
  const ctx = useContext(Context);
  if (!ctx) throw new Error("Workspace provider unavailable.");
  return ctx;
}
export function useAction() {
  const { notify } = useApp();
  const [pending, setPending] = useState(false),
    lock = useRef(false);
  const run = async (fn: () => Promise<unknown>, success?: string) => {
    if (lock.current) return false;
    lock.current = true;
    setPending(true);
    try {
      await fn();
      if (success) notify(success);
      return true;
    } catch (e) {
      notify(errorText(e), "error");
      return false;
    } finally {
      lock.current = false;
      setPending(false);
    }
  };
  return { pending, run };
}
