export const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";
export const ANALYTICS_URL = process.env.NEXT_PUBLIC_ANALYTICS_URL || "http://localhost:8000/api/v1";

export interface User { id: string; email: string; name: string; role: string; supplierId: string | null; permissions: string[] }
export interface Paged<T> { data: T[]; meta: { page: number; pageSize: number; total: number; totalPages: number } }
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}

// Access token lives in memory only; the rotating refresh token is persisted so a reload keeps the session.
// Trade-off documented in SECURITY.md (cross-site static hosting makes httpOnly cookies unreliable on free tiers).
let accessToken: string | null = null;
const RT_KEY = "ss.refresh";
const USER_KEY = "ss.user";
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
};

export const session = {
  user(): User | null { const u = store.get(USER_KEY); return u ? (JSON.parse(u) as User) : null; },
  set(d: { accessToken: string; refreshToken: string; user: User }) { accessToken = d.accessToken; store.set(RT_KEY, d.refreshToken); store.set(USER_KEY, JSON.stringify(d.user)); },
  clear() { accessToken = null; store.set(RT_KEY, null); store.set(USER_KEY, null); },
  hasRefresh: () => !!store.get(RT_KEY),
  can(p: string) { return !!session.user()?.permissions.includes(p); },
};

let refreshing: Promise<boolean> | null = null;
async function refresh(): Promise<boolean> {
  const rt = store.get(RT_KEY);
  if (!rt) return false;
  refreshing ??= fetch(`${API_URL}/auth/refresh`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refreshToken: rt }) })
    .then(async (r) => { if (!r.ok) { session.clear(); return false; } session.set((await r.json()).data); return true; })
    .catch(() => false)
    .finally(() => { refreshing = null; });
  return refreshing;
}

export async function request<T = any>(path: string, init: RequestInit & { base?: string; raw?: boolean } = {}, retried = false): Promise<T> {
  if (!accessToken && !retried && session.hasRefresh() && !path.startsWith("/auth/")) await refresh();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  let res: Response;
  try {
    res = await fetch(`${init.base ?? API_URL}${path}`, { ...init, headers });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "Cannot reach the server. Check your connection or try again shortly (free-tier services may be waking up).");
  }
  if (res.status === 401 && !retried && !path.startsWith("/auth/login")) {
    if (await refresh()) return request<T>(path, init, true);
    // Plain module (no router available): hard redirect to the login page once the session cannot be refreshed.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    if (typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) window.location.href = "/login/";
  }
  if (init.raw) { if (!res.ok) throw new ApiError(res.status, "ERROR", res.statusText); return res as unknown as T; }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? "ERROR", body?.error?.message ?? `Request failed (${res.status})`, body?.error?.details);
  return body as T;
}

export const api = {
  get: <T = any>(p: string) => request<T>(p),
  post: <T = any>(p: string, body?: unknown, headers?: Record<string, string>) => request<T>(p, { method: "POST", body: JSON.stringify(body ?? {}), headers }),
  patch: <T = any>(p: string, body: unknown) => request<T>(p, { method: "PATCH", body: JSON.stringify(body) }),
  analytics: <T = any>(p: string) => request<T>(p, { base: ANALYTICS_URL }),
  analyticsPost: <T = any>(p: string, body: unknown) => request<T>(p, { base: ANALYTICS_URL, method: "POST", body: JSON.stringify(body) }),
};

export async function login(email: string, password: string) {
  const r = await request<{ data: { accessToken: string; refreshToken: string; user: User } }>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
  session.set(r.data);
  return r.data.user;
}
export async function logout() {
  const rt = store.get(RT_KEY);
  if (rt) await request("/auth/logout", { method: "POST", body: JSON.stringify({ refreshToken: rt }) }).catch(() => undefined);
  session.clear();
}

export const qs = (o: Record<string, string | number | boolean | undefined | null>) =>
  Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&");
