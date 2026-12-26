import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarClock,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock3,
  Lock,
  LockOpen,
  Package,
  Plus,
  RefreshCw,
  Search,
  Ticket,
  UserCheck,
  XCircle,
} from "lucide-react";
import { useApp } from "@/context/AppContext";
import {
  EmptyState,
  Field,
  InlineError,
  Metric,
  Modal,
  PageTitle,
  PanelHeading,
  Spinner,
} from "@/components/ui";
import {
  appointmentService,
  type Appointment,
  type AppointmentSlot,
} from "@/services/appointmentService";
import { counterLabel, errorText, initials, time, titleCase } from "@/utils/format";

function parseUtcMs(iso: string): number {
  const normalized = iso.includes("T") ? iso : iso.replace(" ", "T");
  const hasZone = /([zZ]|[+-]\d{2}:\d{2})$/.test(normalized);
  return new Date(hasZone ? normalized : `${normalized}Z`).getTime();
}

function dateKey(iso: string): string {
  const d = new Date(parseUtcMs(iso));
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatDate(iso: string): string {
  return new Date(parseUtcMs(iso)).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function formatWindow(startIso: string, endIso: string): string {
  return `${time(parseUtcMs(startIso))} – ${time(parseUtcMs(endIso))}`;
}

function StatusPill({ status }: { status: string }) {
  const label =
    status === "CONFIRMED"
      ? "Accepted"
      : status
          .toLowerCase()
          .split("_")
          .map((p) => titleCase(p))
          .join(" ");
  return (
    <span className={`status status-${status.toLowerCase()}`}>
      <i />
      {label}
    </span>
  );
}

type ViewTab = "BOOKED" | "CONFIRMED" | "CHECKED_IN" | "ALL" | "SLOTS";

export function ManageAppointments() {
  const { user, state, notify, confirm } = useApp();
  const isAdmin = user?.role === "admin";

  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [slots, setSlots] = useState<AppointmentSlot[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const [tab, setTab] = useState<ViewTab>("BOOKED");
  const [search, setSearch] = useState("");
  const [dayFilter, setDayFilter] = useState<string>("ALL");

  const [editing, setEditing] = useState<Appointment | null>(null);
  const [editSlotId, setEditSlotId] = useState("");
  const [editCounterId, setEditCounterId] = useState("");
  const [editItems, setEditItems] = useState("1");
  const [editNotes, setEditNotes] = useState("");
  const [editError, setEditError] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const [showCreateSlot, setShowCreateSlot] = useState(false);
  const [slotDate, setSlotDate] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const [slotStartHour, setSlotStartHour] = useState("10:00");
  const [slotEndHour, setSlotEndHour] = useState("11:00");
  const [slotCounterId, setSlotCounterId] = useState("");
  const [slotServiceType, setSlotServiceType] = useState("standard");
  const [slotCapacity, setSlotCapacity] = useState("5");
  const [slotError, setSlotError] = useState("");
  const [creatingSlot, setCreatingSlot] = useState(false);

  const loadData = useCallback(async (initial = false) => {
    if (initial) setLoading(true);
    else setRefreshing(true);
    setLoadError("");
    try {
      const [appts, fetchedSlots] = await Promise.all([
        appointmentService.allAppointments(),
        appointmentService.listSlots(true),
      ]);
      setAppointments(appts);
      setSlots(fetchedSlots);
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadData(true);
  }, [loadData]);

  const slotMap = useMemo(() => {
    const m = new Map<string, AppointmentSlot>();
    for (const s of slots) m.set(s.id, s);
    return m;
  }, [slots]);

  const dateKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const s of slots) keys.add(dateKey(s.start_time));
    return Array.from(keys).sort();
  }, [slots]);

  const counts = useMemo(() => {
    let pending = 0;
    let accepted = 0;
    let checkedIn = 0;
    for (const a of appointments) {
      if (a.status === "BOOKED") pending++;
      else if (a.status === "CONFIRMED") accepted++;
      else if (a.status === "CHECKED_IN") checkedIn++;
    }
    return { pending, accepted, checkedIn, total: appointments.length };
  }, [appointments]);

  const filteredAppointments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return appointments.filter((a) => {
      if (tab !== "ALL" && tab !== "SLOTS" && a.status !== tab) return false;
      const startIso = a.slot_start_time ?? slotMap.get(a.slot_id)?.start_time;
      if (dayFilter !== "ALL" && startIso && dateKey(startIso) !== dayFilter) {
        return false;
      }
      if (q) {
        const hay = [
          a.id,
          a.customer_name ?? "",
          a.customer_email ?? "",
          a.notes ?? "",
          a.priority_category,
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [appointments, tab, dayFilter, search, slotMap]);

  const filteredSlots = useMemo(() => {
    return slots.filter(
      (s) => dayFilter === "ALL" || dateKey(s.start_time) === dayFilter,
    );
  }, [slots, dayFilter]);

  const runAction = async (
    id: string,
    fn: () => Promise<unknown>,
    successMsg: string,
  ) => {
    setBusyId(id);
    try {
      await fn();
      notify(successMsg);
      await loadData(false);
    } catch (err) {
      notify(errorText(err), "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleDecline = async (appt: Appointment) => {
    const ok = await confirm({
      title: "Decline / cancel this appointment?",
      body: `This will cancel ${appt.customer_name ?? "the customer"}'s appointment and release the slot.`,
      label: "Decline appointment",
      danger: true,
    });
    if (!ok) return;
    await runAction(
      appt.id,
      () => appointmentService.cancel(appt.id),
      "Appointment declined and slot released.",
    );
  };

  const openEdit = (appt: Appointment) => {
    setEditing(appt);
    setEditSlotId(appt.slot_id);
    setEditCounterId(appt.counter_id ?? "");
    setEditItems(String(appt.product_count));
    setEditNotes(appt.notes ?? "");
    setEditError("");
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setEditError("");
    const itemsNum = Number(editItems);
    if (!Number.isInteger(itemsNum) || itemsNum < 1 || itemsNum > 999) {
      setEditError("Enter a valid item count (1–999).");
      return;
    }
    setSavingEdit(true);
    try {
      await appointmentService.update(editing.id, {
        slot_id: editSlotId || undefined,
        counter_id: editCounterId || null,
        product_count: itemsNum,
        notes: editNotes,
      });
      notify("Appointment updated.");
      setEditing(null);
      await loadData(false);
    } catch (err) {
      setEditError(errorText(err));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleCreateSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    setSlotError("");
    const startDt = new Date(`${slotDate}T${slotStartHour}:00`);
    const endDt = new Date(`${slotDate}T${slotEndHour}:00`);
    if (Number.isNaN(startDt.getTime()) || Number.isNaN(endDt.getTime())) {
      setSlotError("Enter a valid date and time window.");
      return;
    }
    if (endDt <= startDt) {
      setSlotError("End time must be after start time.");
      return;
    }
    const cap = Number(slotCapacity);
    if (!Number.isInteger(cap) || cap < 1 || cap > 200) {
      setSlotError("Capacity must be between 1 and 200.");
      return;
    }
    setCreatingSlot(true);
    try {
      await appointmentService.createSlot({
        counter_id: slotCounterId || null,
        service_type: slotServiceType,
        start_time: startDt.toISOString(),
        end_time: endDt.toISOString(),
        capacity: cap,
      });
      notify("Appointment slot created.");
      setShowCreateSlot(false);
      await loadData(false);
    } catch (err) {
      setSlotError(errorText(err));
    } finally {
      setCreatingSlot(false);
    }
  };

  return (
    <div className="dashboard-enter">
      <PageTitle
        eyebrow={isAdmin ? "Admin workspace" : "Staff workspace"}
        title="Appointment management"
        description="Accept incoming customer bookings, check in arriving guests to the live queue, and manage 7-day time slots."
        action={
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            {isAdmin && (
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  setSlotError("");
                  setShowCreateSlot(true);
                }}
              >
                <Plus size={15} />
                New slot
              </button>
            )}
            <button
              type="button"
              className="btn secondary"
              disabled={loading || refreshing}
              onClick={() => void loadData(false)}
            >
              {refreshing ? <Spinner /> : <RefreshCw size={15} />}
              Refresh
            </button>
          </div>
        }
      />

      <section className="metric-grid" aria-label="Appointment summary">
        <Metric
          icon={Clock3}
          label="Pending acceptance"
          value={counts.pending}
          hint="Awaiting staff review"
        />
        <Metric
          icon={Check}
          label="Accepted"
          value={counts.accepted}
          hint="Confirmed for arrival"
        />
        <Metric
          icon={Ticket}
          label="Checked in"
          value={counts.checkedIn}
          hint="Converted to queue tokens"
        />
        <Metric
          icon={CalendarDays}
          label="Upcoming slots"
          value={slots.length}
          hint="Next 7 days schedule"
        />
      </section>

      {loadError && <InlineError>{loadError}</InlineError>}

      <section className="panel">
        <PanelHeading
          icon={CalendarClock}
          title="Appointments & 7-day schedule"
          count={tab === "SLOTS" ? filteredSlots.length : filteredAppointments.length}
          action={
            <div
              className="appt-tabs"
              role="tablist"
              aria-label="Appointment status filter"
            >
              {(
                [
                  { id: "BOOKED", label: `Pending (${counts.pending})` },
                  { id: "CONFIRMED", label: `Accepted (${counts.accepted})` },
                  { id: "CHECKED_IN", label: `Checked in (${counts.checkedIn})` },
                  { id: "ALL", label: `All (${counts.total})` },
                  ...(isAdmin
                    ? [{ id: "SLOTS" as const, label: `7-Day Slots (${slots.length})` }]
                    : []),
                ] as Array<{ id: ViewTab; label: string }>
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  className={tab === t.id ? "active" : ""}
                  onClick={() => setTab(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>
          }
        />

        <div className="filter-bar">
          {tab !== "SLOTS" && (
            <label className="search-box">
              <Search size={16} />
              <input
                aria-label="Search appointments"
                type="search"
                placeholder="Search customer, email, or ID..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
          )}
          <select
            aria-label="Filter by day"
            value={dayFilter}
            onChange={(e) => setDayFilter(e.target.value)}
          >
            <option value="ALL">All 7 days</option>
            {dateKeys.map((k) => (
              <option key={k} value={k}>
                {formatDate(`${k}T12:00:00`)}
              </option>
            ))}
          </select>
        </div>

        {loading ? (
          <div style={{ padding: "2rem", textAlign: "center" }}>
            <Spinner />
          </div>
        ) : tab === "SLOTS" && isAdmin ? (
          filteredSlots.length === 0 ? (
            <EmptyState
              icon={CalendarDays}
              title="No slots for this day"
            >
              Create a new slot or switch the day filter.
            </EmptyState>
          ) : (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Time window</th>
                    <th>Counter</th>
                    <th>Service</th>
                    <th>Booked</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSlots.map((s) => {
                    const ctr = state.counters.find((c) => c.id === s.counter_id);
                    const isOpen = s.status === "OPEN";
                    return (
                      <tr key={s.id}>
                        <td>{formatDate(s.start_time)}</td>
                        <td>{formatWindow(s.start_time, s.end_time)}</td>
                        <td>{ctr ? `${counterLabel(ctr.number)} • ${ctr.name}` : "Any"}</td>
                        <td>{titleCase(s.service_type)}</td>
                        <td>
                          {s.booked_count} / {s.capacity}
                        </td>
                        <td>
                          <StatusPill status={s.status} />
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn secondary small-btn"
                            disabled={busyId === s.id}
                            onClick={() =>
                              void runAction(
                                s.id,
                                () =>
                                  appointmentService.setSlotStatus(
                                    s.id,
                                    isOpen ? "CLOSED" : "OPEN",
                                  ),
                                isOpen ? "Slot closed." : "Slot reopened.",
                              )
                            }
                          >
                            {isOpen ? <Lock size={13} /> : <LockOpen size={13} />}
                            {isOpen ? "Close" : "Open"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : filteredAppointments.length === 0 ? (
          <EmptyState
            icon={CalendarClock}
            title="No matching appointments"
          >
            Try switching the status tab or clearing the search and day filters.
          </EmptyState>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Schedule</th>
                  <th>Counter &amp; items</th>
                  <th>Priority</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredAppointments.map((appt) => {
                  const slot = slotMap.get(appt.slot_id);
                  const startIso = appt.slot_start_time ?? slot?.start_time;
                  const endIso = appt.slot_end_time ?? slot?.end_time;
                  const ctr = state.counters.find(
                    (c) => c.id === (appt.counter_id ?? slot?.counter_id),
                  );
                  const isBusy = busyId === appt.id;
                  const canAccept = appt.status === "BOOKED";
                  const canCheckIn =
                    appt.status === "BOOKED" || appt.status === "CONFIRMED";
                  const canComplete =
                    appt.status === "CHECKED_IN" || appt.status === "CONFIRMED";
                  const canEditOrCancel =
                    appt.status === "BOOKED" || appt.status === "CONFIRMED";

                  return (
                    <tr key={appt.id}>
                      <td>
                        <div className="person-cell">
                          <span className="mini-avatar">
                            {initials(appt.customer_name ?? "Customer")}
                          </span>
                          <span>
                            <strong>{appt.customer_name ?? "Customer"}</strong>
                            <small>
                              {appt.customer_email ?? appt.customer_id.slice(0, 8)}
                            </small>
                            {appt.notes && (
                              <span className="manage-appt-note">
                                Note: {appt.notes}
                              </span>
                            )}
                          </span>
                        </div>
                      </td>
                      <td>
                        {startIso && endIso ? (
                          <div>
                            <strong>{formatDate(startIso)}</strong>
                            <div className="small muted">
                              {formatWindow(startIso, endIso)}
                            </div>
                          </div>
                        ) : (
                          <span className="small">Slot {appt.slot_id.slice(0, 8)}</span>
                        )}
                      </td>
                      <td>
                        <div>
                          {ctr
                            ? `${counterLabel(ctr.number)} • ${ctr.name}`
                            : appt.counter_number
                              ? `${counterLabel(appt.counter_number)} • ${appt.counter_name ?? ""}`
                              : "Auto-assign"}
                        </div>
                        <div className="small muted">
                          <Package size={12} style={{ verticalAlign: -2 }} />{" "}
                          {appt.product_count}{" "}
                          {appt.product_count === 1 ? "item" : "items"} •{" "}
                          {titleCase(appt.service_type ?? slot?.service_type ?? "standard")}
                        </div>
                      </td>
                      <td>
                        <span className="priority-chip">
                          {titleCase(appt.priority_category.replace(/_/g, " "))}
                        </span>
                      </td>
                      <td>
                        <StatusPill status={appt.status} />
                      </td>
                      <td>
                        <div className="manage-appt-actions">
                          {canAccept && (
                            <button
                              type="button"
                              className="btn primary small-btn"
                              disabled={isBusy}
                              onClick={() =>
                                void runAction(
                                  appt.id,
                                  () => appointmentService.accept(appt.id),
                                  "Appointment accepted.",
                                )
                              }
                            >
                              <Check size={13} />
                              Accept
                            </button>
                          )}
                          {canCheckIn && (
                            <button
                              type="button"
                              className="btn secondary small-btn"
                              disabled={isBusy}
                              onClick={() =>
                                void runAction(
                                  appt.id,
                                  () => appointmentService.staffCheckIn(appt.id),
                                  "Customer checked in and queue token issued.",
                                )
                              }
                            >
                              <Ticket size={13} />
                              Check in
                            </button>
                          )}
                          {canComplete && (
                            <button
                              type="button"
                              className="btn secondary small-btn"
                              disabled={isBusy}
                              onClick={() =>
                                void runAction(
                                  appt.id,
                                  () => appointmentService.complete(appt.id),
                                  "Appointment marked completed.",
                                )
                              }
                            >
                              <CheckCircle2 size={13} />
                              Complete
                            </button>
                          )}
                          {canEditOrCancel && (
                            <>
                              <button
                                type="button"
                                className="btn secondary small-btn"
                                disabled={isBusy}
                                onClick={() => openEdit(appt)}
                              >
                                <UserCheck size={13} />
                                Manage
                              </button>
                              <button
                                type="button"
                                className="btn secondary small-btn"
                                disabled={isBusy}
                                onClick={() => void handleDecline(appt)}
                              >
                                <XCircle size={13} />
                                Decline
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {editing && (
        <Modal title="Manage appointment" onClose={() => setEditing(null)}>
          <form className="dialog-body form-stack" onSubmit={handleSaveEdit}>
            <Field label="Time slot">
              <select
                value={editSlotId}
                onChange={(e) => setEditSlotId(e.target.value)}
                disabled={savingEdit}
              >
                {slots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {formatDate(s.start_time)} • {formatWindow(s.start_time, s.end_time)} ({s.remaining_capacity} left)
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Assigned counter">
              <select
                value={editCounterId}
                onChange={(e) => setEditCounterId(e.target.value)}
                disabled={savingEdit}
              >
                <option value="">Auto-assign active counter</option>
                {state.counters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {counterLabel(c.number)} — {c.name} ({c.status})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Item count">
              <input
                type="number"
                min={1}
                max={999}
                value={editItems}
                onChange={(e) => setEditItems(e.target.value)}
                disabled={savingEdit}
              />
            </Field>
            <Field label="Notes">
              <textarea
                rows={2}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                disabled={savingEdit}
              />
            </Field>
            {editError && <InlineError>{editError}</InlineError>}
            <div className="dialog-actions">
              <button
                type="button"
                className="btn secondary"
                onClick={() => setEditing(null)}
                disabled={savingEdit}
              >
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={savingEdit}>
                {savingEdit ? <Spinner /> : "Save changes"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {showCreateSlot && isAdmin && (
        <Modal title="Create appointment slot" onClose={() => setShowCreateSlot(false)}>
          <form className="dialog-body form-stack" onSubmit={handleCreateSlot}>
            <Field label="Date">
              <input
                type="date"
                value={slotDate}
                onChange={(e) => setSlotDate(e.target.value)}
                disabled={creatingSlot}
                required
              />
            </Field>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
              <Field label="Start time">
                <input
                  type="time"
                  value={slotStartHour}
                  onChange={(e) => setSlotStartHour(e.target.value)}
                  disabled={creatingSlot}
                  required
                />
              </Field>
              <Field label="End time">
                <input
                  type="time"
                  value={slotEndHour}
                  onChange={(e) => setSlotEndHour(e.target.value)}
                  disabled={creatingSlot}
                  required
                />
              </Field>
            </div>
            <Field label="Counter">
              <select
                value={slotCounterId}
                onChange={(e) => setSlotCounterId(e.target.value)}
                disabled={creatingSlot}
              >
                <option value="">Any active counter</option>
                {state.counters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {counterLabel(c.number)} — {c.name} ({c.status})
                  </option>
                ))}
              </select>
            </Field>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
              <Field label="Service type">
                <select
                  value={slotServiceType}
                  onChange={(e) => setSlotServiceType(e.target.value)}
                  disabled={creatingSlot}
                >
                  <option value="standard">Standard</option>
                  <option value="express">Express</option>
                  <option value="bulk">Bulk</option>
                </select>
              </Field>
              <Field label="Capacity">
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={slotCapacity}
                  onChange={(e) => setSlotCapacity(e.target.value)}
                  disabled={creatingSlot}
                />
              </Field>
            </div>
            {slotError && <InlineError>{slotError}</InlineError>}
            <div className="dialog-actions">
              <button
                type="button"
                className="btn secondary"
                onClick={() => setShowCreateSlot(false)}
                disabled={creatingSlot}
              >
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={creatingSlot}>
                {creatingSlot ? <Spinner /> : "Create slot"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
