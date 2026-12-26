import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRightLeft,
  CheckCircle2,
  Clock3,
  RefreshCw,
  Sparkles,
  Store,
  UserCheck,
  UsersRound,
} from "lucide-react";
import { useApp } from "@/context/AppContext";
import {
  EmptyState,
  InlineError,
  PanelHeading,
  Spinner,
} from "@/components/ui";
import {
  queueService,
  type CounterRecommendation,
} from "@/services/queueService";
import type { Token } from "@/types";
import {
  counterLabel,
  errorText,
  ordinal,
  titleCase,
  waitLabel,
} from "@/utils/format";

interface TransferSuccess {
  oldNumber: string;
  newNumber: string;
  counterName: string;
  counterNumber: number;
  position: number | null;
  waitMin: number | null;
}

export function CounterRecommendations({
  token,
  currentWait,
}: {
  token: Token;
  currentWait: number | null;
}) {
  const { state, notify, confirm } = useApp();
  const [recs, setRecs] = useState<CounterRecommendation[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [transferError, setTransferError] = useState("");
  const [busyCounterId, setBusyCounterId] = useState<string | null>(null);
  const [transferred, setTransferred] = useState<TransferSuccess | null>(null);
  const transferLock = useRef(false);

  const loadRecommendations = useCallback(
    async (initial = false) => {
      if (initial) setLoading(true);
      else setRefreshing(true);
      setError("");
      try {
        const list = await queueService.recommendations(
          token.productCount,
          token.serviceType,
          token.counterId,
        );
        setRecs(list);
      } catch (e) {
        setError(errorText(e));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [token.productCount, token.serviceType, token.counterId],
  );

  useEffect(() => {
    if (token.status === "WAITING") {
      void loadRecommendations(recs.length === 0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    token.counterId,
    token.productCount,
    token.serviceType,
    token.status,
    state.revision,
  ]);

  const handleTransfer = async (rec: CounterRecommendation) => {
    if (transferLock.current || token.status !== "WAITING") return;

    const savings =
      currentWait !== null ? currentWait - rec.estimated_wait_min : null;
    const savingsText =
      savings !== null && savings > 0
        ? ` Estimated time saved: ~${savings} min.`
        : "";
    const ok = await confirm({
      title: `Transfer to ${counterLabel(rec.counter_number)}?`,
      body: `Move token ${token.number} to ${rec.counter_name} (${rec.queue_length} in queue, est. wait ${waitLabel(rec.estimated_wait_min)}). You will receive a new token number for that counter.${savingsText}`,
      label: "Confirm transfer",
    });
    if (!ok) return;

    transferLock.current = true;
    setBusyCounterId(rec.counter_id);
    setTransferError("");
    const oldNumber = token.number;

    try {
      const updated = await queueService.transfer(token.id, rec.counter_id);
      setTransferred({
        oldNumber,
        newNumber: updated.number,
        counterName: rec.counter_name,
        counterNumber: rec.counter_number,
        position: updated.position ?? null,
        waitMin: updated.estimatedWaitMin ?? updated.lastReportedWait,
      });
      notify(
        `Transferred ${oldNumber} to ${counterLabel(rec.counter_number)} as ${updated.number}.`,
      );
    } catch (e) {
      const msg = errorText(e);
      setTransferError(msg);
      notify(msg, "error");
      await loadRecommendations(false);
    } finally {
      transferLock.current = false;
      setBusyCounterId(null);
    }
  };

  if (token.status !== "WAITING" && !transferred) {
    return null;
  }

  return (
    <section className="panel section-gap rec-panel">
      <PanelHeading
        icon={ArrowRightLeft}
        title="Alternative counter recommendations"
        count={recs.length}
        action={
          token.status === "WAITING" ? (
            <button
              type="button"
              className="btn secondary rec-refresh-btn"
              disabled={loading || refreshing || busyCounterId !== null}
              onClick={() => void loadRecommendations(false)}
            >
              {refreshing ? <Spinner /> : <RefreshCw size={14} />}
              Refresh
            </button>
          ) : undefined
        }
      />

      <div className="panel-body">
        {transferred && (
          <div className="transfer-confirm-banner" role="status">
            <div className="transfer-confirm-icon">
              <CheckCircle2 size={20} />
            </div>
            <div className="transfer-confirm-copy">
              <strong>Token transferred successfully</strong>
              <p>
                <code>{transferred.oldNumber}</code> →{" "}
                <code>{transferred.newNumber}</code> at{" "}
                <strong>
                  {counterLabel(transferred.counterNumber)} •{" "}
                  {transferred.counterName}
                </strong>
                {transferred.position ? (
                  <> • Position {ordinal(transferred.position)}</>
                ) : null}
                {" • "}Est. wait {waitLabel(transferred.waitMin)}
              </p>
            </div>
            <button
              type="button"
              className="btn secondary"
              onClick={() => setTransferred(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        {transferError && (
          <div className="rec-error-wrap">
            <InlineError>{transferError}</InlineError>
          </div>
        )}

        {token.status === "WAITING" && (
          <>
            {loading ? (
              <div className="rec-loading">
                <Spinner /> Checking live wait times at other counters...
              </div>
            ) : error ? (
              <div className="rec-error-wrap">
                <InlineError>{error}</InlineError>
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => void loadRecommendations(true)}
                >
                  Try again
                </button>
              </div>
            ) : recs.length === 0 ? (
              <EmptyState icon={Store} title="No alternative counters available">
                All other eligible counters are currently unavailable or paused.
                Your place in this queue remains saved.
              </EmptyState>
            ) : (
              <div className="rec-grid">
                {recs.map((rec) => {
                  const savings =
                    currentWait !== null
                      ? currentWait - rec.estimated_wait_min
                      : null;
                  const isBusy = busyCounterId === rec.counter_id;
                  return (
                    <article
                      key={rec.counter_id}
                      className={`rec-card ${rec.is_recommended ? "recommended" : ""}`}
                    >
                      <div className="rec-card-top">
                        <div>
                          <span className="micro-label">
                            {counterLabel(rec.counter_number)}
                          </span>
                          <h3>{rec.counter_name}</h3>
                        </div>
                        {rec.is_recommended && (
                          <span className="rec-badge">
                            <Sparkles size={11} /> Recommended
                          </span>
                        )}
                      </div>

                      <div className="rec-card-stats">
                        <span>
                          <UsersRound size={14} />
                          <strong>{rec.queue_length}</strong> in queue
                        </span>
                        <span>
                          <Clock3 size={14} />
                          <strong>{waitLabel(rec.estimated_wait_min)}</strong>
                        </span>
                        <span className="rec-service-tag">
                          {titleCase(rec.service_type)}
                        </span>
                        <span
                          className={`rec-staff-tag ${rec.has_staff ? "staffed" : "unassigned"}`}
                        >
                          <UserCheck size={12} />
                          {rec.has_staff ? "Staffed" : "Unassigned"}
                        </span>
                      </div>

                      <div className="rec-card-foot">
                        {savings !== null && savings > 0 ? (
                          <span className="rec-savings">
                            Save ~{savings} min vs current wait
                          </span>
                        ) : currentWait !== null &&
                          rec.estimated_wait_min === currentWait ? (
                          <span className="rec-neutral">
                            Similar estimated wait
                          </span>
                        ) : (
                          <span className="rec-neutral">
                            Available alternative
                          </span>
                        )}

                        <button
                          type="button"
                          className={`btn ${rec.is_recommended ? "primary" : "secondary"}`}
                          disabled={busyCounterId !== null}
                          onClick={() => void handleTransfer(rec)}
                        >
                          {isBusy ? (
                            <Spinner />
                          ) : (
                            <ArrowRightLeft size={14} />
                          )}
                          Transfer here
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

