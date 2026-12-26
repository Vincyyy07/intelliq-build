export const minute = 60_000;
export const time = (n: number) =>
  new Date(n).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
export const date = (n: number, year = false) =>
  new Date(n).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(year ? { year: "numeric" } : {}),
  });
export const longDate = (n: number) =>
  new Date(n).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
export const counterLabel = (n: number) =>
  `Counter ${String(n).padStart(2, "0")}`;
export const titleCase = (s: string) =>
  s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
export const priorityLabel = (code?: string) => {
  if (!code) return "Regular";
  const normalized = code.toUpperCase();
  const labels: Record<string, string> = {
    REGULAR: "Regular",
    SENIOR: "Senior Citizen",
    DIFFERENTLY_ABLED: "Differently Abled",
    EMERGENCY: "Emergency / Authorized",
  };
  return (
    labels[normalized] ??
    normalized
      .split("_")
      .map((part) => titleCase(part))
      .join(" ")
  );
};
export const initials = (s: string) =>
  s
    .split(" ")
    .map((w) => w[0])
    .slice(0, 2)
    .join("");
export const waitLabel = (n: number | null) =>
  n === null ? "Paused" : n === 0 ? "Ready now" : `${n} min`;
export const relative = (at: number, now = Date.now()) => {
  const m = Math.max(0, Math.floor((now - at) / minute));
  return m < 1
    ? "Just now"
    : m < 60
      ? `${m} min ago`
      : m < 1440
        ? `${Math.floor(m / 60)} hr ago`
        : `${Math.floor(m / 1440)}d ago`;
};
export const ordinal = (n: number) =>
  `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th"}`;
export const errorText = (err: unknown) =>
  err instanceof Error
    ? err.message
    : "Something went wrong. Please try again.";
export const uid = () =>
  typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
