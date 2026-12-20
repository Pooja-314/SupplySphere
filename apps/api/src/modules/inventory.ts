import { Router } from "express";
import { z } from "zod";
import { prisma, num } from "../lib/prisma";
import { ah, badRequest, conflict, forbidden, notFound, ok, paged, pageArgs, pageQuery, parse } from "../lib/http";
import { assertWarehouse, requirePerm, warehouseFilter } from "../middleware/auth";
import { postLedger, reconciliation, reverseLedger } from "../lib/inventory";
import { audit } from "../lib/audit";
import { convertWith, loadConversions } from "../lib/units";

export const router = Router();

// ---- Items & units
router.get("/items", requirePerm("inventory:read"), ah(async (req, res) => {
  const p = parse(pageQuery.extend({ type: z.enum(["RAW", "COMPONENT", "FINISHED"]).optional() }), req.query);
  const where: any = { ...(p.type ? { type: p.type } : {}), ...(p.q ? { OR: [{ name: { contains: p.q, mode: "insensitive" } }, { sku: { contains: p.q, mode: "insensitive" } }] } : {}) };
  const [rows, total] = await Promise.all([
    prisma.item.findMany({ where, ...pageArgs(p, ["sku", "name", "standardCost"], "sku"), include: { balances: { where: { warehouse: { isSandbox: false } } } } }),
    prisma.item.count({ where }),
  ]);
  paged(res, rows.map(({ balances, ...i }) => {
    const onHand = balances.reduce((s, b) => s + num(b.onHand), 0);
    const reserved = balances.reduce((s, b) => s + num(b.reserved), 0);
    return { ...i, onHand, reserved, available: onHand - reserved, lowStock: onHand <= num(i.reorderPoint) };
  }), total, p);
}));

router.post("/items", requirePerm("bom:write"), ah(async (req, res) => {
  const b = parse(z.object({
    sku: z.string().regex(/^[A-Z0-9-]{3,30}$/), name: z.string().min(2).max(120), type: z.enum(["RAW", "COMPONENT", "FINISHED"]), unitCode: z.string(),
    standardCost: z.number().nonnegative(), reorderPoint: z.number().nonnegative().default(0), safetyStock: z.number().nonnegative().default(0), leadTimeDays: z.number().int().min(0).default(0), preferredSupplierId: z.string().optional(),
  }), req.body);
  if (!(await prisma.unit.findUnique({ where: { code: b.unitCode } }))) throw badRequest("Unknown unit");
  const item = await prisma.item.create({ data: b });
  await audit(prisma, req, "ITEM_CREATED", "Item", item.id, null, item);
  ok(res, item, 201);
}));

router.get("/units", requirePerm("inventory:read"), ah(async (_req, res) => ok(res, { units: await prisma.unit.findMany(), conversions: await prisma.unitConversion.findMany() })));
router.get("/units/convert", requirePerm("inventory:read"), ah(async (req, res) => {
  const q = parse(z.object({ qty: z.coerce.number(), from: z.string(), to: z.string() }), req.query);
  ok(res, { ...q, result: convertWith(await loadConversions(), q.qty, q.from, q.to) });
}));

// ---- Warehouses & bins
router.get("/warehouses", requirePerm("inventory:read"), ah(async (req, res) => {
  const wf = warehouseFilter(req.user!);
  const whs = await prisma.warehouse.findMany({ where: wf ? { id: wf } : {}, orderBy: { code: "asc" }, include: { plant: true, bins: { orderBy: { code: "asc" } } } });
  const vals = await prisma.$queryRaw<{ warehouseId: string; value: number; skus: number; units: number }[]>`
    SELECT b."warehouseId", SUM(b."onHand" * i."standardCost")::float AS value, COUNT(*) FILTER (WHERE b."onHand" > 0)::int AS skus, SUM(b."onHand")::float AS units
    FROM "StockBalance" b JOIN "Item" i ON i.id = b."itemId" GROUP BY b."warehouseId"`;
  ok(res, whs.map((w) => ({ ...w, valuation: vals.find((v) => v.warehouseId === w.id) ?? { value: 0, skus: 0, units: 0 } })));
}));

router.post("/warehouses/:id/bins", requirePerm("inventory:write"), ah(async (req, res) => {
  assertWarehouse(req.user!, req.params.id);
  const b = parse(z.object({ code: z.string().regex(/^[A-Z0-9-]{2,20}$/), zone: z.string().min(1).max(30) }), req.body);
  ok(res, await prisma.bin.create({ data: { ...b, warehouseId: req.params.id } }), 201);
}));

