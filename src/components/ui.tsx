import {
  Children,
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowRight,
  CircleAlert,
  Inbox,
  LoaderCircle,
  X,
  type LucideIcon,
} from "lucide-react";
import { Link } from "react-router-dom";
import { titleCase } from "@/utils/format";

export function Brand({ small = false }: { small?: boolean }) {
  return (
    <span className={`brand ${small ? "brand-small" : ""}`}>
      <svg viewBox="0 0 38 40" fill="none" aria-hidden="true">
        <path d="M4 11.5 19 3l15 8.5-15 8.6z" fill="#6251e9" />
        <path d="m4 17.6 5.3-3 9.7 5.5 9.7-5.5 5.3 3L19 26.2z" fill="#5140da" />
        <path
          d="m4 23.8 5.3-3.1 9.7 5.5 9.7-5.5 5.3 3.1L19 32.4z"
          fill="#4134bb"
        />
        <path d="m23.2 31.1 5.4-3.1 5.8 3.4-5.4 3.1z" fill="#6251e9" />
      </svg>
      <span>
        Intelli<span className="brand-q">Q</span>
      </span>
    </span>
  );
}
export function Status({ value }: { value: string }) {
  return (
    <span className={`status status-${value.toLowerCase()}`}>
      <i />
      {titleCase(value)}
    </span>
  );
}
export function LiveLabel() {
  return (
    <span className="live-label">
      <i />
      Live updates
    </span>
  );
}
export function PageTitle({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="page-title">
      <div>
        {eyebrow && (
          <div className="eyebrow">
            <span />
            {eyebrow}
          </div>
        )}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {action && <div className="page-title-action">{action}</div>}
    </div>
  );
}
export function PanelHeading({
  icon: Icon,
  title,
  action,
  count,
}: {
  icon?: LucideIcon;
  title: string;
  action?: ReactNode;
  count?: number;
}) {
  return (
    <div className="panel-heading">
      <div className="heading-name">
        {Icon && <Icon size={19} strokeWidth={1.8} />}
        <h2>{title}</h2>
        {count !== undefined && <span className="count-badge">{count}</span>}
      </div>
      {action}
    </div>
  );
}
export function TextLink({
  to,
  children,
  arrow = true,
}: {
  to: string;
  children: ReactNode;
  arrow?: boolean;
}) {
  return (
    <Link className="text-link" to={to}>
      {children}
      {arrow && <ArrowRight size={14} />}
    </Link>
  );
}
export function EmptyState({
  icon: Icon = Inbox,
  title,
  children,
  action,
}: {
  icon?: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon">
        <Icon size={24} />
      </span>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}
export function InlineError({ children }: { children: ReactNode }) {
  return children ? (
    <div className="inline-error" role="alert">
      <CircleAlert size={17} />
      <span>{children}</span>
    </div>
  ) : null;
}
export function Spinner() {
  return <LoaderCircle size={17} className="spin" aria-label="Loading" />;
}
export function Modal({
  title,
  children,
  onClose,
  drawer = false,
  className = "",
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  drawer?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    labelId = useId();
  useEffect(() => {
    const dialog = ref.current!;
    const focused = document.activeElement as HTMLElement | null;
    dialog.showModal();
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      dialog.close();
      document.body.style.overflow = old;
      focused?.focus?.();
    };
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      className={`dialog ${drawer ? "drawer" : ""} ${className}`}
      aria-labelledby={labelId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) {
          const r = ref.current.getBoundingClientRect();
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            onClose();
        }
      }}
    >
      <div className="dialog-heading">
        <h2 id={labelId}>{title}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label="Close dialog"
          onClick={onClose}
        >
          <X size={19} />
        </button>
      </div>
      {children}
    </dialog>,
    document.body,
  );
}
export function Metric({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  hint?: string;
}) {
  return (
    <div className="metric">
      <div className="metric-label">
        <Icon size={16} />
        {label}
      </div>
      <strong>{value}</strong>
      {hint && <small>{hint}</small>}
    </div>
  );
}
export function Field({
  label,
  error,
  children,
  hint,
}: {
  label: string;
  error?: string;
  children: ReactNode;
  hint?: string;
}) {
  const id = useId();
  const bindControl = (nodes: ReactNode): ReactNode =>
    Children.map(nodes, (child) => {
      if (!isValidElement<Record<string, unknown>>(child)) return child;
      if (child.type === "input" || child.type === "select")
        return cloneElement(child, {
          id,
          "aria-invalid": Boolean(error),
          "aria-describedby": error || hint ? `${id}-description` : undefined,
        });
      return child.props.children
        ? cloneElement(
            child,
            {},
            bindControl(child.props.children as ReactNode),
          )
        : child;
    });
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {bindControl(children)}
      {(error || hint) && (
        <small
          id={`${id}-description`}
          className={error ? "field-error" : ""}
          role={error ? "alert" : undefined}
        >
          {error || hint}
        </small>
      )}
    </div>
  );
}
