import { Eye, ListOrdered, Megaphone, Play, Check, UserX } from "lucide-react";
import { Link } from "react-router-dom";
import { useAction, useApp } from "@/context/AppContext";
import { EmptyState, Status } from "@/components/ui";
import { orderedQueue, tokenMetrics } from "@/services/predictionService";
import { queueService } from "@/services/queueService";
import { time, titleCase, waitLabel } from "@/utils/format";
import type { Counter, Token, TokenStatus } from "@/types";

export function useQueueActions() {
  const { confirm } = useApp(),
    { pending, run } = useAction();
  const transition = async (t: Token, status: TokenStatus) => {
    if (
      ["MISSED", "SERVED"].includes(status) &&
      !(await confirm({
        title:
          status === "MISSED"
            ? "Mark this turn as missed?"
            : "Complete this checkout?",
        body:
          status === "MISSED"
            ? `Remove ${t.customerName} (${t.number}) from the active queue and notify them that their turn was missed.`
            : `Mark ${t.number} as served. The next customer's position and wait estimate will update.`,
        label: status === "MISSED" ? "Mark as missed" : "Mark as served",
        danger: status === "MISSED",
      }))
    )
      return;
    await run(
      () => queueService.transition(t.id, status),
      `${t.number}: ${titleCase(status)}.`,
    );
  };
  return { pending, transition };
}
export function QueueTable({
  counter,
  controls = false,
}: {
  counter: Counter;
  controls?: boolean;
}) {
  const { state, user, now } = useApp(),
    { pending, transition } = useQueueActions(),
    rows = orderedQueue(state, counter.id);
  if (!rows.length)
    return (
      <EmptyState icon={ListOrdered} title="The queue is clear">
        New customers will appear here when they generate a token.
      </EmptyState>
    );
  return (
    <div className="table-scroll">
      <table className="data-table queue-table">
        <thead>
          <tr>
            <th>Position</th>
            <th>Token</th>
            <th>Customer</th>
            <th>Products</th>
            <th>Arrival</th>
            <th>Est. wait</th>
            <th>Status</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t, i) => {
            const m = tokenMetrics(state, t, now);
            return (
              <tr key={t.id} className={i === 0 ? "next-row" : ""}>
                <td>
                  <span className="position-number">{m.position}</span>
                </td>
                <td>
                  <Link
                    className="token-link"
                    to={`/${user!.role}/token/${t.id}`}
                  >
                    {t.number}
                  </Link>
                </td>
                <td className="medium-text">{t.customerName}</td>
                <td>{t.productCount}</td>
                <td>{time(t.arrivalAt)}</td>
                <td>
                  {t.status === "BILLING" ? "In service" : waitLabel(m.wait)}
                </td>
                <td>
                  <Status value={t.status} />
                </td>
                <td>
                  <div className="row-actions">
                    {controls && i === 0 && (
                      <>
                        {t.status === "WAITING" && (
                          <button
                            aria-label={`Call ${t.number}`}
                            title="Call customer"
                            className="icon-button"
                            disabled={pending || counter.status === "PAUSED"}
                            onClick={() => transition(t, "CALLED")}
                          >
                            <Megaphone size={16} />
                          </button>
                        )}
                        {t.status === "CALLED" && (
                          <>
                            <button
                              aria-label={`Start billing ${t.number}`}
                              title="Start billing"
                              className="icon-button"
                              disabled={pending || counter.status === "PAUSED"}
                              onClick={() => transition(t, "BILLING")}
                            >
                              <Play size={16} />
                            </button>
                            <button
                              aria-label={`Mark missed ${t.number}`}
                              title="Mark as missed"
                              className="icon-button"
                              disabled={pending}
                              onClick={() => transition(t, "MISSED")}
                            >
                              <UserX size={16} />
                            </button>
                          </>
                        )}
                        {t.status === "BILLING" && (
                          <button
                            aria-label={`Complete ${t.number}`}
                            title="Mark as served"
                            className="icon-button"
                            disabled={pending}
                            onClick={() => transition(t, "SERVED")}
                          >
                            <Check size={16} />
                          </button>
                        )}
                      </>
                    )}
                    <Link
                      className="icon-button"
                      aria-label={`View ${t.number}`}
                      title="View token details"
                      to={`/${user!.role}/token/${t.id}`}
                    >
                      <Eye size={16} />
                    </Link>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
