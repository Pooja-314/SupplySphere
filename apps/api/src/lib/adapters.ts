import crypto from "node:crypto";

/**
 * SANDBOX integrations. No real carrier or supplier is contacted.
 * They model the real failure modes (timeouts, transient errors) so retry/idempotency can be tested.
 */

export class IntegrationError extends Error {
  constructor(message: string, public retryable: boolean) {
    super(message);
  }
}

export async function withRetry<T>(fn: () => Promise<T>, attempts = 3, baseMs = 50): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (e instanceof IntegrationError && !e.retryable) throw e;
      await new Promise((r) => setTimeout(r, baseMs * 2 ** i));
    }
  }
  throw last;
}

export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new IntegrationError(`Timed out after ${ms}ms`, true)), ms))]);
}

// ---- Shipping provider sandbox ("SandboxShip")
export const CARRIERS = ["SANDBOX-EXPRESS", "SANDBOX-FREIGHT", "SANDBOX-FAIL"] as const;
/** Deterministic tracking number per dispatch => calling twice never creates two shipments. */
export async function createShipment(input: { dispatchId: string; carrier: string; qty: number; destination: string }) {
  if (input.carrier === "SANDBOX-FAIL") throw new IntegrationError("Carrier rejected shipment (sandbox failure mode)", false);
  const trackingNumber = `SBX${crypto.createHash("sha1").update(input.dispatchId).digest("hex").slice(0, 10).toUpperCase()}`;
  return { provider: "SANDBOX", carrier: input.carrier, trackingNumber, labelUrl: null, estimatedDays: input.carrier === "SANDBOX-EXPRESS" ? 2 : 5 };
}
export function trackShipment(trackingNumber: string, shippedAt: Date | null, deliveredAt: Date | null) {
  const events = [{ at: shippedAt, status: "PICKED_UP" }, { at: shippedAt ? new Date(shippedAt.getTime() + 864e5) : null, status: "IN_TRANSIT" }];
  if (deliveredAt) events.push({ at: deliveredAt, status: "DELIVERED" });
  return { provider: "SANDBOX", trackingNumber, events: events.filter((e) => e.at) };
}

// ---- Supplier API sandbox: deterministic quotes, with an injectable transient failure.
export function supplierQuote(supplierCode: string, sku: string, qty: number, leadTimeDays: number, standardCost: number) {
  const h = parseInt(crypto.createHash("md5").update(supplierCode + sku).digest("hex").slice(0, 4), 16) / 0xffff; // 0..1
  const unitPrice = Math.round(standardCost * (0.92 + h * 0.16) * (qty >= 1000 ? 0.95 : 1) * 100) / 100;
  return { provider: "SANDBOX", supplierCode, sku, qty, unitPrice, currency: "INR", leadTimeDays: leadTimeDays + Math.round(h * 3), validUntil: new Date(Date.now() + 14 * 864e5).toISOString() };
}

export const sign = (secret: string, body: string) => crypto.createHmac("sha256", secret).update(body).digest("hex");
export function verifySignature(secret: string, body: string, signature: string | undefined) {
  if (!signature) return false;
  const expected = Buffer.from(sign(secret, body));
  const got = Buffer.from(signature);
  return expected.length === got.length && crypto.timingSafeEqual(expected, got);
}

// ---- CSV
/** RFC4180-style parser: quoted fields, escaped quotes, CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { f += '"'; i++; }
      else if (c === '"') q = false;
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(f); f = "";
      if (row.some((x) => x !== "")) rows.push(row);
      row = [];
    } else f += c;
  }
  row.push(f);
  if (row.some((x) => x !== "")) rows.push(row);
  return rows;
}
const esc = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  // Prefix formula-leading cells to prevent CSV injection in spreadsheet apps.
  const safe = /^[=+\-@]/.test(s) && isNaN(Number(s)) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export const toCsv = (rows: Record<string, unknown>[], cols: string[]) => [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
