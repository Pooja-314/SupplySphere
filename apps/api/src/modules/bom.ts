import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { ah, conflict, notFound, ok, parse } from "../lib/http";
import { requirePerm } from "../middleware/auth";
import { activateVersion, explode, validateVersion } from "../services/bom";
import { audit } from "../lib/audit";

export const router = Router();
const components = z.array(z.object({ itemId: z.string(), qty: z.number().positive().max(1e6), unitCode: z.string(), scrapPct: z.number().min(0).max(50).default(0) })).min(1).max(100);

router.get("/", requirePerm("bom:read"), ah(async (_req, res) => {
  const boms = await prisma.bom.findMany({ orderBy: { code: "asc" }, include: { product: { select: { sku: true, name: true } }, versions: { orderBy: { version: "desc" }, select: { id: true, version: true, status: true, effectiveFrom: true, effectiveTo: true, _count: { select: { components: true } } } } } });
  ok(res, boms);
}));

router.get("/:id", requirePerm("bom:read"), ah(async (req, res) => {
  const bom = await prisma.bom.findUnique({ where: { id: req.params.id }, include: { product: true, versions: { orderBy: { version: "desc" }, include: { components: { include: { item: { select: { sku: true, name: true, unitCode: true, standardCost: true, type: true } } } } } } } });
  if (!bom) throw notFound("BOM");
  ok(res, bom);
}));

router.post("/", requirePerm("bom:write"), ah(async (req, res) => {
  const b = parse(z.object({ code: z.string().regex(/^[A-Z0-9-]{3,30}$/), productId: z.string(), notes: z.string().max(300).optional(), components }), req.body);
  const product = await prisma.item.findUnique({ where: { id: b.productId } });
  if (!product || product.type === "RAW") throw conflict("INVALID_PRODUCT", "BOM product must be a finished good or component");
  const bom = await prisma.$transaction(async (tx) => {
    const bom = await tx.bom.create({ data: { code: b.code, productId: b.productId, versions: { create: { version: 1, effectiveFrom: new Date(), notes: b.notes, components: { create: b.components } } } }, include: { versions: true } });
    await audit(tx, req, "BOM_CREATED", "Bom", bom.id, null, b);
    return bom;
  });
  ok(res, bom, 201);
}));

/** New DRAFT revision; history is preserved because versions are never edited after activation. */
router.post("/:id/versions", requirePerm("bom:write"), ah(async (req, res) => {
  const b = parse(z.object({ notes: z.string().max(300).optional(), components }), req.body);
  const v = await prisma.$transaction(async (tx) => {
    const last = await tx.bomVersion.findFirst({ where: { bomId: req.params.id }, orderBy: { version: "desc" } });
    if (!last) throw notFound("BOM");
    const v = await tx.bomVersion.create({ data: { bomId: req.params.id, version: last.version + 1, effectiveFrom: new Date(), notes: b.notes, components: { create: b.components } }, include: { components: true } });
    await audit(tx, req, "BOM_VERSION_CREATED", "BomVersion", v.id, null, b);
    return v;
  });
  ok(res, v, 201);
}));

router.get("/versions/:versionId/validate", requirePerm("bom:read"), ah(async (req, res) => {
  const issues = await validateVersion(prisma, req.params.versionId);
  ok(res, { valid: !issues.some((i) => i.level === "error"), issues });
}));

router.post("/versions/:versionId/activate", requirePerm("bom:write"), ah(async (req, res) => {
  const v = await prisma.$transaction(async (tx) => {
    const v = await activateVersion(tx, req.params.versionId);
    await audit(tx, req, "BOM_VERSION_ACTIVATED", "BomVersion", v.id, null, { version: v.version });
    return v;
  });
  ok(res, v);
}));

router.get("/product/:productId/explode", requirePerm("bom:read"), ah(async (req, res) => {
  const { qty } = parse(z.object({ qty: z.coerce.number().positive().max(1e6).default(1) }), req.query);
  ok(res, { productId: req.params.productId, qty, ...(await explode(prisma, req.params.productId, qty)) });
}));