// ---- Balances
router.get("/stock", requirePerm("inventory:read"), ah(async (req, res) => {
  const p = parse(pageQuery.extend({ warehouseId: z.string().optional(), lowStock: z.enum(["true", "false"]).optional() }), req.query);
  const wf = warehouseFilter(req.user!);
  if (p.warehouseId && wf && !wf.in.includes(p.warehouseId)) throw forbidden("You are not assigned to this warehouse");
  const where: any = { ...(p.warehouseId ? { warehouseId: p.warehouseId } : wf ? { warehouseId: wf } : {}), ...(p.q ? { item: { OR: [{ name: { contains: p.q, mode: "insensitive" } }, { sku: { contains: p.q, mode: "insensitive" } }] } } : {}) };
  const rows = await prisma.stockBalance.findMany({ where, include: { item: true, warehouse: { select: { code: true, name: true, isSandbox: true } } }, orderBy: [{ warehouseId: "asc" }, { itemId: "asc" }] });
  let data = rows.map((b) => ({ itemId: b.itemId, warehouseId: b.warehouseId, sku: b.item.sku, name: b.item.name, type: b.item.type, unit: b.item.unitCode, warehouse: b.warehouse.code, sandbox: b.warehouse.isSandbox, onHand: num(b.onHand), reserved: num(b.reserved), available: num(b.onHand) - num(b.reserved), reorderPoint: num(b.item.reorderPoint), value: num(b.onHand) * num(b.item.standardCost) }));
  if (p.lowStock === "true") data = data.filter((d) => d.onHand <= d.reorderPoint);
  paged(res, data.slice((p.page - 1) * p.pageSize, p.page * p.pageSize), data.length, p);
}));

// ---- Ledger (read-only; corrections are reversals)
router.get("/ledger", requirePerm("inventory:read"), ah(async (req, res) => {
  const p = parse(pageQuery.extend({ itemId: z.string().optional(), warehouseId: z.string().optional(), type: z.string().optional(), batchId: z.string().optional() }), req.query);
  const wf = warehouseFilter(req.user!);
  const where: any = { ...(p.itemId ? { itemId: p.itemId } : {}), ...(p.type ? { type: p.type } : {}), ...(p.batchId ? { batchId: p.batchId } : {}), ...(p.warehouseId ? { warehouseId: p.warehouseId } : wf ? { warehouseId: wf } : {}) };
  if (p.warehouseId && wf && !wf.in.includes(p.warehouseId)) throw forbidden("You are not assigned to this warehouse");
  const [rows, total] = await Promise.all([
    prisma.stockLedger.findMany({ where, skip: (p.page - 1) * p.pageSize, take: p.pageSize, orderBy: { id: p.order }, include: { item: { select: { sku: true, name: true } }, warehouse: { select: { code: true } } } }),
    prisma.stockLedger.count({ where }),
  ]);
  paged(res, rows, total, p);
}));

router.post("/ledger/:id/reverse", requirePerm("adjustment:approve"), ah(async (req, res) => {
  const { note } = parse(z.object({ note: z.string().min(5).max(300) }), req.body);
  const row = await prisma.$transaction(async (tx) => {
    const r = await reverseLedger(tx, BigInt(req.params.id), req.user!.id, note);
    await audit(tx, req, "LEDGER_REVERSED", "StockLedger", req.params.id, null, r);
    return r;
  });
  ok(res, row, 201);
}));

// ---- Transfers
router.post("/transfers", requirePerm("inventory:write"), ah(async (req, res) => {
  const b = parse(z.object({ itemId: z.string(), fromWarehouseId: z.string(), toWarehouseId: z.string(), qty: z.number().positive().max(1e7), batchId: z.string().optional() }), req.body);
  if (b.fromWarehouseId === b.toWarehouseId) throw badRequest("Source and destination must differ");
  assertWarehouse(req.user!, b.fromWarehouseId);
  assertWarehouse(req.user!, b.toWarehouseId);
  const t = await prisma.$transaction(async (tx) => {
    const t = await tx.stockTransfer.create({ data: { ...b, createdById: req.user!.id } });
    await postLedger(tx, { itemId: b.itemId, warehouseId: b.fromWarehouseId, qty: -b.qty, type: "TRANSFER_OUT", refType: "StockTransfer", refId: t.id, batchId: b.batchId, userId: req.user!.id });
    await postLedger(tx, { itemId: b.itemId, warehouseId: b.toWarehouseId, qty: b.qty, type: "TRANSFER_IN", refType: "StockTransfer", refId: t.id, batchId: b.batchId, userId: req.user!.id });
    await audit(tx, req, "STOCK_TRANSFERRED", "StockTransfer", t.id, null, t);
    return t;
  });
  ok(res, t, 201);
}));

// ---- Adjustments: maker-checker. Created PENDING, posted to the ledger only on approval by another user.
router.get("/adjustments", requirePerm("inventory:read"), ah(async (req, res) => {
  const p = parse(pageQuery, req.query);
  const wf = warehouseFilter(req.user!);
  const where: any = { ...(p.status ? { status: p.status } : {}), ...(wf ? { warehouseId: wf } : {}) };
  const [rows, total] = await Promise.all([prisma.stockAdjustment.findMany({ where, ...pageArgs(p, ["createdAt"]) }), prisma.stockAdjustment.count({ where })]);
  const items = await prisma.item.findMany({ where: { id: { in: rows.map((r) => r.itemId) } }, select: { id: true, sku: true, name: true } });
  paged(res, rows.map((r) => ({ ...r, item: items.find((i) => i.id === r.itemId) })), total, p);
}));

