import { useState } from "react";
import { ListOrdered, Pencil, Plus, QrCode, Store, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useAction, useApp } from "@/context/AppContext";
import {
  Field,
  InlineError,
  Modal,
  PageTitle,
  PanelHeading,
  Spinner,
  Status,
} from "@/components/ui";
import { counterSchema, counterService } from "@/services/counterService";
import { orderedQueue } from "@/services/predictionService";
import { CounterQR } from "@/features/counters/CounterQR";
import { CounterToggle } from "@/pages/staff/StaffPortal";
import { counterLabel, errorText } from "@/utils/format";
import type { Counter } from "@/types";

function CounterEditor({
  counter,
  onClose,
}: {
  counter?: Counter;
  onClose: () => void;
}) {
  const { state, notify, confirm } = useApp(),
    { run, pending } = useAction(),
    [error, setError] = useState("");
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<{ name: string }>({
    resolver: zodResolver(counterSchema),
    defaultValues: { name: counter?.name ?? "" },
  });
  const submit = handleSubmit(async (data) => {
    setError("");
    try {
      await counterService.save(data.name, counter?.id);
      notify(
        counter
          ? "Counter details saved."
          : "Counter created with a unique checkout QR.",
      );
      onClose();
    } catch (e) {
      setError(errorText(e));
    }
  });
  const remove = async () => {
    if (!counter) return;
    if (state.tokens.some((t) => t.counterId === counter.id)) {
      setError(
        orderedQueue(state, counter.id).length
          ? "This counter has an active queue. Do not remove it. Finish the existing visits, then pause the counter to retain its history."
          : "This counter has visit history. Pause it instead of removing its historical records.",
      );
      return;
    }
    if (
      await confirm({
        title: "Remove this empty counter?",
        body: `${counter.name} has no visits. Its QR code will no longer be valid.`,
        label: "Remove counter",
        danger: true,
      })
    ) {
      if (
        await run(
          () => counterService.remove(counter.id),
          "Empty counter removed.",
        )
      )
        onClose();
    }
  };
  return (
    <Modal
      title={
        counter ? `Manage ${counterLabel(counter.number)}` : "Add a counter"
      }
      onClose={onClose}
    >
      <form onSubmit={submit} noValidate>
        <div className="dialog-body form-stack">
          <p>
            {counter
              ? "Update the counter name or manage availability."
              : "Create an active checkout counter with a unique scannable code. Assign its staff member from the Staff page."}
          </p>
          <Field label="Counter name" error={errors.name?.message}>
            <input
              placeholder="e.g. Self-service Checkout"
              {...register("name")}
              autoFocus
            />
          </Field>
          <InlineError>{error}</InlineError>
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn secondary" onClick={onClose}>
            Close
          </button>
          <button className="btn primary" disabled={isSubmitting}>
            {isSubmitting ? <Spinner /> : null}
            {counter ? "Save changes" : "Create counter"}
          </button>
        </div>
      </form>
      {counter && (
        <div className="counter-admin-controls">
          <div>
            <strong>Counter availability</strong>
            <Status value={counter.status} />
          </div>
          <div className="inline-actions">
            <CounterToggle counter={counter} />
            <button
              className="btn danger-quiet"
              disabled={pending}
              onClick={remove}
            >
              <Trash2 size={14} />
              Remove
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
export function CountersPage() {
  const { state } = useApp(),
    [editing, setEditing] = useState<string | null>(null),
    [qr, setQR] = useState<string | null>(null);
  const qrCounter = state.counters.find((c) => c.id === qr);
  return (
    <>
      <PageTitle
        eyebrow="Admin workspace"
        title="Counter management"
        description="Manage your checkout counters, availability, and scannable QR codes."
        action={
          <button className="btn primary" onClick={() => setEditing("new")}>
            <Plus size={16} />
            Add counter
          </button>
        }
      />
      <section className="panel">
        <PanelHeading
          icon={Store}
          title="Checkout counters"
          count={state.counters.length}
        />
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Counter</th>
                <th>Assigned staff</th>
                <th>Queue</th>
                <th>Billing</th>
                <th>Next token</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {state.counters.map((c) => {
                const q = orderedQueue(state, c.id);
                return (
                  <tr key={c.id}>
                    <td>
                      <Link
                        className="token-link"
                        to={`/admin/monitor?counter=${c.id}`}
                      >
                        {c.name}
                      </Link>
                      <small>
                        {counterLabel(c.number)} / ID: {c.id.toUpperCase()}
                      </small>
                    </td>
                    <td>
                      {state.users.find((u) => u.id === c.staffId)?.name ??
                        "Unassigned"}
                    </td>
                    <td>
                      <Link
                        className="queue-count"
                        title="View queue"
                        to={`/admin/monitor?counter=${c.id}`}
                      >
                        <ListOrdered size={14} />
                        {q.length}
                      </Link>
                    </td>
                    <td>
                      {q.find((t) => t.status === "BILLING")?.number ?? "None"}
                    </td>
                    <td>
                      {q.find(
                        (t) => t.status === "WAITING" || t.status === "CALLED",
                      )?.number ?? "None"}
                    </td>
                    <td>
                      <Status value={c.status} />
                    </td>
                    <td>
                      <div className="row-actions">
                        <button
                          className="icon-button"
                          title="View counter QR"
                          aria-label={`QR code for ${c.name}`}
                          onClick={() => setQR(c.id)}
                        >
                          <QrCode size={17} />
                        </button>
                        <button
                          className="icon-button"
                          title="Manage counter"
                          aria-label={`Manage ${c.name}`}
                          onClick={() => setEditing(c.id)}
                        >
                          <Pencil size={16} />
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
      {editing && (
        <CounterEditor
          counter={state.counters.find((c) => c.id === editing)}
          onClose={() => setEditing(null)}
        />
      )}
      {qrCounter && (
        <CounterQR counter={qrCounter} onClose={() => setQR(null)} />
      )}
    </>
  );
}
