import { Router } from "express";
import { z } from "zod";
import { prisma, num, round3, Tx } from "../lib/prisma";
import { AppError, ah, code, conflict, notFound, ok, paged, pageArgs, pageQuery, parse } from "../lib/http";
import { assertWarehouse, requirePerm } from "../middleware/auth";
import { batchOnHand, postLedger } from "../lib/inventory";
import { audit } from "../lib/audit";
import { CARRIERS, createShipment, IntegrationError, trackShipment, withRetry } from "../lib/adapters";

export const router = Router();

router.get("/customers", requirePerm("dispatch:read"), ah(async (_req, res) => ok(res, await prisma.customer.findMany({ orderBy: { name: "asc" } }))));

router.get("/customer-orders", requirePerm("dispatch:read"), ah(async (req, res) => {
  const p = parse(pageQuery, req.query);
  const where: any = { ...(p.status ? { status: p.status } : {}), ...(p.q ? { OR: [{ number: { contains: p.q, mode: "insensitive" } }, { customer: { name: { contains: p.q, mode: "insensitive" } } }] } : {}) };
  const [rows, total] = await Promise.all([prisma.customerOrder.findMany({ where, ...pageArgs(p, ["createdAt", "dueDate"], "dueDate"), include: { customer: true, dispatches: true } }), prisma.customerOrder.count({ where })]);
  const items = await prisma.item.findMany({ where: { id: { in: rows.map((r) => r.itemId) } }, select: { id: true, sku: true, name: true } });
  paged(res, rows.map((r) => ({ ...r, item: items.find((i) => i.id === r.itemId) })), total, p);
}));

router.post("/customer-orders", requirePerm("dispatch:write"), ah(async (req, res) => {
  const b = parse(z.object({ customerId: z.string(), itemId: z.string(), qty: z.number().positive().max(1e6), unitPrice: z.number().nonnegative(), dueDate: z.coerce.date() }), req.body);
  const item = await prisma.item.findUnique({ where: { id: b.itemId } });
  if (!item || item.type !== "FINISHED") throw conflict("INVALID_ITEM", "Customer orders must be for finished goods");
  const o = await prisma.customerOrder.create({ data: { ...b, number: code("SO") } });
  await audit(prisma, req, "CUSTOMER_ORDER_CREATED", "CustomerOrder", o.id, null, o);
  ok(res, o, 201);
}));

/** Finished goods: released vs held batches with ledger-derived quantities. */
router.get("/finished-goods", requirePerm("dispatch:read"), ah(async (_req, res) => {
  const rows = await prisma.$queryRaw<any[]>`
    SELECT b.id AS "batchId", b.code AS batch, b."qualityStatus", i.id AS "itemId", i.sku, i.name, w.id AS "warehouseId", w.code AS warehouse,
      SUM(l.qty)::float AS "onHand",
      COALESCE((SELECT SUM(d.qty) FROM "Dispatch" d WHERE d."batchId" = b.id AND d."warehouseId" = w.id AND d.status IN ('PLANNED','READY')),0)::float AS allocated
    FROM "StockLedger" l JOIN "Batch" b ON b.id = l."batchId" JOIN "Item" i ON i.id = b."itemId" JOIN "Warehouse" w ON w.id = l."warehouseId"
    WHERE i.type = 'FINISHED' AND w."isSandbox" = false
    GROUP BY b.id, b.code, b."qualityStatus", i.id, i.sku, i.name, w.id, w.code HAVING SUM(l.qty) > 0 ORDER BY i.sku, b.code`;
  ok(res, rows.map((r) => ({ ...r, available: round3(r.onHand - r.allocated), dispatchable: r.qualityStatus === "RELEASED" })));
}));

