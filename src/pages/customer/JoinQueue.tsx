import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Clock3,
  Info,
  ListOrdered,
  ScanLine,
  Store,
  Ticket,
  UserRound,
  UsersRound,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useAction, useApp } from "@/context/AppContext";
import {
  EmptyState,
  Field,
  InlineError,
  LiveLabel,
  PageTitle,
  PanelHeading,
  Spinner,
  Status,
} from "@/components/ui";
import {
  activeFor,
  joinSchema,
  queuePreview,
  queueService,
  scanService,
  type JoinInput,
} from "@/services/queueService";
import {
  counterLabel,
  date,
  errorText,
  ordinal,
  time,
  waitLabel,
} from "@/utils/format";

export function JoinQueuePage() {
  const { state, user, now, notify, confirm } = useApp(),
    navigate = useNavigate(),
    [error, setError] = useState("");
  const { pending, run } = useAction(),
    receipt = scanService.current(),
    existing = activeFor(state, user!.id);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<JoinInput>({
    resolver: zodResolver(joinSchema),
    defaultValues: { customerName: user!.name },
  });
  if (!receipt)
    return (
      <section className="panel">
        <EmptyState
          icon={ScanLine}
          title="Scan a counter first"
          action={
            <Link className="btn primary" to="/customer/scan">
              Open scanner
            </Link>
          }
        >
          A valid counter scan is needed to record your arrival. Scans are valid
          for 30 minutes.
        </EmptyState>
      </section>
    );
  const p = queuePreview(state, receipt.counterId, now);
  const submit = handleSubmit(async (data) => {
    setError("");
    try {
      const t = await queueService.generate(data);
      notify(`Token ${t.number} generated. Your place is saved.`);
      navigate(`/customer/token/${t.id}`, { replace: true });
    } catch (e) {
      setError(errorText(e));
    }
  });
  const cancel = async () => {
    if (
      existing &&
      (await confirm({
        title: "Release your current place?",
        body: `Cancel ${existing.number} to join this counter instead. Your new token is only created when you select Generate Token.`,
        label: "Cancel existing token",
        danger: true,
      }))
    )
      await run(
        () => queueService.transition(existing.id, "CANCELLED"),
        "Previous token cancelled. You can now join this queue.",
      );
  };
  return (
    <>
      <Link className="back-link" to="/customer/scan">
        <ArrowLeft size={15} />
        Back to scanner
      </Link>
      <PageTitle
        eyebrow="Smart checkout / Step 02"
        title="Join the queue"
        description="Review your counter and add a few details to generate your token."
      />
      {existing && (
        <div className="existing-notice">
          <Ticket size={23} />
          <div>
            <strong>You already have an active token</strong>
            <p>
              Finish or cancel {existing.number} before creating another token.
            </p>
            <div className="inline-actions">
              <Link className="text-link" to={`/customer/token/${existing.id}`}>
                View active token
                <ArrowRight size={13} />
              </Link>
              {existing.status !== "BILLING" && (
                <button
                  disabled={pending}
                  className="text-danger"
                  onClick={cancel}
                >
                  Cancel existing token
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      <div className="two-column">
        <section className="panel">
          <PanelHeading icon={UserRound} title="Customer details" />
          <form className="panel-body form-stack" onSubmit={submit} noValidate>
            <Field label="Customer name" error={errors.customerName?.message}>
              <input autoComplete="name" {...register("customerName")} />
            </Field>
            <Field
              label="Product count"
              error={errors.productCount?.message}
              hint="Count each item you plan to check out."
            >
              <input
                type="number"
                min="1"
                max="999"
                step="1"
                inputMode="numeric"
                placeholder="Number of products"
                {...register("productCount", { valueAsNumber: true })}
              />
            </Field>
            <Field
              label="Arrival time"
              hint="Recorded automatically by this browser when you scanned."
            >
              <input
                readOnly
                value={`${date(receipt.arrivalAt, true)} at ${time(receipt.arrivalAt)}`}
              />
            </Field>
            <InlineError>{error}</InlineError>
            {p.counter.status === "PAUSED" && (
              <div className="warning-note">
                This counter is paused. Return to the scanner and choose another
                counter.
              </div>
            )}
            <button
              className="btn primary full"
              disabled={
                isSubmitting || !!existing || p.counter.status === "PAUSED"
              }
            >
              {isSubmitting ? <Spinner /> : <Ticket size={17} />}Generate Token
            </button>
          </form>
        </section>
        <section className="panel queue-preview">
          <PanelHeading
            icon={Store}
            title="Your checkout counter"
            action={<Status value={p.counter.status} />}
          />
          <div className="panel-body">
            <span className="micro-label">
              {counterLabel(p.counter.number)}
            </span>
            <h2>{p.counter.name}</h2>
            <div className="preview-summary">
              <div>
                <UsersRound />
                <span>Current queue length</span>
                <strong>{p.length} customers</strong>
              </div>
              <div>
                <ListOrdered />
                <span>Estimated position</span>
                <strong>{ordinal(p.position)} in line</strong>
              </div>
              <div>
                <Clock3 />
                <span>Estimated wait</span>
                <strong>{waitLabel(p.wait)}</strong>
              </div>
            </div>
            <LiveLabel />
            <p className="disclosure">
              <Info size={15} />
              Position includes anyone currently billing. Position and AI wait
              estimates are rechecked when your token is generated.
            </p>
          </div>
        </section>
      </div>
    </>
  );
}
