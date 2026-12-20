import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { ah, code, conflict, notFound, ok, paged, pageArgs, pageQuery, parse } from "../lib/http";
import { assertWarehouse, requirePerm } from "../middleware/auth";
import { availability, capacityLoad, reportProgress, transitionWorkOrder, WO_TRANSITIONS } from "../services/workorders";
import { activeVersionOf } from "../services/bom";
import { audit } from "../lib/audit";

export const router = Router();
const STATUSES = Object.keys(WO_TRANSITIONS) as [string, ...string[]];

router.get("/work-centers", requirePerm("wo:read"), ah(async (_req, res) => ok(res, await prisma.workCenter.findMany({ orderBy: { code: "asc" } }))));
router.get("/capacity", requirePerm("wo:read"), ah(async (req, res) => {
  const q = parse(z.object({ workCenterId: z.string().optional(), days: z.coerce.number().int().min(1).max(60).default(21) }), req.query);
  ok(res, await capacityLoad(prisma as any, q.workCenterId, undefined, q.days));
}));

router.get("/work-orders", requirePerm("wo:read"), ah(async (req, res) => {
  const p = parse(pageQuery.extend({ workCenterId: z.string().optional() }), req.query);
  const where: any = { ...(p.status ? { status: { in: p.status.split(",") } } : {}), ...(p.workCenterId ? { workCenterId: p.workCenterId } : {}), ...(p.q ? { number: { contains: p.q, mode: "insensitive" } } : {}) };
  const [rows, total] = await Promise.all([
    prisma.workOrder.findMany({ where, ...pageArgs(p, ["createdAt", "plannedStart", "priority", "number"], "plannedStart"), include: { workCenter: { select: { code: true } }, bomVersion: { select: { version: true, bom: { select: { code: true, product: { select: { sku: true, name: true } } } } } } } }),
    prisma.workOrder.count({ where }),
  ]);
  const now = Date.now();
  paged(res, rows.map((w) => ({ ...w, delayed: !["COMPLETED", "CANCELLED"].includes(w.status) && w.plannedEnd.getTime() < now, progressPct: Math.round((Number(w.producedQty) / Number(w.qty)) * 100) })), total, p);
}));

router.get("/work-orders/:id", requirePerm("wo:read"), ah(async (req, res) => {
  const wo = await prisma.workOrder.findUnique({ where: { id: req.params.id }, include: { workCenter: true, bomVersion: { include: { bom: { include: { product: true } } } }, events: { orderBy: { createdAt: "asc" } }, reservations: true, issues: true, batches: true } });
  if (!wo) throw notFound("Work order");
  const mat = await prisma.$transaction((tx) => availability(tx, wo.id));
  ok(res, { ...wo, materials: mat, allowedTransitions: WO_TRANSITIONS[wo.status] });
}));

router.post("/work-orders", requirePerm("wo:write"), ah(async (req, res) => {
  const b = parse(z.object({
    productId: z.string(), warehouseId: z.string(), workCenterId: z.string(), qty: z.number().positive().max(1e6),
    priority: z.number().int().min(1).max(5).default(3), plannedStart: z.coerce.date(), plannedEnd: z.coerce.date(),
  }).refine((x) => x.plannedEnd >= x.plannedStart, { message: "plannedEnd must be on/after plannedStart", path: ["plannedEnd"] }), req.body);
  assertWarehouse(req.user!, b.warehouseId);
  const v = await activeVersionOf(prisma, b.productId);
  if (!v) throw conflict("NO_ACTIVE_BOM", "Product has no active BOM version");
  const wo = await prisma.$transaction(async (tx) => {
    const wo = await tx.workOrder.create({ data: { ...b, number: code("WO"), bomVersionId: v.id, createdById: req.user!.id } });
    await tx.workOrderEvent.create({ data: { workOrderId: wo.id, toStatus: "DRAFT", userId: req.user!.id, note: "Created" } });
    await audit(tx, req, "WO_CREATED", "WorkOrder", wo.id, null, wo);
    return wo;
  });
  ok(res, wo, 201);
}));

router.post("/work-orders/:id/transition", requirePerm("wo:execute"), ah(async (req, res) => {
  const b = parse(z.object({ to: z.enum(STATUSES), note: z.string().max(300).optional(), producedQty: z.number().nonnegative().optional(), scrapQty: z.number().nonnegative().optional() }), req.body);
  const wo = await prisma.workOrder.findUnique({ where: { id: req.params.id } });
  if (!wo) throw notFound("Work order");
  assertWarehouse(req.user!, wo.warehouseId);
  ok(res, await prisma.$transaction((tx) => transitionWorkOrder(tx, req, req.params.id, b.to as any, b)));
}));

router.post("/work-orders/:id/progress", requirePerm("wo:execute"), ah(async (req, res) => {
  const b = parse(z.object({ producedQty: z.number().nonnegative() }), req.body);
  ok(res, await prisma.$transaction((tx) => reportProgress(tx, req, req.params.id, b.producedQty)));
}));

router.patch("/work-orders/:id", requirePerm("wo:write"), ah(async (req, res) => {
  const b = parse(z.object({ priority: z.number().int().min(1).max(5).optional(), plannedStart: z.coerce.date().optional(), plannedEnd: z.coerce.date().optional() }), req.body);
  const wo = await prisma.workOrder.findUnique({ where: { id: req.params.id } });
  if (!wo) throw notFound("Work order");
  if (["COMPLETED", "CANCELLED"].includes(wo.status)) throw conflict("INVALID_STATE", "Closed work orders cannot be rescheduled");
  if ((b.plannedEnd ?? wo.plannedEnd) < (b.plannedStart ?? wo.plannedStart)) throw conflict("INVALID_DATES", "plannedEnd must be on/after plannedStart");
  const u = await prisma.workOrder.update({ where: { id: wo.id }, data: b });
  await audit(prisma, req, "WO_RESCHEDULED", "WorkOrder", wo.id, wo, u);
  ok(res, u);
}));
