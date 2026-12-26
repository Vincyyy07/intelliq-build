import { useState } from "react";
import {
  ArrowRight,
  Eye,
  EyeOff,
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
import { authService } from "@/services/authService";
import { useApp } from "@/context/AppContext";
import { Brand, Field, InlineError, Spinner } from "@/components/ui";
import { errorText, titleCase } from "@/utils/format";
import type { Role } from "@/types";

const schema = z.object({
  name: z.string().trim().optional(),
  email: z.string().trim().email("Enter a valid email address."),
  password: z.string().min(1, "Enter your password."),
  remember: z.boolean(),
});

const roles: Role[] = ["customer", "staff", "admin"];

export function LoginPage() {
  const navigate = useNavigate(),
    { notify } = useApp(),
    [mode, setMode] = useState<"login" | "register">("login"),
    [show, setShow] = useState(false),
    [error, setError] = useState("");
  const {
    register,
    handleSubmit,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { name: "", email: "", password: "", remember: false },
  });

  const quickLogin = async (role: Role) => {
    setError("");
    try {
      await authService.quickLogin(role, getValues("remember"));
      notify(`Signed in to the ${role} workspace.`);
      navigate(`/${role}/dashboard`, { replace: true });
    } catch (e) {
      setError(errorText(e));
    }
  };

  const submit = handleSubmit(async (data) => {
    setError("");
    try {
      const user =
        mode === "register"
          ? await authService.register(
              data.name?.trim() || data.email.split("@")[0],
              data.email,
              data.password,
              data.remember,
            )
          : await authService.login(data.email, data.password, data.remember);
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
          <ShieldCheck size={14} />
          Live workspace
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
            A smoother checkout starts with IntelliQ. One synchronized workspace
            for customers, counter staff, and administrators.
          </p>
          <img
            src="/images/checkout-hero.webp"
            alt="IntelliQ checkout QR display"
          />
          <div className="login-local">
            <ShieldCheck size={17} />
            AI wait predictions with real-time queue synchronization.
          </div>
        </section>
        <section className="login-form-area">
          <div className="eyebrow">
            <span />
            Welcome to IntelliQ
          </div>
          <h2>
            {mode === "register"
              ? "Create your customer account"
              : "Sign in to your workspace"}
          </h2>
          <p className="muted">
            {mode === "register"
              ? "Register to generate queue tokens, book slots, and track live ETAs."
              : "Enter your credentials to access your IntelliQ portal."}
          </p>
          <form onSubmit={submit} noValidate>
            {mode === "register" && (
              <Field label="Full name" error={errors.name?.message}>
                <div className="input-icon">
                  <UserRound size={16} />
                  <input
                    type="text"
                    autoComplete="name"
                    placeholder="Alex Morgan"
                    {...register("name")}
                  />
                </div>
              </Field>
            )}
            <Field label="Email address" error={errors.email?.message}>
              <div className="input-icon">
                <Mail size={16} />
                <input
                  type="email"
                  autoComplete="username"
                  placeholder="you@example.com"
                  {...register("email")}
                />
              </div>
            </Field>
            <Field label="Password" error={errors.password?.message}>
              <div className="input-icon">
                <LockKeyhole size={16} />
                <input
                  type={show ? "text" : "password"}
                  autoComplete={
                    mode === "register" ? "new-password" : "current-password"
                  }
                  placeholder="Enter your password"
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
                  {mode === "register" ? "Create account" : "Sign in"}
                  <ArrowRight size={16} />
                </>
              )}
            </button>
          </form>
          <button
            type="button"
            className="btn secondary full"
            style={{ marginTop: "0.75rem" }}
            onClick={() => {
              setError("");
              setMode(mode === "login" ? "register" : "login");
            }}
          >
            {mode === "login"
              ? "New customer? Create an account"
              : "Already have an account? Sign in"}
          </button>
          <div className="demo-access">
            <h3>
              <ShieldCheck size={16} />
              Quick role access
            </h3>
            <p>Choose a role to sign in directly to its workspace.</p>
            <div className="role-shortcuts">
              {roles.map((role, i) => {
                const Icon = [UserRound, Store, ShieldCheck][i];
                return (
                  <button
                    type="button"
                    className="btn secondary"
                    key={role}
                    onClick={() => quickLogin(role)}
                  >
                    <Icon size={15} />
                    {titleCase(role)}
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
