import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowRight,
  CalendarClock,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock3,
  Copy,
  ListOrdered,
  Package,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Store,
  Ticket,
  UsersRound,
  XCircle,
} from "lucide-react";
import { Link } from "react-router-dom";
import { useApp } from "@/context/AppContext";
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
import {
  appointmentService,
  bookAppointmentSchema,
  PRIORITY_OPTIONS,
  rescheduleAppointmentSchema,
  type Appointment,
  type AppointmentSlot,
  type CheckInTokenResponse,
} from "@/services/appointmentService";
import {
  orderedQueue,
  predictionService,
  tokenMetrics,
} from "@/services/predictionService";
import { isActiveToken, type Counter } from "@/types";
import {
  counterLabel,
  errorText,
  ordinal,
  time,
  titleCase,
  waitLabel,
} from "@/utils/format";

const CHECK_IN_EARLY_MS = 30 * 60_000;

/**
 * Parse ISO timestamps reliably as UTC even if a backend/SQLite response
 * omits a trailing timezone offset (`Z` or `+HH:MM`).
 */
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

function formatDayChip(key: string): { short: string; sub: string } {
  const [y, m, d] = key.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const tomorrow = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() + 1,
  );
  const tomorrowKey = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`;
  const short =
    key === todayKey
      ? "Today"
      : key === tomorrowKey
        ? "Tomorrow"
        : dt.toLocaleDateString("en-US", { weekday: "short" });
  const sub = dt.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return { short, sub };
}

function formatFullDate(iso: string): string {
  return new Date(parseUtcMs(iso)).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatSlotWindow(startIso: string, endIso: string): string {
  return `${time(parseUtcMs(startIso))} – ${time(parseUtcMs(endIso))}`;
}

function formatPriorityLabel(code: string): string {
  const found = PRIORITY_OPTIONS.find((p) => p.value === code.toUpperCase());
  return found ? found.label : code.replace(/_/g, " ");
}

function AppointmentStatusBadge({ status }: { status: string }) {
  const label =
    status === "CONFIRMED"
      ? "Accepted"
      : status
          .toLowerCase()
          .split("_")
          .map((part) => titleCase(part))
          .join(" ");
  return (
    <span className={`status status-${status.toLowerCase()}`}>
      <i />
      {label}
    </span>
  );
}

function slotAvailability(
  slot: AppointmentSlot,
  nowMs: number,
): {
  isExpired: boolean;
  isFull: boolean;
  isClosed: boolean;
  canBook: boolean;
  label: string;
} {
  const endMs = parseUtcMs(slot.end_time);
  const isExpired = endMs <= nowMs;
  const isClosed = slot.status !== "OPEN";
  const isFull = slot.remaining_capacity <= 0 || slot.booked_count >= slot.capacity;
  const canBook = !isExpired && !isClosed && !isFull;
  const label = isExpired
    ? "Expired"
    : isClosed
      ? titleCase(slot.status)
      : isFull
        ? "Full"
        : `${slot.remaining_capacity} left`;
  return { isExpired, isFull, isClosed, canBook, label };
}

function checkInWindowState(
  slot: AppointmentSlot | undefined,
  nowMs: number,
): {
  state: "open" | "early" | "expired" | "unknown";
  opensAt?: number;
} {
  if (!slot) return { state: "unknown" };
  const startMs = parseUtcMs(slot.start_time);
  const endMs = parseUtcMs(slot.end_time);
  const openMs = startMs - CHECK_IN_EARLY_MS;
  if (nowMs > endMs) return { state: "expired" };
  if (nowMs < openMs) return { state: "early", opensAt: openMs };
  return { state: "open", opensAt: openMs };
}

function formatWaitMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || Number.isNaN(minutes)) {
    return "Unavailable";
  }
  if (minutes <= 0) return "Ready now";
  const rounded = minutes < 10 ? Number(minutes.toFixed(1)) : Math.round(minutes);
  return `${rounded} min`;
}

function counterText(
  counters: Counter[],
  counterId: string | null,
): { title: string; subtitle: string } {
  if (!counterId) {
    return {
      title: "Next available counter",
      subtitle: "Assigned automatically at check-in",
    };
  }
  const c = counters.find((item) => item.id === counterId);
  if (!c) {
    return { title: "Assigned counter", subtitle: "Counter details loading" };
  }
  return { title: counterLabel(c.number), subtitle: c.name };
}

interface RescheduleModalProps {
  appointment: Appointment;
  slots: AppointmentSlot[];
  counters: Counter[];
  bookedSlotIds: Set<string>;
  now: number;
  onClose: () => void;
  onSaved: (updated: Appointment) => void;
}

function RescheduleModal({
  appointment,
  slots,
  counters,
  bookedSlotIds,
  now,
  onClose,
  onSaved,
}: RescheduleModalProps) {
  const notesId = useId();
  const [slotId, setSlotId] = useState(appointment.slot_id);
  const [productCount, setProductCount] = useState(
    String(appointment.product_count),
  );
  const [notes, setNotes] = useState(appointment.notes ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submitLock = useRef(false);

  const selectableSlots = useMemo(() => {
    return slots.filter((s) => {
      if (s.id === appointment.slot_id) return true;
      const avail = slotAvailability(s, now);
      return avail.canBook && !bookedSlotIds.has(s.id);
    });
  }, [slots, appointment.slot_id, bookedSlotIds, now]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLock.current) return;
    setError("");
    const parsed = rescheduleAppointmentSchema.safeParse({
      slot_id: slotId,
      product_count: Number(productCount),
      notes,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check your appointment details.");
      return;
    }

    submitLock.current = true;
    setSaving(true);
    try {
      const updated = await appointmentService.update(appointment.id, {
        slot_id: parsed.data.slot_id,
        product_count: parsed.data.product_count,
        notes: parsed.data.notes ?? "",
      });
      onSaved(updated);
    } catch (err) {
      setError(errorText(err));
    } finally {
      submitLock.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal title="Reschedule appointment" onClose={onClose}>
      <form className="dialog-body form-stack" onSubmit={handleSave} noValidate>
        <p className="appt-modal-sub">
          Appointment ID: <code>{appointment.id}</code>
        </p>
        <Field label="Time slot">
          <select
            value={slotId}
            onChange={(e) => setSlotId(e.target.value)}
            disabled={saving}
          >
            {selectableSlots.length === 0 && (
              <option value="">No available slots</option>
            )}
            {selectableSlots.map((s) => {
              const c = counterText(counters, s.counter_id);
              const isCurrent = s.id === appointment.slot_id;
              return (
                <option key={s.id} value={s.id}>
                  {formatFullDate(s.start_time)} •{" "}
                  {formatSlotWindow(s.start_time, s.end_time)} ({c.title} •{" "}
                  {isCurrent
                    ? "Current slot"
                    : `${s.remaining_capacity} left`}
                  )
                </option>
              );
            })}
          </select>
        </Field>
        <Field
          label="Item count"
          hint="Update the number of items you expect to check out."
        >
          <input
            type="number"
            min="1"
            max="999"
            step="1"
            inputMode="numeric"
            value={productCount}
            onChange={(e) => setProductCount(e.target.value)}
            disabled={saving}
          />
        </Field>
        <div className="field">
          <label htmlFor={notesId}>Notes (optional)</label>
          <textarea
            id={notesId}
            rows={3}
            maxLength={500}
            className="appt-textarea"
            placeholder="Special requests or checkout notes..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            disabled={saving}
          />
          <small>{notes.length}/500 characters</small>
        </div>
        <InlineError>{error}</InlineError>
        <div className="dialog-actions appt-modal-actions">
          <button
            type="button"
            className="btn secondary"
            onClick={onClose}
            disabled={saving}
          >
            Keep current
          </button>
          <button
            type="submit"
            className="btn primary"
            disabled={saving || !slotId}
          >
            {saving ? <Spinner /> : <CalendarClock size={16} />}
            Save changes
          </button>
        </div>
      </form>
    </Modal>
  );
}

export default function AppointmentsPage() {
  const { state, now, notify, confirm } = useApp();
  const notesInputId = useId();

  const [slots, setSlots] = useState<AppointmentSlot[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState("");

  const [selectedDate, setSelectedDate] = useState<string>("ALL");
  const [showUnavailable, setShowUnavailable] = useState(true);
  const [selectedSlotId, setSelectedSlotId] = useState<string>("");
  const [productCount, setProductCount] = useState<string>("5");
  const [priorityCategory, setPriorityCategory] = useState<string>("REGULAR");
  const [notes, setNotes] = useState<string>("");
  const [bookingError, setBookingError] = useState<string>("");
  const [bookingPending, setBookingPending] = useState(false);
  const bookingLock = useRef(false);

  const [confirmedAppt, setConfirmedAppt] = useState<Appointment | null>(null);
  const [checkedInToken, setCheckedInToken] =
    useState<CheckInTokenResponse | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<"upcoming" | "previous">(
    "upcoming",
  );
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});
  const [busyApptId, setBusyApptId] = useState<string | null>(null);
  const actionLock = useRef(false);
  const [rescheduleTarget, setRescheduleTarget] = useState<Appointment | null>(
    null,
  );

  // Backend ML waiting-time & service-time preview for selected slot
  const [waitPreview, setWaitPreview] = useState<{
    waitMin: number | null;
    serviceMin: number | null;
    usedMl: boolean;
    queueLength: number;
    loading: boolean;
    error: string;
  }>({
    waitMin: null,
    serviceMin: null,
    usedMl: false,
    queueLength: 0,
    loading: false,
    error: "",
  });

  const loadData = useCallback(async (isInitial = false) => {
    if (isInitial) setLoading(true);
    else setRefreshing(true);
    setLoadError("");
    try {
      const [fetchedSlots, fetchedAppts] = await Promise.all([
        appointmentService.listSlots(true),
        appointmentService.myAppointments(),
      ]);
      setSlots(fetchedSlots);
      setAppointments(fetchedAppts);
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
    const map = new Map<string, AppointmentSlot>();
    for (const s of slots) map.set(s.id, s);
    return map;
  }, [slots]);

  const activeBookedSlotIds = useMemo(() => {
    const ids = new Set<string>();
    for (const a of appointments) {
      if (
        a.status === "BOOKED" ||
        a.status === "CONFIRMED" ||
        a.status === "CHECKED_IN"
      ) {
        ids.add(a.slot_id);
      }
    }
    return ids;
  }, [appointments]);

  const dateKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const s of slots) {
      const avail = slotAvailability(s, now);
      if (showUnavailable || avail.canBook) {
        keys.add(dateKey(s.start_time));
      }
    }
    return Array.from(keys).sort();
  }, [slots, now, showUnavailable]);

  const visibleSlots = useMemo(() => {
    return slots.filter((s) => {
      const avail = slotAvailability(s, now);
      if (!showUnavailable && !avail.canBook) return false;
      if (selectedDate !== "ALL" && dateKey(s.start_time) !== selectedDate) {
        return false;
      }
      return true;
    });
  }, [slots, now, showUnavailable, selectedDate]);

  // Clear selection if selected slot became unavailable
  useEffect(() => {
    if (!selectedSlotId) return;
    const slot = slotMap.get(selectedSlotId);
    if (!slot || !slotAvailability(slot, now).canBook) {
      setSelectedSlotId("");
    }
  }, [selectedSlotId, slotMap, now]);

  const selectedSlot = selectedSlotId ? slotMap.get(selectedSlotId) : undefined;

  // Fetch backend ML prediction for selected slot + item count
  useEffect(() => {
    if (!selectedSlot) {
      setWaitPreview({
        waitMin: null,
        serviceMin: null,
        usedMl: false,
        queueLength: 0,
        loading: false,
        error: "",
      });
      return;
    }

    const parsedItems = Number(productCount);
    const itemsCount =
      Number.isInteger(parsedItems) && parsedItems >= 1 && parsedItems <= 999
        ? parsedItems
        : 1;

    const queueLength = selectedSlot.counter_id
      ? orderedQueue(state, selectedSlot.counter_id).length
      : state.counters
          .filter((c) => c.status === "ACTIVE")
          .reduce(
            (min, c) =>
              Math.min(min, orderedQueue(state, c.id).length),
            Number.POSITIVE_INFINITY,
          );
    const safeQueueLen = Number.isFinite(queueLength) ? queueLength : 0;

    let cancelled = false;
    setWaitPreview((prev) => ({ ...prev, loading: true, error: "" }));

    const timer = window.setTimeout(async () => {
      try {
        const [waitRes, svcRes] = await Promise.all([
          predictionService.predictWaitingTime(
            safeQueueLen,
            itemsCount,
            selectedSlot.service_type,
          ),
          predictionService.predictServiceTime(
            itemsCount,
            selectedSlot.service_type,
          ),
        ]);
        if (cancelled) return;
        setWaitPreview({
          waitMin: waitRes.predicted_minutes,
          serviceMin: svcRes.predicted_minutes,
          usedMl: waitRes.used_ml_model,
          queueLength: safeQueueLen,
          loading: false,
          error: "",
        });
      } catch (err) {
        if (cancelled) return;
        setWaitPreview({
          waitMin: null,
          serviceMin: null,
          usedMl: false,
          queueLength: safeQueueLen,
          loading: false,
          error: errorText(err),
        });
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [selectedSlot, productCount, state]);

  const { upcomingAppointments, previousAppointments } = useMemo(() => {
    const upcoming: Appointment[] = [];
    const previous: Appointment[] = [];
    for (const appt of appointments) {
      const slot = slotMap.get(appt.slot_id);
      const token = appt.token_id
        ? state.tokens.find((t) => t.id === appt.token_id)
        : undefined;
      const slotEnded = slot ? parseUtcMs(slot.end_time) <= now : false;

      const isUpcoming =
        ((appt.status === "BOOKED" || appt.status === "CONFIRMED") &&
          !slotEnded) ||
        (appt.status === "CHECKED_IN" && (!token || isActiveToken(token)));

      if (isUpcoming) upcoming.push(appt);
      else previous.push(appt);
    }

    upcoming.sort((a, b) => {
      const sa = slotMap.get(a.slot_id);
      const sb = slotMap.get(b.slot_id);
      const ta = sa
        ? parseUtcMs(sa.start_time)
        : parseUtcMs(a.created_at);
      const tb = sb
        ? parseUtcMs(sb.start_time)
        : parseUtcMs(b.created_at);
      return ta - tb;
    });
    previous.sort(
      (a, b) =>
        parseUtcMs(b.updated_at) - parseUtcMs(a.updated_at),
    );
    return { upcomingAppointments: upcoming, previousAppointments: previous };
  }, [appointments, slotMap, state.tokens, now]);

  const handleCopyId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(id);
      notify("Appointment ID copied.");
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      notify("Could not copy ID automatically.", "error");
    }
  };

  const handleBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (bookingLock.current) return;
    setBookingError("");

    const parsed = bookAppointmentSchema.safeParse({
      slot_id: selectedSlotId,
      product_count: Number(productCount),
      priority_category: priorityCategory,
      notes,
    });
    if (!parsed.success) {
      setBookingError(parsed.error.issues[0]?.message ?? "Check your booking details.");
      return;
    }

    bookingLock.current = true;
    setBookingPending(true);
    try {
      const created = await appointmentService.book(parsed.data);
      setConfirmedAppt(created);
      setCheckedInToken(null);
      setSelectedSlotId("");
      setNotes("");
      setActiveTab("upcoming");
      notify("Appointment booked successfully.");
      await loadData(false);
    } catch (err) {
      setBookingError(errorText(err));
    } finally {
      bookingLock.current = false;
      setBookingPending(false);
    }
  };

  const handleCancel = async (appt: Appointment) => {
    if (actionLock.current) return;
    const slot = slotMap.get(appt.slot_id);
    const desc = slot
      ? `${formatFullDate(slot.start_time)} at ${formatSlotWindow(slot.start_time, slot.end_time)}`
      : "this appointment";
    const ok = await confirm({
      title: "Cancel this appointment?",
      body: `Cancel your booking for ${desc}? This will release your slot so others can book it.`,
      label: "Cancel appointment",
      danger: true,
    });
    if (!ok) return;

    actionLock.current = true;
    setBusyApptId(appt.id);
    setActionErrors((prev) => ({ ...prev, [appt.id]: "" }));
    try {
      await appointmentService.cancel(appt.id);
      if (confirmedAppt?.id === appt.id) setConfirmedAppt(null);
      notify("Appointment cancelled.");
      await loadData(false);
    } catch (err) {
      const msg = errorText(err);
      setActionErrors((prev) => ({ ...prev, [appt.id]: msg }));
      notify(msg, "error");
    } finally {
      actionLock.current = false;
      setBusyApptId(null);
    }
  };

  const handleCheckIn = async (appt: Appointment) => {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusyApptId(appt.id);
    setActionErrors((prev) => ({ ...prev, [appt.id]: "" }));
    try {
      const tokenResp = await appointmentService.checkIn(appt.id);
      setCheckedInToken(tokenResp);
      setConfirmedAppt(null);
      notify(`Checked in! Token ${tokenResp.number} is ready.`);
      await loadData(false);
    } catch (err) {
      const msg = errorText(err);
      setActionErrors((prev) => ({ ...prev, [appt.id]: msg }));
      notify(msg, "error");
      // Backend may mark appointment EXPIRED on late check-in; sync list
      await loadData(false);
    } finally {
      actionLock.current = false;
      setBusyApptId(null);
    }
  };

  const displayedAppointments =
    activeTab === "upcoming" ? upcomingAppointments : previousAppointments;

  const openSlotsCount = useMemo(
    () => slots.filter((s) => slotAvailability(s, now).canBook).length,
    [slots, now],
  );

  return (
    <div className="dashboard-enter">
      <PageTitle
        eyebrow="Customer workspace"
        title="Appointments"
        description="Reserve a checkout window in advance, manage bookings, and check in to join the live queue."
        action={
          <button
            type="button"
            className="btn secondary"
            disabled={loading || refreshing}
            onClick={() => void loadData(false)}
          >
            {refreshing ? <Spinner /> : <RefreshCw size={15} />}
            Refresh slots
          </button>
        }
      />

      {confirmedAppt && (
        <section className="appt-confirm-banner" role="status">
          <div className="appt-confirm-icon">
            <CheckCircle2 size={24} />
          </div>
          <div className="appt-confirm-copy">
            <span className="micro-label">Booking confirmed</span>
            <h3>Your appointment is reserved</h3>
            <div className="appt-confirm-meta">
              <span>
                <strong>Appointment ID:</strong>{" "}
                <code>{confirmedAppt.id}</code>
                <button
                  type="button"
                  className="appt-copy-btn"
                  aria-label="Copy appointment ID"
                  onClick={() => void handleCopyId(confirmedAppt.id)}
                >
                  {copiedId === confirmedAppt.id ? (
                    <Check size={13} />
                  ) : (
                    <Copy size={13} />
                  )}
                </button>
              </span>
              {slotMap.get(confirmedAppt.slot_id) && (
                <span>
                  <CalendarDays size={14} />
                  {formatFullDate(
                    slotMap.get(confirmedAppt.slot_id)!.start_time,
                  )}{" "}
                  •{" "}
                  {formatSlotWindow(
                    slotMap.get(confirmedAppt.slot_id)!.start_time,
                    slotMap.get(confirmedAppt.slot_id)!.end_time,
                  )}
                </span>
              )}
              <span>
                <Package size={14} />
                {confirmedAppt.product_count}{" "}
                {confirmedAppt.product_count === 1 ? "item" : "items"}
              </span>
              <AppointmentStatusBadge status={confirmedAppt.status} />
            </div>
          </div>
          <button
            type="button"
            className="btn secondary"
            onClick={() => setConfirmedAppt(null)}
          >
            Dismiss
          </button>
        </section>
      )}

      {checkedInToken && (
        <section className="appt-confirm-banner appt-checkin-banner" role="status">
          <div className="appt-confirm-icon">
            <Ticket size={24} />
          </div>
          <div className="appt-confirm-copy">
            <span className="micro-label">Checked in to live queue</span>
            <h3>Token {checkedInToken.number} generated</h3>
            <div className="appt-confirm-meta">
              <span>
                <ListOrdered size={14} />
                Position:{" "}
                <strong>
                  {checkedInToken.position
                    ? ordinal(checkedInToken.position)
                    : "Active"}
                </strong>
              </span>
              <span>
                <UsersRound size={14} />
                {checkedInToken.people_ahead} ahead
              </span>
              <span>
                <Clock3 size={14} />
                Est. wait:{" "}
                <strong>
                  {waitLabel(checkedInToken.estimated_wait_min)}
                </strong>
              </span>
              <span>
                <Sparkles size={14} />
                Predicted service:{" "}
                <strong>
                  {formatWaitMinutes(checkedInToken.predicted_service_min)}
                </strong>
              </span>
            </div>
          </div>
          <Link
            className="btn primary"
            to={`/customer/token/${checkedInToken.id}`}
          >
            View live token
            <ArrowRight size={15} />
          </Link>
        </section>
      )}

      {loadError && (
        <div className="appt-error-wrap">
          <InlineError>{loadError}</InlineError>
          <button
            type="button"
            className="btn secondary"
            onClick={() => void loadData(true)}
          >
            Try again
          </button>
        </div>
      )}

      {loading ? (
        <section className="panel appt-loading-panel">
          <Spinner />
          <span>Loading live appointment slots and bookings...</span>
        </section>
      ) : (
        <>
          <div className="appt-grid">
            <section className="panel">
              <PanelHeading
                icon={CalendarDays}
                title="Available time slots"
                count={openSlotsCount}
                action={
                  <label className="appt-toggle">
                    <input
                      type="checkbox"
                      checked={showUnavailable}
                      onChange={(e) => setShowUnavailable(e.target.checked)}
                    />
                    Show full / closed
                  </label>
                }
              />
              <div className="panel-body">
                {dateKeys.length > 0 && (
                  <div
                    className="appt-date-chips"
                    role="tablist"
                    aria-label="Filter slots by date"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={selectedDate === "ALL"}
                      className={`appt-date-chip ${selectedDate === "ALL" ? "active" : ""}`}
                      onClick={() => setSelectedDate("ALL")}
                    >
                      <strong>All dates</strong>
                      <small>{slots.length} total</small>
                    </button>
                    {dateKeys.map((key) => {
                      const { short, sub } = formatDayChip(key);
                      const count = slots.filter(
                        (s) =>
                          dateKey(s.start_time) === key &&
                          (showUnavailable || slotAvailability(s, now).canBook),
                      ).length;
                      return (
                        <button
                          key={key}
                          type="button"
                          role="tab"
                          aria-selected={selectedDate === key}
                          className={`appt-date-chip ${selectedDate === key ? "active" : ""}`}
                          onClick={() => setSelectedDate(key)}
                        >
                          <strong>{short}</strong>
                          <small>
                            {sub} • {count}
                          </small>
                        </button>
                      );
                    })}
                  </div>
                )}

                {visibleSlots.length === 0 ? (
                  <EmptyState
                    icon={CalendarClock}
                    title="No appointment slots available"
                    action={
                      !showUnavailable && slots.length > 0 ? (
                        <button
                          type="button"
                          className="btn secondary"
                          onClick={() => setShowUnavailable(true)}
                        >
                          Show unavailable slots
                        </button>
                      ) : undefined
                    }
                  >
                    Check back soon for new checkout windows, or scan a counter
                    QR to join the live queue right away.
                  </EmptyState>
                ) : (
                  <div className="appt-slot-grid">
                    {visibleSlots.map((slot) => {
                      const avail = slotAvailability(slot, now);
                      const alreadyBooked = activeBookedSlotIds.has(slot.id);
                      const isDisabled = !avail.canBook || alreadyBooked;
                      const isSelected = selectedSlotId === slot.id;
                      const counter = counterText(state.counters, slot.counter_id);
                      const fillPct =
                        slot.capacity > 0
                          ? Math.min(
                              100,
                              Math.round(
                                (slot.booked_count / slot.capacity) * 100,
                              ),
                            )
                          : 100;

                      return (
                        <button
                          key={slot.id}
                          type="button"
                          className={`appt-slot-card ${isSelected ? "selected" : ""} ${isDisabled ? "unavailable" : ""}`}
                          disabled={isDisabled}
                          aria-pressed={isSelected}
                          onClick={() => {
                            setSelectedSlotId(slot.id);
                            setBookingError("");
                          }}
                        >
                          <div className="appt-slot-top">
                            <span className="appt-slot-date">
                              {formatFullDate(slot.start_time)}
                            </span>
                            <span
                              className={`appt-cap-pill ${alreadyBooked ? "booked" : avail.canBook ? "open" : "closed"}`}
                            >
                              {alreadyBooked ? "Booked" : avail.label}
                            </span>
                          </div>

                          <div className="appt-slot-time">
                            <Clock3 size={15} />
                            <strong>
                              {formatSlotWindow(slot.start_time, slot.end_time)}
                            </strong>
                          </div>

                          <div className="appt-slot-meta">
                            <span>
                              <Store size={13} />
                              {counter.title} • {counter.subtitle}
                            </span>
                            <span className="appt-service-pill">
                              {titleCase(slot.service_type)}
                            </span>
                          </div>

                          <div className="appt-capacity-wrap">
                            <div className="appt-capacity-bar">
                              <span style={{ width: `${fillPct}%` }} />
                            </div>
                            <small>
                              {slot.booked_count} / {slot.capacity} booked (
                              {slot.remaining_capacity} remaining)
                            </small>
                          </div>

                          {isSelected && (
                            <span className="appt-selected-mark">
                              <Check size={14} /> Selected
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>

            <section className="panel appt-booking-panel">
              <PanelHeading icon={CalendarClock} title="Confirm booking" />
              <form
                className="panel-body form-stack"
                onSubmit={handleBook}
                noValidate
              >
                {selectedSlot ? (
                  <div className="appt-selected-summary">
                    <span className="micro-label">Selected window</span>
                    <strong>
                      {formatSlotWindow(
                        selectedSlot.start_time,
                        selectedSlot.end_time,
                      )}
                    </strong>
                    <small>{formatFullDate(selectedSlot.start_time)}</small>
                    <div className="appt-summary-tags">
                      <span>
                        <Store size={13} />
                        {counterText(state.counters, selectedSlot.counter_id).title}
                      </span>
                      <span>{titleCase(selectedSlot.service_type)}</span>
                      <span>
                        {selectedSlot.remaining_capacity} of{" "}
                        {selectedSlot.capacity} spots left
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="appt-no-selection">
                    <CalendarClock size={20} />
                    <span>
                      Select an available time slot on the left to review
                      capacity and AI wait estimates.
                    </span>
                  </div>
                )}

                {selectedSlot && (
                  <div className="appt-wait-preview">
                    <div className="appt-wait-head">
                      <span>
                        <Sparkles size={14} />
                        Predicted wait time
                      </span>
                      {waitPreview.usedMl && (
                        <small className="appt-ml-tag">ML model</small>
                      )}
                    </div>
                    {waitPreview.loading ? (
                      <div className="appt-wait-loading">
                        <Spinner /> Estimating from current queue...
                      </div>
                    ) : waitPreview.error ? (
                      <small className="field-error">
                        Estimate unavailable: {waitPreview.error}
                      </small>
                    ) : (
                      <div className="appt-wait-values">
                        <div>
                          <strong>
                            {formatWaitMinutes(waitPreview.waitMin)}
                          </strong>
                          <small>
                            Est. wait ({waitPreview.queueLength} in queue now)
                          </small>
                        </div>
                        <div>
                          <strong>
                            {formatWaitMinutes(waitPreview.serviceMin)}
                          </strong>
                          <small>Predicted service time</small>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <Field
                  label="Product / item count"
                  hint="Estimated items you plan to check out."
                >
                  <input
                    type="number"
                    min="1"
                    max="999"
                    step="1"
                    inputMode="numeric"
                    value={productCount}
                    onChange={(e) => setProductCount(e.target.value)}
                    disabled={bookingPending}
                  />
                </Field>

                <Field
                  label="Priority category"
                  hint="Emergency requests may require staff verification at check-in."
                >
                  <select
                    value={priorityCategory}
                    onChange={(e) => setPriorityCategory(e.target.value)}
                    disabled={bookingPending}
                  >
                    {PRIORITY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </Field>

                <div className="field">
                  <label htmlFor={notesInputId}>Notes (optional)</label>
                  <textarea
                    id={notesInputId}
                    rows={3}
                    maxLength={500}
                    className="appt-textarea"
                    placeholder="Add accessibility needs or checkout notes..."
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    disabled={bookingPending}
                  />
                  <small>{notes.length}/500 characters</small>
                </div>

                <InlineError>{bookingError}</InlineError>

                <button
                  type="submit"
                  className="btn primary full"
                  disabled={bookingPending || !selectedSlot}
                >
                  {bookingPending ? (
                    <Spinner />
                  ) : (
                    <CalendarClock size={17} />
                  )}
                  Book appointment
                </button>
              </form>
            </section>
          </div>

          <section className="panel appt-list-panel">
            <PanelHeading
              icon={ListOrdered}
              title="My appointments"
              count={appointments.length}
              action={
                <div className="appt-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "upcoming"}
                    className={activeTab === "upcoming" ? "active" : ""}
                    onClick={() => setActiveTab("upcoming")}
                  >
                    Upcoming ({upcomingAppointments.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "previous"}
                    className={activeTab === "previous" ? "active" : ""}
                    onClick={() => setActiveTab("previous")}
                  >
                    Previous ({previousAppointments.length})
                  </button>
                </div>
              }
            />
            <div className="panel-body">
              {displayedAppointments.length === 0 ? (
                <EmptyState
                  icon={CalendarDays}
                  title={
                    activeTab === "upcoming"
                      ? "No upcoming appointments"
                      : "No previous appointments"
                  }
                >
                  {activeTab === "upcoming"
                    ? "Select an available time slot above to book your next visit."
                    : "Cancelled, expired, or completed appointments will appear here."}
                </EmptyState>
              ) : (
                <div className="appt-card-list">
                  {displayedAppointments.map((appt) => {
                    const slot = slotMap.get(appt.slot_id);
                    const counter = counterText(state.counters, appt.counter_id);
                    const token = appt.token_id
                      ? state.tokens.find((t) => t.id === appt.token_id)
                      : undefined;
                    const metrics = token
                      ? tokenMetrics(state, token, now)
                      : null;
                    const win = checkInWindowState(slot, now);
                    const isBusy = busyApptId === appt.id;
                    const rowError = actionErrors[appt.id];
                    const canModify =
                      appt.status === "BOOKED" || appt.status === "CONFIRMED";

                    return (
                      <article key={appt.id} className="appt-card">
                        <div className="appt-card-header">
                          <div>
                            <div className="appt-id-row">
                              <span className="micro-label">Appointment</span>
                              <code>{appt.id.slice(0, 8)}…</code>
                              <button
                                type="button"
                                className="appt-copy-btn"
                                title="Copy full appointment ID"
                                aria-label="Copy full appointment ID"
                                onClick={() => void handleCopyId(appt.id)}
                              >
                                {copiedId === appt.id ? (
                                  <Check size={12} />
                                ) : (
                                  <Copy size={12} />
                                )}
                              </button>
                            </div>
                            <h3>
                              {slot
                                ? `${formatFullDate(slot.start_time)} • ${formatSlotWindow(slot.start_time, slot.end_time)}`
                                : "Scheduled appointment"}
                            </h3>
                          </div>
                          <AppointmentStatusBadge status={appt.status} />
                        </div>

                        <div className="appt-card-details">
                          <span>
                            <Store size={14} />
                            {counter.title} • {counter.subtitle}
                          </span>
                          {slot && (
                            <span>
                              <CalendarDays size={14} />
                              {titleCase(slot.service_type)} service
                            </span>
                          )}
                          <span>
                            <Package size={14} />
                            {appt.product_count}{" "}
                            {appt.product_count === 1 ? "item" : "items"}
                          </span>
                          <span>
                            <ShieldCheck size={14} />
                            {formatPriorityLabel(appt.priority_category)}
                          </span>
                        </div>

                        {appt.notes && (
                          <p className="appt-card-notes">{appt.notes}</p>
                        )}

                        {token && metrics && (
                          <div className="appt-token-strip">
                            <div className="appt-token-main">
                              <Ticket size={16} />
                              <strong>{token.number}</strong>
                              <Status value={token.status} />
                            </div>
                            <div className="appt-token-stats">
                              <span>
                                Position:{" "}
                                <strong>
                                  {metrics.position
                                    ? ordinal(metrics.position)
                                    : "Finished"}
                                </strong>
                              </span>
                              <span>
                                Ahead: <strong>{metrics.ahead}</strong>
                              </span>
                              <span>
                                Wait:{" "}
                                <strong>
                                  {waitLabel(
                                    isActiveToken(token)
                                      ? metrics.wait
                                      : token.entryWait,
                                  )}
                                </strong>
                              </span>
                            </div>
                            <Link
                              className="text-link"
                              to={`/customer/token/${token.id}`}
                            >
                              View token
                              <ArrowRight size={13} />
                            </Link>
                          </div>
                        )}

                        {canModify && (
                          <div className="appt-card-footer">
                            <div className="appt-window-hint">
                              {win.state === "open" ? (
                                <span className="open">
                                  <CheckCircle2 size={14} />
                                  Check-in window is open now
                                </span>
                              ) : win.state === "early" && win.opensAt ? (
                                <span>
                                  <Clock3 size={14} />
                                  Check-in opens at {time(win.opensAt)} (30 min
                                  before start)
                                </span>
                              ) : win.state === "expired" ? (
                                <span className="expired">
                                  <XCircle size={14} />
                                  Check-in window has passed
                                </span>
                              ) : null}
                            </div>
                            <div className="appt-card-actions">
                              {win.state === "open" && (
                                <button
                                  type="button"
                                  className="btn primary"
                                  disabled={isBusy}
                                  onClick={() => void handleCheckIn(appt)}
                                >
                                  {isBusy ? (
                                    <Spinner />
                                  ) : (
                                    <CheckCircle2 size={15} />
                                  )}
                                  Check in
                                </button>
                              )}
                              <button
                                type="button"
                                className="btn secondary"
                                disabled={isBusy}
                                onClick={() => setRescheduleTarget(appt)}
                              >
                                <CalendarClock size={15} />
                                Reschedule
                              </button>
                              <button
                                type="button"
                                className="text-danger"
                                disabled={isBusy}
                                onClick={() => void handleCancel(appt)}
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        )}

                        {rowError && (
                          <div className="appt-row-error">
                            <InlineError>{rowError}</InlineError>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </>
      )}

      {rescheduleTarget && (
        <RescheduleModal
          appointment={rescheduleTarget}
          slots={slots}
          counters={state.counters}
          bookedSlotIds={activeBookedSlotIds}
          now={now}
          onClose={() => setRescheduleTarget(null)}
          onSaved={async () => {
            setRescheduleTarget(null);
            notify("Appointment updated.");
            await loadData(false);
          }}
        />
      )}
    </div>
  );
}

