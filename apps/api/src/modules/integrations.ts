import { Router } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { config } from "../config";
import { prisma, num } from "../lib/prisma";
import { AppError, ah, conflict, notFound, ok, paged, pageArgs, pageQuery, parse } from "../lib/http";
import { requirePerm } from "../middleware/auth";
import { enqueue } from "../lib/jobs";
import { audit } from "../lib/audit";
import { IntegrationError, parseCsv, supplierQuote, toCsv, verifySignature, withRetry, withTimeout } from "../lib/adapters";

export const router = Router();
/** Public sandbox endpoints that imitate a supplier's own API (no auth by our JWT; uses API key). */
export const sandboxRouter = Router();
/** Webhooks: authenticated by HMAC signature, not JWT. */
export const webhookRouter = Router();

const SANDBOX_KEY = "sandbox-supplier-key";
sandboxRouter.post("/supplier/quote", ah(async (req, res) => {
  if (req.header("X-Api-Key") !== SANDBOX_KEY) throw new AppError(401, "INVALID_API_KEY", "Sandbox supplier API key required");
  const b = parse(z.object({ supplierCode: z.string(), sku: z.string(), qty: z.number().positive(), simulate: z.enum(["ok", "timeout", "error"]).default("ok") }), req.body);
  if (b.simulate === "error") throw new AppError(503, "SUPPLIER_UNAVAILABLE", "Sandbox supplier temporarily unavailable");
  if (b.simulate === "timeout") await new Promise((r) => setTimeout(r, 3000));
  const [s, i] = await Promise.all([prisma.supplier.findUnique({ where: { code: b.supplierCode } }), prisma.item.findUnique({ where: { sku: b.sku } })]);
  if (!s || !i) throw notFound("Supplier or SKU");
  ok(res, supplierQuote(s.code, i.sku, b.qty, s.leadTimeDays, num(i.standardCost)));
}));

/** Client adapter: calls the supplier API with timeout + retries (retry only transient failures). */
router.post("/supplier-quote", requirePerm("integration:use"), ah(async (req, res) => {
  const b = parse(z.object({ supplierId: z.string(), itemId: z.string(), qty: z.number().positive().max(1e7), simulate: z.enum(["ok", "timeout", "error"]).default("ok") }), req.body);
  const [s, i] = await Promise.all([prisma.supplier.findUnique({ where: { id: b.supplierId } }), prisma.item.findUnique({ where: { id: b.itemId } })]);
  if (!s || !i) throw notFound("Supplier or item");
  const base = process.env.SANDBOX_SUPPLIER_URL || `http://127.0.0.1:${req.socket.localPort}`;
  let attempts = 0;
  try {
    const quote = await withRetry(async () => {
      attempts++;
      const r = await withTimeout(fetch(`${base}/sandbox/supplier/quote`, { method: "POST", headers: { "Content-Type": "application/json", "X-Api-Key": SANDBOX_KEY }, body: JSON.stringify({ supplierCode: s.code, sku: i.sku, qty: b.qty, simulate: b.simulate }) }), 1500);
      if (r.status >= 500) throw new IntegrationError(`Supplier API ${r.status}`, true);
      if (!r.ok) throw new IntegrationError(`Supplier API ${r.status}`, false);
      return ((await r.json()) as any).data;
    }, 3, 100);
    ok(res, { quote, attempts, sandbox: true });
  } catch (e) {
    throw new AppError(502, "SUPPLIER_API_FAILED", `Supplier API failed after ${attempts} attempt(s): ${(e as Error).message}`);
  }
}));

/**
 * Supplier ASN webhook (advance shipping notice). HMAC-SHA256 signed; idempotent on (source, externalId):
 * a re-delivered event returns 200 with duplicate=true and does no further work.
 */
