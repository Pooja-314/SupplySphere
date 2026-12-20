export const inr = (n: number | null | undefined, digits = 0) =>
  n === null || n === undefined || Number.isNaN(n) ? "—" : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: digits }).format(n);
export const num = (n: number | null | undefined, digits = 2) =>
  n === null || n === undefined || Number.isNaN(n) ? "—" : new Intl.NumberFormat("en-IN", { maximumFractionDigits: digits }).format(n);
export const pct = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${num(n, 1)}%`);
export const date = (d: string | Date | null | undefined) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
export const dateTime = (d: string | Date | null | undefined) => (d ? new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
export const humanize = (s: string) => s.toLowerCase().replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/** Maps any status to a visual tone. Unknown statuses fall back to neutral. */
export function tone(status: string): "green" | "amber" | "red" | "blue" | "slate" | "violet" {
  if (/^(RECEIVED|COMPLETED|PASSED|RELEASED|DELIVERED|ACTIVE|RESOLVED|APPROVED|DONE|PROCESSED|DISPATCHED|OK)$/.test(status)) return "green";
  if (/^(PENDING|PENDING_APPROVAL|PARTIALLY_RECEIVED|PARTIALLY_DISPATCHED|ON_HOLD|INVESTIGATING|READY|PLANNED|MATERIALS_RESERVED|QUEUED|ON_PROBATION|MEDIUM|REWORK|PARTIAL)$/.test(status)) return "amber";
  if (/^(FAILED|REJECTED|CANCELLED|HOLD|SUSPENDED|DELAYED|CRITICAL|HIGH|OPEN|SCRAPPED|REORDER_NOW)$/.test(status)) return "red";
  if (/^(IN_PROGRESS|ACKNOWLEDGED|SHIPPED|RUNNING|RELEASED_WO)$/.test(status)) return "blue";
  if (/^(DRAFT|OBSOLETE|LOW|NONE)$/.test(status)) return "slate";
  return "violet";
}
