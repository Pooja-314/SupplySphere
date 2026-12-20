import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { ah, code, conflict, notFound, ok, paged, pageArgs, pageQuery, parse } from "../lib/http";
import { assertWarehouse, requirePerm, warehouseFilter } from "../middleware/auth";
import { createPo, receiveGoods, transitionPo } from "../services/procurement";
import { audit } from "../lib/audit";

export const router = Router();

const poBody = z.object({
  supplierId: z.string().min(1),
  warehouseId: z.string().min(1),
  expectedDate: z.coerce.date(),
  lines: z.array(z.object({ itemId: z.string().min(1), qty: z.number().positive().max(1e7), unitPrice: z.number().nonnegative().max(1e7) })).min(1).max(50),
});

// ---- Requisitions
router.get("/requisitions", requirePerm("po:read"), ah(async (req, res) => {
  const p = parse(pageQuery, req.query);
  const where = p.status ? { status: p.status as any } : {};
  const [rows, total] = await Promise.all([prisma.purchaseRequisition.findMany({ where, ...pageArgs(p, ["createdAt", "neededBy"]) }), prisma.purchaseRequisition.count({ where })]);
  paged(res, rows, total, p);
}));

router.post("/requisitions", requirePerm("po:write"), ah(async (req, res) => {
  const b = parse(z.object({ itemId: z.string(), qty: z.number().positive(), neededBy: z.coerce.date() }), req.body);
  if (!(await prisma.item.findUnique({ where: { id: b.itemId } }))) throw notFound("Item");
  const r = await prisma.purchaseRequisition.create({ data: { ...b, number: code("PR"), requestedById: req.user!.id } });
  await audit(prisma, req, "REQUISITION_CREATED", "PurchaseRequisition", r.id, null, r);
  ok(res, r, 201);
}));

/** Convert an open requisition into a draft PO with the item's preferred supplier. */
router.post("/requisitions/:id/convert", requirePerm("po:write"), ah(async (req, res) => {
  const b = parse(z.object({ supplierId: z.string().optional(), warehouseId: z.string(), unitPrice: z.number().nonnegative().optional() }), req.body);
  const po = await prisma.$transaction(async (tx) => {
    const r = await tx.purchaseRequisition.findUnique({ where: { id: req.params.id } });
    if (!r) throw notFound("Requisition");
    if (r.status !== "OPEN") throw conflict("REQUISITION_CLOSED", "Requisition is not open");
    const item = await tx.item.findUniqueOrThrow({ where: { id: r.itemId } });
    const supplierId = b.supplierId ?? item.preferredSupplierId;
    if (!supplierId) throw conflict("NO_SUPPLIER", "Item has no preferred supplier; pass supplierId");
    const po = await createPo(tx, req, { supplierId, warehouseId: b.warehouseId, expectedDate: r.neededBy, lines: [{ itemId: r.itemId, qty: Number(r.qty), unitPrice: b.unitPrice ?? Number(item.standardCost) }] });
    await tx.purchaseRequisition.update({ where: { id: r.id }, data: { status: "CONVERTED", poId: po.id } });
    return po;
  });
  ok(res, po, 201);
}));

// ---- Purchase orders
router.get("/purchase-orders", requirePerm("po:read"), ah(async (req, res) => {
  const p = parse(pageQuery.extend({ supplierId: z.string().optional(), overdue: z.enum(["true", "false"]).optional() }), req.query);
  const u = req.user!;
  const where: any = {
    ...(u.role === "SUPPLIER" ? { supplierId: u.supplierId, status: { notIn: ["DRAFT", "PENDING_APPROVAL"] } } : p.supplierId ? { supplierId: p.supplierId } : {}),
    ...(p.status ? { status: p.status } : {}),
    ...(p.q ? { number: { contains: p.q, mode: "insensitive" } } : {}),
    ...(p.overdue === "true" ? { expectedDate: { lt: new Date() }, status: { in: ["APPROVED", "ACKNOWLEDGED", "PARTIALLY_RECEIVED"] } } : {}),
  };
  const wf = warehouseFilter(u);
  if (wf) where.warehouseId = wf;
  const [rows, total] = await Promise.all([
    prisma.purchaseOrder.findMany({ where, ...pageArgs(p, ["createdAt", "expectedDate", "total", "number"]), include: { supplier: { select: { name: true, code: true } }, _count: { select: { lines: true, receipts: true } } } }),
    prisma.purchaseOrder.count({ where }),
  ]);
  paged(res, rows, total, p);
}));