webhookRouter.post("/supplier-asn", ah(async (req, res) => {
  const raw = (req as any).rawBody as string | undefined;
  if (!raw || !verifySignature(config.SUPPLIER_WEBHOOK_SECRET, raw, req.header("X-Signature"))) throw new AppError(401, "INVALID_SIGNATURE", "Webhook signature verification failed");
  const b = parse(z.object({ eventId: z.string().min(3).max(100), poNumber: z.string(), shipDate: z.coerce.date(), expectedDelivery: z.coerce.date(), carrierRef: z.string().max(60).optional() }), req.body);
  const existing = await prisma.integrationEvent.findUnique({ where: { source_externalId: { source: "SUPPLIER_ASN", externalId: b.eventId } } });
  if (existing) return ok(res, { eventId: existing.id, duplicate: true, status: existing.status });
  try {
    const ev = await prisma.$transaction(async (tx) => {
      const ev = await tx.integrationEvent.create({ data: { source: "SUPPLIER_ASN", externalId: b.eventId, type: "ASN", payload: req.body } });
      await enqueue(tx, "PROCESS_ASN", { eventId: ev.id }, `asn:${ev.id}`);
      return ev;
    });
    ok(res, { eventId: ev.id, duplicate: false, status: ev.status }, 202);
  } catch (e: any) {
    if (e?.code === "P2002") return ok(res, { duplicate: true }); // concurrent duplicate delivery
    throw e;
  }
}));

router.get("/events", requirePerm("integration:use"), ah(async (req, res) => {
  const p = parse(pageQuery, req.query);
  const where: any = p.status ? { status: p.status } : {};
  const [rows, total] = await Promise.all([prisma.integrationEvent.findMany({ where, ...pageArgs(p, ["createdAt"]) }), prisma.integrationEvent.count({ where })]);
  paged(res, rows, total, p);
}));

/** Barcode / QR lookup: resolves a scanned code to a batch, item, bin or PO. */
router.get("/scan/:code", requirePerm("inventory:read"), ah(async (req, res) => {
  const c = req.params.code.trim().slice(0, 80);
  const [batch, item, bin, po] = await Promise.all([
    prisma.batch.findUnique({ where: { code: c }, include: { item: true } }),
    prisma.item.findUnique({ where: { sku: c } }),
    prisma.bin.findFirst({ where: { code: c }, include: { warehouse: true } }),
    prisma.purchaseOrder.findUnique({ where: { number: c } }),
  ]);
  if (batch) return ok(res, { type: "BATCH", record: batch });
  if (item) return ok(res, { type: "ITEM", record: item });
  if (bin) return ok(res, { type: "BIN", record: bin });
  if (po) return ok(res, { type: "PURCHASE_ORDER", record: po });
  throw notFound(`Code ${c}`);
}));

const itemRow = z.object({
  sku: z.string().regex(/^[A-Z0-9-]{3,30}$/, "SKU must be 3-30 chars A-Z, 0-9, -"),
  name: z.string().min(2).max(120),
  type: z.enum(["RAW", "COMPONENT", "FINISHED"]),
  unitCode: z.string().min(1),
  standardCost: z.coerce.number().nonnegative(),
  reorderPoint: z.coerce.number().nonnegative().default(0),
  safetyStock: z.coerce.number().nonnegative().default(0),
  leadTimeDays: z.coerce.number().int().min(0).default(0),
});

