const ACCESS_TOKEN_KEY = "intelliq.access_token";
const REMEMBER_TOKEN_KEY = "intelliq.remember_token";

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || "http://localhost:8000"
).replace(/\/$/, "");

export const WS_BASE_URL = API_BASE_URL.replace(/^http/i, "ws");

export function getAccessToken(): string | null {
  return (
    sessionStorage.getItem(ACCESS_TOKEN_KEY) ||
    localStorage.getItem(REMEMBER_TOKEN_KEY)
  );
}

export function setAccessToken(token: string, remember: boolean): void {
  sessionStorage.setItem(ACCESS_TOKEN_KEY, token);
  if (remember) {
    localStorage.setItem(REMEMBER_TOKEN_KEY, token);
  } else {
    localStorage.removeItem(REMEMBER_TOKEN_KEY);
  }
}

export function clearAccessToken(): void {
  sessionStorage.removeItem(ACCESS_TOKEN_KEY);
  localStorage.removeItem(REMEMBER_TOKEN_KEY);
  sessionStorage.removeItem("intelliq.scan");
}

let onUnauthorizedHandler: (() => void) | null = null;
export function registerUnauthorizedHandler(fn: () => void): void {
  onUnauthorizedHandler = fn;
}

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const token = getAccessToken();
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body && !(init.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers,
  });

  if (response.status === 401) {
    clearAccessToken();
    onUnauthorizedHandler?.();
  }

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    const detail =
      typeof data === "object" && data !== null && "detail" in data
        ? String((data as { detail: unknown }).detail)
        : `Request failed (${response.status})`;
    throw new Error(detail);
  }

  return data as T;
}
