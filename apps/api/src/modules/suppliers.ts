import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { ah, forbidden, notFound, ok, paged, pageArgs, pageQuery, parse } from "../lib/http";
import { requirePerm } from "../middleware/auth";
import { audit } from "../lib/audit";
import { supplierScore } from "../services/scoring";

export const router = Router();

const supplierBody = z.object({
  code: z.string().regex(/^[A-Z0-9-]{3,20}$/),
  name: z.string().min(2).max(120),
  category: z.string().min(2).max(60),
  contactName: z.string().min(2).max(80),
  email: z.string().email(),
  phone: z.string().min(6).max(30),
  address: z.string().min(3).max(200),
  paymentTerms: z.string().min(2).max(40),
  leadTimeDays: z.number().int().min(0).max(365),
  status: z.enum(["ACTIVE", "ON_PROBATION", "SUSPENDED"]).optional(),
});

/** Supplier users only ever see their own supplier, regardless of URL parameters. */
function scopeId(req: any, id?: string) {
  if (req.user.role !== "SUPPLIER") return id;
  if (id && id !== req.user.supplierId) throw notFound("Supplier");
  return req.user.supplierId as string;
}

router.get("/", requirePerm("supplier:read"), ah(async (req, res) => {
  const p = parse(pageQuery.extend({ category: z.string().max(60).optional() }), req.query);
  const own = scopeId(req);
  const where = {
    ...(own ? { id: own } : {}),
    ...(p.status ? { status: p.status as any } : {}),
    ...(p.category ? { category: p.category } : {}),
    ...(p.q ? { OR: [{ name: { contains: p.q, mode: "insensitive" as const } }, { code: { contains: p.q, mode: "insensitive" as const } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.supplier.findMany({ where, ...pageArgs(p, ["name", "code", "performanceScore", "leadTimeDays", "createdAt"], "name") }),
    prisma.supplier.count({ where }),
  ]);
  paged(res, rows, total, p);
}));

router.get("/:id", requirePerm("supplier:read"), ah(async (req, res) => {
  const id = scopeId(req, req.params.id)!;
  const s = await prisma.supplier.findUnique({ where: { id }, include: { documents: true } });
  if (!s) throw notFound("Supplier");
  const pos = await prisma.purchaseOrder.findMany({ where: { supplierId: id }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, number: true, status: true, total: true, expectedDate: true, createdAt: true } });
  const perf = await supplierScore(prisma, id);
  ok(res, { ...s, purchaseOrders: pos, performance: perf });
}));

router.post("/", requirePerm("supplier:write"), ah(async (req, res) => {
  if (req.user!.role === "SUPPLIER") throw forbidden();
  const b = parse(supplierBody, req.body);
  const s = await prisma.$transaction(async (tx) => {
    const s = await tx.supplier.create({ data: b });
    await audit(tx, req, "SUPPLIER_CREATED", "Supplier", s.id, null, s);
    return s;
  });
  ok(res, s, 201);
}));

router.patch("/:id", requirePerm("supplier:write"), ah(async (req, res) => {
  const b = parse(supplierBody.partial().omit({ code: true }), req.body);
  const before = await prisma.supplier.findUnique({ where: { id: req.params.id } });
  if (!before) throw notFound("Supplier");
  const s = await prisma.$transaction(async (tx) => {
    const s = await tx.supplier.update({ where: { id: before.id }, data: b });
    await audit(tx, req, "SUPPLIER_UPDATED", "Supplier", s.id, before, s);
    return s;
  });
  ok(res, s);
}));

router.post("/:id/documents", requirePerm("supplier:write"), ah(async (req, res) => {
  const b = parse(z.object({ name: z.string().min(2).max(120), docType: z.string().min(2).max(40), expiresAt: z.coerce.date().optional() }), req.body);
  const s = await prisma.supplier.findUnique({ where: { id: req.params.id } });
  if (!s) throw notFound("Supplier");
  const d = await prisma.supplierDocument.create({ data: { ...b, supplierId: s.id } });
  await audit(prisma, req, "SUPPLIER_DOCUMENT_ADDED", "Supplier", s.id, null, d);
  ok(res, d, 201);
}));