router.get("/purchase-orders/:id", requirePerm("po:read"), ah(async (req, res) => {
  const po = await prisma.purchaseOrder.findUnique({ where: { id: req.params.id }, include: { supplier: true, lines: { include: { item: { select: { sku: true, name: true, unitCode: true } } } }, receipts: { include: { lines: true } } } });
  // Supplier isolation: other suppliers' POs are indistinguishable from non-existent ones.
  if (!po || (req.user!.role === "SUPPLIER" && po.supplierId !== req.user!.supplierId)) throw notFound("Purchase order");
  if (req.user!.role === "SUPPLIER" && ["DRAFT", "PENDING_APPROVAL"].includes(po.status)) throw notFound("Purchase order");
  const history = await prisma.auditLog.findMany({ where: { entity: "PurchaseOrder", entityId: po.id }, orderBy: { createdAt: "asc" } });
  ok(res, { ...po, history });
}));

router.post("/purchase-orders", requirePerm("po:write"), ah(async (req, res) => {
  const b = parse(poBody, req.body);
  ok(res, await prisma.$transaction((tx) => createPo(tx, req, b)), 201);
}));

for (const action of ["submit", "approve", "reject", "cancel"] as const) {
  const perm = action === "approve" || action === "reject" ? "po:approve" : "po:write";
  router.post(`/purchase-orders/:id/${action}`, requirePerm(perm), ah(async (req, res) => {
    const { note } = parse(z.object({ note: z.string().max(500).optional() }), req.body ?? {});
    ok(res, await prisma.$transaction((tx) => transitionPo(tx, req, req.params.id, action, note)));
  }));
}
router.post("/purchase-orders/:id/acknowledge", requirePerm("po:acknowledge"), ah(async (req, res) => {
  ok(res, await prisma.$transaction((tx) => transitionPo(tx, req, req.params.id, "acknowledge")));
}));

// ---- Goods receipts
router.get("/goods-receipts", requirePerm("po:read"), ah(async (req, res) => {
  const p = parse(pageQuery, req.query);
  const where: any = p.q ? { OR: [{ number: { contains: p.q, mode: "insensitive" } }, { deliveryNote: { contains: p.q, mode: "insensitive" } }] } : {};
  const wf = warehouseFilter(req.user!);
  if (wf) where.warehouseId = wf;
  if (req.user!.role === "SUPPLIER") where.po = { supplierId: req.user!.supplierId };
  const [rows, total] = await Promise.all([
    prisma.goodsReceipt.findMany({ where, skip: (p.page - 1) * p.pageSize, take: p.pageSize, orderBy: { receivedAt: p.order }, include: { po: { select: { number: true, supplier: { select: { name: true } } } }, lines: true } }),
    prisma.goodsReceipt.count({ where }),
  ]);
  paged(res, rows, total, p);
}));

router.post("/goods-receipts", requirePerm("receipt:write"), ah(async (req, res) => {
  const b = parse(z.object({
    poId: z.string(),
    deliveryNote: z.string().trim().min(2).max(60),
    lines: z.array(z.object({ poLineId: z.string(), receivedQty: z.number().positive().max(1e7), rejectedQty: z.number().nonnegative().optional(), binId: z.string().optional(), batchCode: z.string().regex(/^[A-Z0-9-]{3,40}$/).optional() })).min(1).max(50),
  }), req.body);
  const po = await prisma.purchaseOrder.findUnique({ where: { id: b.poId } });
  if (!po) throw notFound("Purchase order");
  assertWarehouse(req.user!, po.warehouseId);
  const key = req.header("Idempotency-Key") || undefined;
  ok(res, await prisma.$transaction((tx) => receiveGoods(tx, req, { ...b, idempotencyKey: key })), 201);
}));