router.post("/adjustments", requirePerm("adjustment:create"), ah(async (req, res) => {
  const b = parse(z.object({ itemId: z.string(), warehouseId: z.string(), qty: z.number().refine((n) => n !== 0, "qty cannot be 0"), reason: z.string().min(5).max(300) }), req.body);
  assertWarehouse(req.user!, b.warehouseId);
  if (!(await prisma.item.findUnique({ where: { id: b.itemId } }))) throw notFound("Item");
  const a = await prisma.stockAdjustment.create({ data: { ...b, createdById: req.user!.id } });
  await audit(prisma, req, "ADJUSTMENT_REQUESTED", "StockAdjustment", a.id, null, a);
  ok(res, a, 201);
}));

router.post("/adjustments/:id/:decision(approve|reject)", requirePerm("adjustment:approve"), ah(async (req, res) => {
  const out = await prisma.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "StockAdjustment" WHERE id = ${req.params.id} FOR UPDATE`;
    if (!locked) throw notFound("Adjustment");
    const a = await tx.stockAdjustment.findUniqueOrThrow({ where: { id: req.params.id } });
    if (a.status !== "PENDING") throw conflict("ALREADY_DECIDED", `Adjustment already ${a.status}`);
    if (a.createdById === req.user!.id) throw forbidden("Segregation of duties: you cannot approve your own adjustment");
    const approve = req.params.decision === "approve";
    if (approve) await postLedger(tx, { itemId: a.itemId, warehouseId: a.warehouseId, qty: num(a.qty), type: "ADJUSTMENT", refType: "StockAdjustment", refId: a.id, userId: req.user!.id, note: a.reason });
    const u = await tx.stockAdjustment.update({ where: { id: a.id }, data: { status: approve ? "APPROVED" : "REJECTED", approvedById: req.user!.id } });
    await audit(tx, req, approve ? "ADJUSTMENT_APPROVED" : "ADJUSTMENT_REJECTED", "StockAdjustment", a.id, a, u);
    return u;
  });
  ok(res, out);
}));

router.get("/reconciliation", requirePerm("inventory:read"), ah(async (req, res) => {
  const { warehouseId } = parse(z.object({ warehouseId: z.string().optional() }), req.query);
  const rows = await reconciliation(prisma, warehouseId);
  ok(res, { mismatches: rows, checkedAt: new Date().toISOString(), balanced: rows.length === 0 });
}));

router.get("/batches", requirePerm("inventory:read"), ah(async (req, res) => {
  const p = parse(pageQuery.extend({ itemId: z.string().optional() }), req.query);
  const where: any = { ...(p.status ? { qualityStatus: p.status } : {}), ...(p.itemId ? { itemId: p.itemId } : {}), ...(p.q ? { code: { contains: p.q, mode: "insensitive" } } : {}) };
  const [rows, total] = await Promise.all([
    prisma.batch.findMany({ where, ...pageArgs(p, ["createdAt", "code"]), include: { item: { select: { sku: true, name: true, type: true } }, supplier: { select: { name: true } }, workOrder: { select: { number: true } } } }),
    prisma.batch.count({ where }),
  ]);
  const sums = await prisma.stockLedger.groupBy({ by: ["batchId"], where: { batchId: { in: rows.map((r) => r.id) } }, _sum: { qty: true } });
  paged(res, rows.map((r) => ({ ...r, onHand: num(sums.find((s) => s.batchId === r.id)?._sum.qty) })), total, p);
}));

/** Batch traceability: movements, inspections, holds, and where it was dispatched. */
router.get("/batches/:id/trace", requirePerm("inventory:read"), ah(async (req, res) => {
  const b = await prisma.batch.findUnique({ where: { id: req.params.id }, include: { item: true, supplier: true, workOrder: true, inspections: { include: { results: true } }, holds: true } });
  if (!b) throw notFound("Batch");
  const [ledger, dispatches] = await Promise.all([
    prisma.stockLedger.findMany({ where: { batchId: b.id }, orderBy: { id: "asc" }, include: { warehouse: { select: { code: true } } } }),
    prisma.dispatch.findMany({ where: { batchId: b.id }, include: { customerOrder: { include: { customer: true } } } }),
  ]);
  ok(res, { ...b, ledger, dispatches });
}));

router.get("/aging", requirePerm("inventory:read"), ah(async (_req, res) => {
  const rows = await prisma.$queryRaw<any[]>`
    SELECT i.sku, i.name, w.code AS warehouse, b.code AS batch,
      SUM(l.qty)::float AS qty, MIN(l."createdAt") AS "firstReceived",
      EXTRACT(DAY FROM now() - MIN(l."createdAt"))::int AS "ageDays"
    FROM "StockLedger" l JOIN "Item" i ON i.id = l."itemId" JOIN "Warehouse" w ON w.id = l."warehouseId" JOIN "Batch" b ON b.id = l."batchId"
    WHERE w."isSandbox" = false GROUP BY i.sku, i.name, w.code, b.code HAVING SUM(l.qty) > 0 ORDER BY "ageDays" DESC LIMIT 200`;
  ok(res, rows);
}));
