import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clock3,
  Info,
  ListOrdered,
  Lock,
  RefreshCw,
  ScanLine,
  ShieldCheck,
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
  type PriorityOption,
} from "@/services/queueService";
import {
  counterLabel,
  date,
  errorText,
  ordinal,
  time,
  waitLabel,
} from "@/utils/format";

const CATEGORY_DESCRIPTIONS: Record<string, string> = {
  REGULAR:
    "Standard queue entry ordered by arrival time with automatic anti-starvation aging.",
  SENIOR:
    "Priority lane for senior citizens so older shoppers spend less time standing in line.",
  DIFFERENTLY_ABLED:
    "Priority assistance queue for customers requiring accessibility accommodation.",
  EMERGENCY:
    "Restricted urgent priority reserved for authorized emergencies verified by staff.",
};

function categoryDescription(option: PriorityOption): string {
  return (
    CATEGORY_DESCRIPTIONS[option.code.toUpperCase()] ??
    (option.requires_verification
      ? "Restricted priority category requiring verification on your customer profile."
      : "Priority queue category configured by store administrators.")
  );
}

export function JoinQueuePage() {
  const { state, user, now, notify, confirm } = useApp(),
    navigate = useNavigate(),
    [error, setError] = useState("");
  const { pending, run } = useAction(),
    receipt = scanService.current(),
    existing = activeFor(state, user!.id);

  const [priorityOptions, setPriorityOptions] = useState<PriorityOption[]>([]);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsError, setOptionsError] = useState("");

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<JoinInput>({
    resolver: zodResolver(joinSchema),
    defaultValues: { customerName: user!.name, priorityCategory: "REGULAR" },
  });

  const selectedCategory = (watch("priorityCategory") ?? "REGULAR").toUpperCase();

  const loadPriorityOptions = useCallback(async () => {
    setOptionsLoading(true);
    setOptionsError("");
    try {
      const opts = await queueService.priorityOptions();
      setPriorityOptions(opts);
      if (opts.length > 0) {
        const regular = opts.find(
          (o) => o.code.toUpperCase() === "REGULAR" && o.is_eligible,
        );
        const firstEligible = opts.find((o) => o.is_eligible);
        const fallback = regular ?? firstEligible;
        if (fallback) {
          setValue("priorityCategory", fallback.code, {
            shouldValidate: false,
          });
        }
      }
    } catch (e) {
      setOptionsError(errorText(e));
    } finally {
      setOptionsLoading(false);
    }
  }, [setValue]);

  useEffect(() => {
    void loadPriorityOptions();
  }, [loadPriorityOptions]);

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
  const selectedOption = priorityOptions.find(
    (o) => o.code.toUpperCase() === selectedCategory,
  );
  const invalidSelection =
    priorityOptions.length > 0 &&
    (!selectedOption || !selectedOption.is_eligible);

  const submit = handleSubmit(async (data) => {
    setError("");
    const chosenCode = (data.priorityCategory ?? "REGULAR").toUpperCase();
    if (priorityOptions.length > 0) {
      const match = priorityOptions.find(
        (o) => o.code.toUpperCase() === chosenCode,
      );
      if (!match) {
        setError("Selected priority category is not valid. Please choose an active category.");
        return;
      }
      if (!match.is_eligible) {
        setError(
          match.ineligible_reason ??
            `${match.name} requires verification before it can be selected.`,
        );
        return;
      }
    }
    try {
      const t = await queueService.generate({
        ...data,
        priorityCategory: chosenCode,
      });
      notify(
        `Token ${t.number} generated (${selectedOption?.name ?? "Regular"}). Your place is saved.`,
      );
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
        description="Review your counter, choose an eligible priority category, and generate your token."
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

            <div className="priority-section">
              <div className="priority-section-head">
                <span className="field-label">
                  <ShieldCheck size={15} />
                  Priority category
                </span>
                {optionsError && (
                  <button
                    type="button"
                    className="priority-retry"
                    onClick={() => void loadPriorityOptions()}
                  >
                    <RefreshCw size={12} /> Retry
                  </button>
                )}
              </div>

              {optionsLoading ? (
                <div className="priority-loading">
                  <Spinner /> Loading priority rules from server...
                </div>
              ) : optionsError ? (
                <InlineError>
                  Could not load priority categories: {optionsError}
                </InlineError>
              ) : priorityOptions.length === 0 ? (
                <p className="priority-empty">
                  No custom priority rules are configured. You will join under
                  the standard Regular queue.
                </p>
              ) : (
                <div
                  className="priority-grid"
                  role="radiogroup"
                  aria-label="Select priority category"
                >
                  {priorityOptions.map((option) => {
                    const isSelected =
                      selectedCategory === option.code.toUpperCase();
                    const locked = !option.is_eligible;
                    return (
                      <button
                        key={option.code}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        disabled={locked || isSubmitting}
                        className={`priority-card ${isSelected ? "selected" : ""} ${locked ? "locked" : ""}`}
                        onClick={() => {
                          if (!locked) {
                            setValue("priorityCategory", option.code, {
                              shouldValidate: true,
                            });
                            setError("");
                          }
                        }}
                      >
                        <div className="priority-card-top">
                          <strong>{option.name}</strong>
                          {locked ? (
                            <span className="priority-lock-tag">
                              <Lock size={11} /> Restricted
                            </span>
                          ) : option.requires_verification ? (
                            <span className="priority-verified-tag">
                              <Check size={11} /> Authorized
                            </span>
                          ) : option.weight > 0 ? (
                            <span className="priority-weight-tag">
                              +{option.weight} priority
                            </span>
                          ) : (
                            <span className="priority-standard-tag">
                              Standard
                            </span>
                          )}
                        </div>
                        <p>{categoryDescription(option)}</p>
                        <div className="priority-card-foot">
                          <small>
                            Aging: +{option.aging_boost} every{" "}
                            {option.aging_minutes} min waited
                          </small>
                          {locked && option.ineligible_reason && (
                            <small className="priority-reason">
                              {option.ineligible_reason}
                            </small>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
              <input type="hidden" {...register("priorityCategory")} />
            </div>

            <InlineError>{error}</InlineError>
            {existing && (
              <div className="warning-note">
                You already have active token <strong>{existing.number}</strong>.
                Finish or cancel it above to generate a new token.
              </div>
            )}
            {!existing && p.counter.status === "PAUSED" && (
              <div className="warning-note">
                This counter is paused. Return to the scanner and choose another
                counter.
              </div>
            )}
            {!existing && p.counter.status === "ACTIVE" && invalidSelection && (
              <div className="warning-note">
                Select an eligible priority category above to enable token
                generation.
              </div>
            )}
            <button
              className="btn primary full"
              disabled={
                isSubmitting ||
                !!existing ||
                p.counter.status === "PAUSED" ||
                optionsLoading ||
                invalidSelection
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
                <strong>
                  {selectedOption && selectedOption.weight > 0
                    ? "Priority-adjusted"
                    : `${ordinal(p.position)} in line`}
                </strong>
              </div>
              <div>
                <Clock3 />
                <span>Estimated wait</span>
                <strong>{waitLabel(p.wait)}</strong>
              </div>
              <div>
                <ShieldCheck />
                <span>Selected category</span>
                <strong>{selectedOption?.name ?? "Regular"}</strong>
              </div>
            </div>
            <LiveLabel />
            <p className="disclosure">
              <Info size={15} />
              Queue order uses server-enforced priority rules and anti-starvation
              aging (+5 points every 10 min waited). Final position and AI wait
              estimates are calculated when your token is generated.
            </p>
          </div>
        </section>
      </div>
    </>
  );
}
