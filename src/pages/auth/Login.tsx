import { useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  Eye,
  EyeOff,
  FlaskConical,
  LockKeyhole,
  Mail,
  ShieldCheck,
  Store,
  UserRound,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { authService, DEMO_PASSWORD } from "@/services/authService";
import { useApp } from "@/context/AppContext";
import { Brand, Field, InlineError, Modal, Spinner } from "@/components/ui";
import { errorText, titleCase } from "@/utils/format";
import type { Role } from "@/types";

const schema = z.object({
  email: z.string().trim().email("Enter a valid demo email address."),
  password: z.string().min(1, "Enter the demo password."),
  remember: z.boolean(),
});
const roles: Role[] = ["customer", "staff", "admin"];
export function LoginPage() {
  const navigate = useNavigate(),
    { notify } = useApp(),
    [show, setShow] = useState(false),
    [google, setGoogle] = useState(false),
    [error, setError] = useState("");
  const {
    register,
    handleSubmit,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { email: "", password: "", remember: false },
  });
  const demo = (role: Role) => {
    authService.demo(role, getValues("remember"));
    setGoogle(false);
    notify(`Opened the ${role} demo workspace.`);
    navigate(`/${role}/dashboard`, { replace: true });
  };
  const submit = handleSubmit(async (data) => {
    setError("");
    try {
      const user = await authService.login(
        data.email,
        data.password,
        data.remember,
      );
      navigate(`/${user.role}/dashboard`, { replace: true });
    } catch (e) {
      setError(errorText(e));
    }
  });
  return (
    <main className="login-page">
      <div className="login-brand">
        <Brand />
        <span>
          <FlaskConical size={14} />
          Demo workspace
        </span>
      </div>
      <div className="login-layout">
        <section className="login-intro">
          <div className="eyebrow">
            <span />
            Intelligent queue management
          </div>
          <h1>
            Your time.
            <br />
            Your place in line.
          </h1>
          <p>
            A smoother checkout starts with IntelliQ. One workspace for
            customers, counter staff, and administrators.
          </p>
          <img
            src="/images/checkout-hero.webp"
            alt="IntelliQ checkout QR display"
          />
          <div className="login-local">
            <ShieldCheck size={17} />
            Local demonstration. No real account needed.
          </div>
        </section>
        <section className="login-form-area">
          <div className="eyebrow">
            <span />
            Welcome to IntelliQ
          </div>
          <h2>Sign in to your workspace</h2>
          <p className="muted">
            Use a development account to explore the demo.
          </p>
          <form onSubmit={submit} noValidate>
            <Field label="Email address" error={errors.email?.message}>
              <div className="input-icon">
                <Mail size={16} />
                <input
                  type="email"
                  autoComplete="username"
                  placeholder="customer@intelliq.demo"
                  {...register("email")}
                />
              </div>
            </Field>
            <Field label="Password" error={errors.password?.message}>
              <div className="input-icon">
                <LockKeyhole size={16} />
                <input
                  type={show ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="Enter demo password"
                  {...register("password")}
                />
                <button
                  type="button"
                  aria-label={show ? "Hide password" : "Show password"}
                  onClick={() => setShow(!show)}
                >
                  {show ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </Field>
            <label className="check-label">
              <input type="checkbox" {...register("remember")} />
              Remember me on this device
            </label>
            <InlineError>{error}</InlineError>
            <button className="btn primary full" disabled={isSubmitting}>
              {isSubmitting ? (
                <Spinner />
              ) : (
                <>
                  Sign in
                  <ArrowRight size={16} />
                </>
              )}
            </button>
          </form>
          <div className="or-divider">
            <span />
            or
            <span />
          </div>
          <button
            className="btn secondary full"
            onClick={() => setGoogle(true)}
          >
            <span className="google-g">G</span>Continue with Google{" "}
            <small>Demo</small>
          </button>
          <div className="demo-access">
            <h3>
              <FlaskConical size={16} />
              Quick demo access
            </h3>
            <p>Choose a role to enter its workspace.</p>
            <div className="role-shortcuts">
              {roles.map((role, i) => {
                const Icon = [UserRound, Store, ShieldCheck][i];
                return (
                  <button
                    className="btn secondary"
                    key={role}
                    onClick={() => demo(role)}
                  >
                    <Icon size={15} />
                    {titleCase(role)}
                  </button>
                );
              })}
            </div>
            <details>
              <summary>
                Development-only credentials
                <ChevronDown size={14} />
              </summary>
              <div>
                {roles.map((r) => (
                  <p key={r}>
                    <strong>{titleCase(r)}</strong>
                    <code>{r}@intelliq.demo</code>
                  </p>
                ))}
                <p>
                  <strong>Password</strong>
                  <code>{DEMO_PASSWORD}</code>
                </p>
                <small>
                  Public demo credentials only. Do not enter a real password.
                </small>
              </div>
            </details>
          </div>
        </section>
      </div>
      {google && (
        <Modal title="Google sign-in demo" onClose={() => setGoogle(false)}>
          <div className="dialog-body">
            <p>
              Google OAuth is not configured. This simulated flow opens the
              customer demo account without contacting Google or collecting
              Google credentials.
            </p>
          </div>
          <div className="dialog-actions">
            <button className="btn secondary" onClick={() => setGoogle(false)}>
              Go back
            </button>
            <button className="btn primary" onClick={() => demo("customer")}>
              Continue in demo
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}
