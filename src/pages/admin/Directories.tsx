import { useState } from "react";
import { ArrowLeftRight, Search, Users, UsersRound } from "lucide-react";
import { Link } from "react-router-dom";
import { useAction, useApp } from "@/context/AppContext";
import {
  EmptyState,
  Field,
  Modal,
  PageTitle,
  PanelHeading,
  Status,
} from "@/components/ui";
import { activeFor } from "@/services/queueService";
import { tokenMetrics } from "@/services/predictionService";
import { counterService } from "@/services/counterService";
import { counterLabel, initials, titleCase } from "@/utils/format";
import type { User } from "@/types";

export function CustomersPage() {
  const { state, now } = useApp(),
    [search, setSearch] = useState(""),
    [filter, setFilter] = useState("ALL");
  const rows = state.users
    .filter((u) => u.role === "customer")
    .map((u) => ({ u, t: activeFor(state, u.id) }))
    .filter(
      ({ u, t }) =>
        `${u.name} ${u.email} ${t?.customerName ?? ""} ${t?.number ?? ""}`
          .toLowerCase()
          .includes(search.toLowerCase()) &&
        (filter === "ALL" || (t?.status ?? "NONE") === filter),
    );
  return (
    <>
      <PageTitle
        eyebrow="Admin workspace"
        title="Customer directory"
        description="Find demo customers and inspect their current checkout status."
      />
      <section className="panel">
        <PanelHeading icon={Users} title="Customers" count={rows.length} />
        <div className="filter-bar">
          <label className="search-box">
            <Search size={16} />
            <input
              aria-label="Search customers"
              placeholder="Search name, email, or token..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <select
            aria-label="Customer status"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="ALL">All customers</option>
            {["WAITING", "CALLED", "BILLING"].map((v) => (
              <option key={v} value={v}>
                {titleCase(v)}
              </option>
            ))}
            <option value="NONE">No active token</option>
          </select>
        </div>
        {rows.length ? (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Active token</th>
                  <th>Counter</th>
                  <th>Position</th>
                  <th>Products</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ u, t }) => (
                  <tr key={u.id}>
                    <td>
                      <div className="person-cell">
                        <span className="mini-avatar">
                          {initials(t?.customerName ?? u.name)}
                        </span>
                        <span>
                          <strong>{t?.customerName ?? u.name}</strong>
                          <small>{u.email}</small>
                        </span>
                      </div>
                    </td>
                    <td>
                      {t ? (
                        <Link
                          className="token-link"
                          to={`/admin/token/${t.id}`}
                        >
                          {t.number}
                        </Link>
                      ) : (
                        "None"
                      )}
                    </td>
                    <td>
                      {t
                        ? counterLabel(
                            state.counters.find((c) => c.id === t.counterId)!
                              .number,
                          )
                        : "Not in queue"}
                    </td>
                    <td>
                      {t ? `#${tokenMetrics(state, t, now).position}` : "N/A"}
                    </td>
                    <td>{t?.productCount ?? "N/A"}</td>
                    <td>
                      {t ? (
                        <Status value={t.status} />
                      ) : (
                        <span className="muted">No active token</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState icon={Search} title="No matching customers">
            Try a different name, token, or status filter.
          </EmptyState>
        )}
      </section>
    </>
  );
}
function AssignmentDialog({
  staff,
  onClose,
}: {
  staff: User;
  onClose: () => void;
}) {
  const { state } = useApp(),
    { run, pending } = useAction(),
    current = state.counters.find((c) => c.staffId === staff.id);
  const [target, setTarget] = useState(current?.id ?? ""),
    dest = state.counters.find((c) => c.id === target),
    displaced = state.users.find(
      (u) => u.id === dest?.staffId && u.id !== staff.id,
    );
  return (
    <Modal title="Assign checkout counter" onClose={onClose}>
      <div className="dialog-body form-stack">
        <p>
          Select an assignment for <strong>{staff.name}</strong>. Each staff
          member operates one counter at a time.
        </p>
        <Field label="Assigned counter">
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Unassigned</option>
            {state.counters.map((c) => (
              <option key={c.id} value={c.id}>
                {counterLabel(c.number)}: {c.name}
              </option>
            ))}
          </select>
        </Field>
        {displaced && (
          <div className="warning-note">
            This replaces {displaced.name} at {dest!.name}. They will become
            unassigned. Existing queues are not moved.
          </div>
        )}
        {current && current.id !== target && (
          <p className="small">
            {current.name} will need another staff assignment.
          </p>
        )}
      </div>
      <div className="dialog-actions">
        <button className="btn secondary" onClick={onClose}>
          Cancel
        </button>
        <button
          disabled={pending}
          className="btn primary"
          onClick={async () => {
            if (
              await run(
                () => counterService.assign(staff.id, target || null),
                "Staff assignment updated.",
              )
            )
              onClose();
          }}
        >
          Save assignment
        </button>
      </div>
    </Modal>
  );
}
export function StaffManagement() {
  const { state } = useApp(),
    [selected, setSelected] = useState<User | null>(null),
    staff = state.users.filter((u) => u.role === "staff");
  return (
    <>
      <PageTitle
        eyebrow="Admin workspace"
        title="Staff management"
        description="Coordinate your demo team and their assigned checkout counters."
      />
      <section className="panel">
        <PanelHeading
          icon={UsersRound}
          title="Counter staff"
          count={staff.length}
        />
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Staff member</th>
                <th>Assigned counter</th>
                <th>Counter status</th>
                <th>Assignment</th>
              </tr>
            </thead>
            <tbody>
              {staff.map((u) => {
                const c = state.counters.find((c) => c.staffId === u.id);
                return (
                  <tr key={u.id}>
                    <td>
                      <div className="person-cell">
                        <span className="mini-avatar">{initials(u.name)}</span>
                        <span>
                          <strong>{u.name}</strong>
                          <small>{u.email}</small>
                        </span>
                      </div>
                    </td>
                    <td>
                      {c ? (
                        <>
                          <strong>{c.name}</strong>
                          <small>{counterLabel(c.number)}</small>
                        </>
                      ) : (
                        "Unassigned"
                      )}
                    </td>
                    <td>{c ? <Status value={c.status} /> : "No counter"}</td>
                    <td>
                      <button
                        className="btn secondary small-btn"
                        aria-label={`Assign counter for ${u.name}`}
                        onClick={() => setSelected(u)}
                      >
                        <ArrowLeftRight size={14} />
                        Assign counter
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      {selected && (
        <AssignmentDialog staff={selected} onClose={() => setSelected(null)} />
      )}
    </>
  );
}