/** CSV item import with per-row validation report, in-file + existing duplicate detection, dry-run, and whole-file replay protection. */
router.post("/import/items", requirePerm("integration:use"), ah(async (req, res) => {
  const b = parse(z.object({ csv: z.string().min(1).max(1_000_000), dryRun: z.boolean().default(true) }), req.body);
  const rows = parseCsv(b.csv);
  if (rows.length < 2) throw new AppError(422, "EMPTY_CSV", "CSV must have a header row and at least one data row");
  const header = rows[0].map((h) => h.trim());
  const missing = ["sku", "name", "type", "unitCode", "standardCost"].filter((h) => !header.includes(h));
  if (missing.length) throw new AppError(422, "INVALID_HEADER", `Missing columns: ${missing.join(", ")}`);
  const units = new Set((await prisma.unit.findMany()).map((u) => u.code));
  const existing = new Set((await prisma.item.findMany({ select: { sku: true } })).map((i) => i.sku));
  const seen = new Set<string>();
  const errors: { row: number; sku?: string; errors: string[] }[] = [];
  const valid: z.infer<typeof itemRow>[] = [];
  rows.slice(1).forEach((r, idx) => {
    const rowNo = idx + 2;
    const obj = Object.fromEntries(header.map((h, i) => [h, (r[i] ?? "").trim()]));
    const p = itemRow.safeParse(obj);
    const errs: string[] = p.success ? [] : p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    if (p.success) {
      if (!units.has(p.data.unitCode)) errs.push(`unitCode: unknown unit ${p.data.unitCode}`);
      if (seen.has(p.data.sku)) errs.push("sku: duplicate within file");
      if (existing.has(p.data.sku)) errs.push("sku: already exists");
      seen.add(p.data.sku);
    }
    if (errs.length) errors.push({ row: rowNo, sku: obj.sku, errors: errs });
    else if (p.success) valid.push(p.data);
  });
  const hash = crypto.createHash("sha256").update(b.csv).digest("hex");
  const report = { totalRows: rows.length - 1, validRows: valid.length, invalidRows: errors.length, errors, fileHash: hash, dryRun: b.dryRun };
  if (b.dryRun) return ok(res, { ...report, imported: 0 });
  const dupFile = await prisma.integrationEvent.findUnique({ where: { source_externalId: { source: "CSV_ITEMS", externalId: hash } } });
  if (dupFile) throw conflict("DUPLICATE_IMPORT", "This exact file was already imported", { eventId: dupFile.id });
  await prisma.$transaction(async (tx) => {
    await tx.integrationEvent.create({ data: { source: "CSV_ITEMS", externalId: hash, type: "IMPORT", payload: report as any, status: errors.length ? "PARTIAL" : "PROCESSED" } });
    if (valid.length) await tx.item.createMany({ data: valid, skipDuplicates: true });
    await audit(tx, req, "CSV_IMPORT", "Item", hash.slice(0, 16), null, { imported: valid.length, invalid: errors.length });
  });
  ok(res, { ...report, imported: valid.length }, 201);
}));

router.get("/export/:entity", requirePerm("integration:use"), ah(async (req, res) => {
  parse(z.object({ entity: z.enum(["items", "stock", "purchase-orders"]) }), req.params);
  let csv = "";
  if (req.params.entity === "items") {
    const rows = await prisma.item.findMany({ orderBy: { sku: "asc" } });
    csv = toCsv(rows.map((r) => ({ ...r, standardCost: num(r.standardCost), reorderPoint: num(r.reorderPoint), safetyStock: num(r.safetyStock) })), ["sku", "name", "type", "unitCode", "standardCost", "reorderPoint", "safetyStock", "leadTimeDays"]);
  } else if (req.params.entity === "stock") {
    const rows = await prisma.stockBalance.findMany({ include: { item: true, warehouse: true } });
    csv = toCsv(rows.map((r) => ({ warehouse: r.warehouse.code, sku: r.item.sku, name: r.item.name, onHand: num(r.onHand), reserved: num(r.reserved), available: num(r.onHand) - num(r.reserved) })), ["warehouse", "sku", "name", "onHand", "reserved", "available"]);
  } else {
    const rows = await prisma.purchaseOrder.findMany({ include: { supplier: true }, orderBy: { createdAt: "desc" } });
    csv = toCsv(rows.map((r) => ({ number: r.number, supplier: r.supplier.name, status: r.status, total: num(r.total), expectedDate: r.expectedDate.toISOString().slice(0, 10) })), ["number", "supplier", "status", "total", "expectedDate"]);
  }
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${req.params.entity}.csv"`);
  res.send(csv);
}));
