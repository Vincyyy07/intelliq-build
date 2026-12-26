import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeftRight,
  Pencil,
  Plus,
  Search,
  Users,
  UsersRound,
} from "lucide-react";
import { Link } from "react-router-dom";
import { useAction, useApp } from "@/context/AppContext";
import {
  EmptyState,
  Field,
  InlineError,
  Modal,
  PageTitle,
  PanelHeading,
  Spinner,
  Status,
} from "@/components/ui";
import { apiRequest } from "@/services/apiClient";
import { activeFor } from "@/services/queueService";
import { tokenMetrics } from "@/services/predictionService";
import { counterService } from "@/services/counterService";
import { store } from "@/services/store";
import {
  counterLabel,
  errorText,
  initials,
  priorityLabel,
  titleCase,
} from "@/utils/format";
import type { User } from "@/types";

interface DirectoryUser {
  id: string;
  name: string;
  email: string;
  role: string;
  is_active: boolean;
  default_priority_category: string | null;
  phone: string | null;
  is_available: boolean | null;
}

const PRIORITY_CATS = [
  "REGULAR",
  "SENIOR",
  "DIFFERENTLY_ABLED",
  "EMERGENCY",
] as const;

function CustomerEditDialog({
  customer,
  onClose,
  onSaved,
}: {
  customer: DirectoryUser;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { notify } = useApp();
  const [name, setName] = useState(customer.name);
  const [isActive, setIsActive] = useState(customer.is_active);
  const [priority, setPriority] = useState(
    customer.default_priority_category ?? "REGULAR",
  );
  const [phone, setPhone] = useState(customer.phone ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError("Enter a valid customer name (at least 2 characters).");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await apiRequest(`/api/users/${customer.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: name.trim(),
          is_active: isActive,
          default_priority_category: priority,
          phone: phone.trim() || null,
        }),
      });
      await store.hydrate();
      notify(`Updated ${name.trim()}.`);
      onSaved();
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Manage customer" onClose={onClose}>
      <form className="dialog-body form-stack" onSubmit={submit} noValidate>
        <p className="small muted">{customer.email}</p>
        <Field label="Full name">
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Phone (optional)">
          <input value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Field
          label="Verified priority category"
          hint="Setting Emergency authorizes this customer to request Emergency priority."
        >
          <select
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
          >
            {PRIORITY_CATS.map((code) => (
              <option key={code} value={code}>
                {priorityLabel(code)}
              </option>
            ))}
          </select>
        </Field>
        <label className="appt-toggle">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
          />
          Account active
        </label>
        <InlineError>{error}</InlineError>
        <div className="dialog-actions appt-modal-actions">
          <button
            type="button"
            className="btn secondary"
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={saving}>
            {saving && <Spinner />}
            Save changes
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function CustomersPage() {
  const { state, now } = useApp(),
    [search, setSearch] = useState(""),
    [filter, setFilter] = useState("ALL"),
    [directory, setDirectory] = useState<DirectoryUser[]>([]),
    [editing, setEditing] = useState<DirectoryUser | null>(null);

  const loadDirectory = useCallback(async () => {
    try {
      const rows = await apiRequest<DirectoryUser[]>("/api/users?role=customer");
      setDirectory(rows);
    } catch {
      // Fall back to workspace users list if call fails
    }
  }, []);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory, state.revision]);

  const dirMap = new Map(directory.map((d) => [d.id, d]));

  const rows = state.users
    .filter((u) => u.role === "customer")
    .map((u) => ({
      u,
      d: dirMap.get(u.id) ?? {
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        is_active: true,
        default_priority_category: "REGULAR",
        phone: null,
        is_available: null,
      },
      t: activeFor(state, u.id),
    }))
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
        description="Find customers, verify priority eligibility, and manage account status."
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
                  <th>Verified priority</th>
                  <th>Active token</th>
                  <th>Counter</th>
                  <th>Position</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ u, d, t }) => (
                  <tr key={u.id}>
                    <td>
                      <div className="person-cell">
                        <span className="mini-avatar">
                          {initials(t?.customerName ?? u.name)}
                        </span>
                        <span>
                          <strong>{t?.customerName ?? u.name}</strong>
                          <small>
                            {u.email}
                            {!d.is_active ? " • Inactive" : ""}
                          </small>
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className="priority-chip">
                        {priorityLabel(d.default_priority_category ?? "REGULAR")}
                      </span>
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
                    <td>
                      {t ? (
                        <Status value={t.status} />
                      ) : (
                        <span className="muted">
                          {d.is_active ? "No active token" : "Inactive"}
                        </span>
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn secondary small-btn"
                        aria-label={`Manage ${u.name}`}
                        onClick={() => setEditing(d)}
                      >
                        <Pencil size={13} />
                        Manage
                      </button>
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
      {editing && (
        <CustomerEditDialog
          customer={editing}
          onClose={() => setEditing(null)}
          onSaved={() => void loadDirectory()}
        />
      )}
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

function AddStaffDialog({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const { notify } = useApp();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [employeeCode, setEmployeeCode] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError("Enter a staff name (at least 2 characters).");
      return;
    }
    if (!email.trim().includes("@")) {
      setError("Enter a valid email address.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await apiRequest("/api/users/staff", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          password,
          employee_code: employeeCode.trim() || null,
        }),
      });
      await store.hydrate();
      notify(`Staff account created for ${name.trim()}.`);
      onSaved();
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Add staff member" onClose={onClose}>
      <form className="dialog-body form-stack" onSubmit={submit} noValidate>
        <Field label="Full name">
          <input
            placeholder="e.g. Jordan Lee"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label="Email">
          <input
            type="email"
            placeholder="jordan@intelliq.demo"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="Temporary password" hint="Minimum 8 characters.">
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Field label="Employee code (optional)">
          <input
            placeholder="STF-004"
            value={employeeCode}
            onChange={(e) => setEmployeeCode(e.target.value)}
          />
        </Field>
        <InlineError>{error}</InlineError>
        <div className="dialog-actions appt-modal-actions">
          <button
            type="button"
            className="btn secondary"
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={saving}>
            {saving && <Spinner />}
            Create staff
          </button>
        </div>
      </form>
    </Modal>
  );
}

function EditStaffDialog({
  staff,
  onClose,
  onSaved,
}: {
  staff: DirectoryUser;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { notify } = useApp();
  const [name, setName] = useState(staff.name);
  const [isActive, setIsActive] = useState(staff.is_active);
  const [isAvailable, setIsAvailable] = useState(staff.is_available ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError("Enter a valid name (at least 2 characters).");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await apiRequest(`/api/users/${staff.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: name.trim(),
          is_active: isActive,
          is_available: isAvailable,
        }),
      });
      await store.hydrate();
      notify(`Updated ${name.trim()}.`);
      onSaved();
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Update staff member" onClose={onClose}>
      <form className="dialog-body form-stack" onSubmit={submit} noValidate>
        <p className="small muted">{staff.email}</p>
        <Field label="Full name">
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <label className="appt-toggle">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
          />
          Account active
        </label>
        <label className="appt-toggle">
          <input
            type="checkbox"
            checked={isAvailable}
            onChange={(e) => setIsAvailable(e.target.checked)}
          />
          Available for counter assignment
        </label>
        <InlineError>{error}</InlineError>
        <div className="dialog-actions appt-modal-actions">
          <button
            type="button"
            className="btn secondary"
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={saving}>
            {saving && <Spinner />}
            Save changes
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function StaffManagement() {
  const { state } = useApp(),
    [selected, setSelected] = useState<User | null>(null),
    [adding, setAdding] = useState(false),
    [editing, setEditing] = useState<DirectoryUser | null>(null),
    [directory, setDirectory] = useState<DirectoryUser[]>([]);

  const loadDirectory = useCallback(async () => {
    try {
      const rows = await apiRequest<DirectoryUser[]>("/api/users?role=staff");
      setDirectory(rows);
    } catch {
      // Keep base workspace staff list visible
    }
  }, []);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory, state.revision]);

  const dirMap = new Map(directory.map((d) => [d.id, d]));
  const staff = state.users.filter((u) => u.role === "staff");

  return (
    <>
      <PageTitle
        eyebrow="Admin workspace"
        title="Staff management"
        description="Add staff members, update availability, and assign checkout counters."
        action={
          <button
            type="button"
            className="btn primary"
            onClick={() => setAdding(true)}
          >
            <Plus size={16} />
            Add staff
          </button>
        }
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
                <th>Availability</th>
                <th>Counter status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {staff.map((u) => {
                const c = state.counters.find((c) => c.staffId === u.id);
                const d = dirMap.get(u.id) ?? {
                  id: u.id,
                  name: u.name,
                  email: u.email,
                  role: u.role,
                  is_active: true,
                  default_priority_category: null,
                  phone: null,
                  is_available: true,
                };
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
                    <td>
                      <Status
                        value={
                          !d.is_active
                            ? "CANCELLED"
                            : (d.is_available ?? true)
                              ? "ACTIVE"
                              : "PAUSED"
                        }
                      />
                    </td>
                    <td>{c ? <Status value={c.status} /> : "No counter"}</td>
                    <td>
                      <div className="row-actions">
                        <button
                          type="button"
                          className="btn secondary small-btn"
                          aria-label={`Edit ${u.name}`}
                          onClick={() => setEditing(d)}
                        >
                          <Pencil size={13} />
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn secondary small-btn"
                          aria-label={`Assign counter for ${u.name}`}
                          onClick={() => setSelected(u)}
                        >
                          <ArrowLeftRight size={14} />
                          Assign
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      {adding && (
        <AddStaffDialog
          onClose={() => setAdding(false)}
          onSaved={() => void loadDirectory()}
        />
      )}
      {editing && (
        <EditStaffDialog
          staff={editing}
          onClose={() => setEditing(null)}
          onSaved={() => void loadDirectory()}
        />
      )}
      {selected && (
        <AssignmentDialog staff={selected} onClose={() => setSelected(null)} />
      )}
    </>
  );
}