/** Quality gate shared by planning, readiness and shipping: blocked batches never leave. */
async function assertDispatchable(tx: Tx, batchId: string) {
  const b = await tx.batch.findUnique({ where: { id: batchId } });
  if (!b) throw notFound("Batch");
  const holds = await tx.qualityHold.count({ where: { batchId, status: { in: ["ACTIVE", "REWORK"] } } });
  if (b.qualityStatus !== "RELEASED" || holds > 0) throw conflict("BATCH_BLOCKED", `Batch ${b.code} is ${b.qualityStatus}${holds ? " with an active quality hold" : ""}; it cannot be dispatched`);
  return b;
}

router.get("/dispatches", requirePerm("dispatch:read"), ah(async (req, res) => {
  const p = parse(pageQuery, req.query);
  const where: any = { ...(p.status ? { status: p.status } : {}), ...(p.q ? { OR: [{ number: { contains: p.q, mode: "insensitive" } }, { trackingNumber: { contains: p.q, mode: "insensitive" } }] } : {}) };
  const [rows, total] = await Promise.all([prisma.dispatch.findMany({ where, ...pageArgs(p, ["createdAt", "plannedDate"], "plannedDate"), include: { customerOrder: { include: { customer: true } } } }), prisma.dispatch.count({ where })]);
  const now = Date.now();
  paged(res, rows.map((d) => ({ ...d, late: ["PLANNED", "READY", "DELAYED"].includes(d.status) && d.plannedDate.getTime() < now })), total, p);
}));

router.post("/dispatches", requirePerm("dispatch:write"), ah(async (req, res) => {
  const b = parse(z.object({ customerOrderId: z.string(), batchId: z.string(), warehouseId: z.string(), qty: z.number().positive(), plannedDate: z.coerce.date(), carrier: z.enum(CARRIERS).default("SANDBOX-EXPRESS") }), req.body);
  assertWarehouse(req.user!, b.warehouseId);
  const d = await prisma.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "CustomerOrder" WHERE id = ${b.customerOrderId} FOR UPDATE`;
    if (!locked) throw notFound("Customer order");
    const order = await tx.customerOrder.findUniqueOrThrow({ where: { id: b.customerOrderId }, include: { dispatches: true } });
    if (["DISPATCHED", "CANCELLED"].includes(order.status)) throw conflict("ORDER_CLOSED", `Order is ${order.status}`);
    const batch = await assertDispatchable(tx, b.batchId);
    if (batch.itemId !== order.itemId) throw conflict("ITEM_MISMATCH", "Batch item does not match the order item");
    const planned = order.dispatches.filter((x) => x.status !== "CANCELLED").reduce((s, x) => s + num(x.qty), 0);
    if (b.qty > round3(num(order.qty) - planned)) throw conflict("OVER_DISPATCH", `Only ${round3(num(order.qty) - planned)} left to plan on this order`);
    const allocated = num((await tx.dispatch.aggregate({ _sum: { qty: true }, where: { batchId: b.batchId, warehouseId: b.warehouseId, status: { in: ["PLANNED", "READY"] } } }))._sum.qty);
    const avail = round3((await batchOnHand(tx, b.batchId, b.warehouseId)) - allocated);
    if (b.qty > avail) throw conflict("INSUFFICIENT_STOCK", `Batch has only ${avail} available in this warehouse`);
    const d = await tx.dispatch.create({ data: { number: code("DSP"), customerOrderId: order.id, batchId: b.batchId, warehouseId: b.warehouseId, qty: b.qty, plannedDate: b.plannedDate, carrier: b.carrier } });
    await audit(tx, req, "DISPATCH_PLANNED", "Dispatch", d.id, null, d);
    return d;
  });
  ok(res, d, 201);
}));

router.post("/dispatches/:id/ready", requirePerm("dispatch:write"), ah(async (req, res) => {
  const d = await prisma.$transaction(async (tx) => {
    const d = await tx.dispatch.findUnique({ where: { id: req.params.id } });
    if (!d) throw notFound("Dispatch");
    if (!["PLANNED", "DELAYED"].includes(d.status)) throw conflict("INVALID_TRANSITION", `Dispatch is ${d.status}`);
    await assertDispatchable(tx, d.batchId);
    const u = await tx.dispatch.update({ where: { id: d.id }, data: { status: "READY" } });
    await audit(tx, req, "DISPATCH_READY", "Dispatch", d.id, { status: d.status }, { status: "READY" });
    return u;
  });
  ok(res, d);
}));

/** Ship: idempotent (already SHIPPED returns the same shipment), quality re-verified, stock leaves via ledger. */
router.post("/dispatches/:id/ship", requirePerm("dispatch:write"), ah(async (req, res) => {
  const result = await prisma.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Dispatch" WHERE id = ${req.params.id} FOR UPDATE`;
    if (!locked) throw notFound("Dispatch");
    const d = await tx.dispatch.findUniqueOrThrow({ where: { id: req.params.id }, include: { customerOrder: { include: { customer: true } } } });
    assertWarehouse(req.user!, d.warehouseId);
    if (["SHIPPED", "DELIVERED"].includes(d.status)) return { dispatch: d, idempotent: true };
    if (d.status !== "READY") throw conflict("NOT_READY", "Dispatch must be READY before shipping");
    const batch = await assertDispatchable(tx, d.batchId);
    let shipment;
    try {
      shipment = await withRetry(() => createShipment({ dispatchId: d.id, carrier: d.carrier ?? "SANDBOX-EXPRESS", qty: num(d.qty), destination: d.customerOrder.customer.city }));
    } catch (e) {
      throw new AppError(502, "CARRIER_ERROR", e instanceof IntegrationError ? e.message : "Shipping provider unavailable");
    }
    await postLedger(tx, { itemId: batch.itemId, warehouseId: d.warehouseId, qty: -num(d.qty), type: "DISPATCH", refType: "Dispatch", refId: d.id, batchId: d.batchId, userId: req.user!.id });
    const u = await tx.dispatch.update({ where: { id: d.id }, data: { status: "SHIPPED", shippedAt: new Date(), trackingNumber: shipment.trackingNumber } });
    const order = await tx.customerOrder.update({ where: { id: d.customerOrderId }, data: { dispatchedQty: { increment: num(d.qty) } } });
    await tx.customerOrder.update({ where: { id: order.id }, data: { status: num(order.dispatchedQty) >= num(order.qty) ? "DISPATCHED" : "PARTIALLY_DISPATCHED" } });
    await audit(tx, req, "DISPATCH_SHIPPED", "Dispatch", d.id, { status: d.status }, { status: "SHIPPED", shipment });
    return { dispatch: u, shipment, idempotent: false };
  });
  ok(res, result);
}));

router.post("/dispatches/:id/:status(delivered|delayed|cancel)", requirePerm("dispatch:write"), ah(async (req, res) => {
  const map = { delivered: { from: ["SHIPPED"], to: "DELIVERED" }, delayed: { from: ["PLANNED", "READY"], to: "DELAYED" }, cancel: { from: ["PLANNED", "READY", "DELAYED"], to: "CANCELLED" } } as const;
  const t = map[req.params.status as keyof typeof map];
  const d = await prisma.dispatch.findUnique({ where: { id: req.params.id } });
  if (!d) throw notFound("Dispatch");
  if (!(t.from as readonly string[]).includes(d.status)) throw conflict("INVALID_TRANSITION", `Dispatch is ${d.status}`);
  const u = await prisma.dispatch.update({ where: { id: d.id }, data: { status: t.to, ...(t.to === "DELIVERED" ? { deliveredAt: new Date() } : {}) } });
  await audit(prisma, req, `DISPATCH_${t.to}`, "Dispatch", d.id, { status: d.status }, { status: t.to });
  ok(res, u);
}));

router.get("/dispatches/:id/tracking", requirePerm("dispatch:read"), ah(async (req, res) => {
  const d = await prisma.dispatch.findUnique({ where: { id: req.params.id } });
  if (!d) throw notFound("Dispatch");
  if (!d.trackingNumber) throw conflict("NOT_SHIPPED", "Dispatch has not shipped yet");
  ok(res, trackShipment(d.trackingNumber, d.shippedAt, d.deliveredAt));
}));
