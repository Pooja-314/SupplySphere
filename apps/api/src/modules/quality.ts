import { Router } from "express";
import { z } from "zod";
import { prisma, num } from "../lib/prisma";
import { ah, code, conflict, notFound, ok, paged, pageArgs, pageQuery, parse } from "../lib/http";
import { requirePerm } from "../middleware/auth";
import { audit, notify } from "../lib/audit";
import { batchOnHand, postLedger } from "../lib/inventory";

export const router = Router();

export const CHECKLISTS: Record<string, { checkName: string; criteria: string }[]> = {
  INCOMING: [
    { checkName: "Certificate of conformance", criteria: "CoC present and matches lot" },
    { checkName: "Dimensional check", criteria: "Within drawing tolerance" },
    { checkName: "Visual inspection", criteria: "No corrosion, dents or contamination" },
  ],
  IN_PROCESS: [
    { checkName: "Process parameters", criteria: "Within control limits" },
    { checkName: "First-off sample", criteria: "Matches approved sample" },
  ],
  FINAL: [
    { checkName: "Functional test", criteria: "Passes 100% functional test" },
    { checkName: "Visual / cosmetic", criteria: "No class A defects" },
    { checkName: "Packaging & labelling", criteria: "Label matches batch and SKU" },
  ],
};

router.get("/checklists", requirePerm("quality:read"), ah(async (_req, res) => ok(res, CHECKLISTS)));

router.get("/inspections", requirePerm("quality:read"), ah(async (req, res) => {
  const p = parse(pageQuery.extend({ type: z.enum(["INCOMING", "IN_PROCESS", "FINAL"]).optional() }), req.query);
  const where: any = { ...(p.status ? { status: p.status } : {}), ...(p.type ? { type: p.type } : {}), ...(p.q ? { OR: [{ number: { contains: p.q, mode: "insensitive" } }, { batch: { code: { contains: p.q, mode: "insensitive" } } }] } : {}) };
  const [rows, total] = await Promise.all([
    prisma.qualityInspection.findMany({ where, ...pageArgs(p, ["createdAt", "inspectedAt"]), include: { batch: { include: { item: { select: { sku: true, name: true } } } }, results: true } }),
    prisma.qualityInspection.count({ where }),
  ]);
  paged(res, rows, total, p);
}));

router.post("/inspections", requirePerm("quality:write"), ah(async (req, res) => {
  const b = parse(z.object({ batchId: z.string(), type: z.enum(["INCOMING", "IN_PROCESS", "FINAL"]), sampleSize: z.number().int().min(1).max(10000) }), req.body);
  if (!(await prisma.batch.findUnique({ where: { id: b.batchId } }))) throw notFound("Batch");
  const i = await prisma.qualityInspection.create({ data: { ...b, number: code("QI") } });
  ok(res, i, 201);
}));

/**
 * Record results. PASS releases the batch (unless another hold is active).
 * FAIL (any failed check, or MAJOR/CRITICAL defect) puts the batch on HOLD.
 */
router.post("/inspections/:id/result", requirePerm("quality:write"), ah(async (req, res) => {
  const b = parse(z.object({
    sampleSize: z.number().int().min(1).max(10000),
    defectsFound: z.number().int().min(0),
    defectClass: z.enum(["NONE", "MINOR", "MAJOR", "CRITICAL"]),
    notes: z.string().max(1000).optional(),
    results: z.array(z.object({ checkName: z.string().min(2).max(80), criteria: z.string().min(2).max(200), measured: z.string().min(1).max(200), passed: z.boolean() })).min(1).max(30),
  }).refine((x) => x.defectsFound <= x.sampleSize, { message: "defectsFound cannot exceed sampleSize" }), req.body);
  const out = await prisma.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "QualityInspection" WHERE id = ${req.params.id} FOR UPDATE`;
    if (!locked) throw notFound("Inspection");
    const insp = await tx.qualityInspection.findUniqueOrThrow({ where: { id: req.params.id }, include: { batch: { include: { item: true } } } });
    if (insp.status !== "PENDING") throw conflict("ALREADY_INSPECTED", `Inspection already ${insp.status}`);
    const failed = b.results.some((r) => !r.passed) || b.defectClass === "MAJOR" || b.defectClass === "CRITICAL";
    await tx.qualityResult.createMany({ data: b.results.map((r) => ({ ...r, inspectionId: insp.id })) });
    const updated = await tx.qualityInspection.update({ where: { id: insp.id }, data: { status: failed ? "FAILED" : "PASSED", sampleSize: b.sampleSize, defectsFound: b.defectsFound, defectClass: b.defectClass, notes: b.notes, inspectorId: req.user!.id, inspectedAt: new Date() } });
    if (failed) {
      await tx.qualityHold.create({ data: { batchId: insp.batchId, inspectionId: insp.id, reason: `${insp.type} inspection ${insp.number} failed (${b.defectClass})` } });
      await tx.batch.update({ where: { id: insp.batchId }, data: { qualityStatus: "HOLD" } });
      const planners = await tx.user.findMany({ where: { role: { in: ["PRODUCTION_PLANNER", "QUALITY_INSPECTOR"] }, active: true }, select: { id: true } });
      await notify(tx, planners.map((p) => p.id), `Batch ${insp.batch.code} on quality hold`, `${insp.batch.item.sku}: ${b.defectClass} defects`);
    } else {
      const activeHolds = await tx.qualityHold.count({ where: { batchId: insp.batchId, status: { in: ["ACTIVE", "REWORK"] } } });
      if (!activeHolds) await tx.batch.update({ where: { id: insp.batchId }, data: { qualityStatus: "RELEASED" } });
    }
    await audit(tx, req, failed ? "INSPECTION_FAILED" : "INSPECTION_PASSED", "QualityInspection", insp.id, null, b);
    return updated;
  });
  ok(res, out);
}));

router.get("/holds", requirePerm("quality:read"), ah(async (req, res) => {
  const p = parse(pageQuery, req.query);
  const where: any = p.status ? { status: p.status } : {};
  const [rows, total] = await Promise.all([prisma.qualityHold.findMany({ where, ...pageArgs(p, ["createdAt"]), include: { batch: { include: { item: { select: { sku: true, name: true } } } } } }), prisma.qualityHold.count({ where })]);
  paged(res, rows, total, p);
}));

/** Only quality:release may resolve holds: RELEASE, REWORK (re-inspect), or SCRAP (write off stock). */
router.post("/holds/:id/resolve", requirePerm("quality:release"), ah(async (req, res) => {
  const b = parse(z.object({ action: z.enum(["RELEASE", "REWORK", "SCRAP"]), note: z.string().min(5).max(500) }), req.body);
  const out = await prisma.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "QualityHold" WHERE id = ${req.params.id} FOR UPDATE`;
    if (!locked) throw notFound("Quality hold");
    const h = await tx.qualityHold.findUniqueOrThrow({ where: { id: req.params.id }, include: { batch: true } });
    if (!["ACTIVE", "REWORK"].includes(h.status)) throw conflict("HOLD_CLOSED", `Hold already ${h.status}`);
    if (b.action === "REWORK") {
      await tx.qualityInspection.create({ data: { number: code("QI"), type: "IN_PROCESS", batchId: h.batchId, sampleSize: 10 } });
      return tx.qualityHold.update({ where: { id: h.id }, data: { status: "REWORK", resolvedById: req.user!.id } });
    }
    if (b.action === "SCRAP") {
      const lots = await tx.stockLedger.groupBy({ by: ["warehouseId"], where: { batchId: h.batchId }, _sum: { qty: true } });
      for (const l of lots) {
        const q = num(l._sum.qty);
        if (q > 0) await postLedger(tx, { itemId: h.batch.itemId, warehouseId: l.warehouseId, qty: -q, type: "ADJUSTMENT", refType: "QualityHold", refId: h.id, batchId: h.batchId, userId: req.user!.id, note: `Scrap: ${b.note}` });
      }
    }
    await tx.batch.update({ where: { id: h.batchId }, data: { qualityStatus: b.action === "RELEASE" ? "RELEASED" : "REJECTED" } });
    const u = await tx.qualityHold.update({ where: { id: h.id }, data: { status: b.action === "RELEASE" ? "RELEASED" : "SCRAPPED", resolvedById: req.user!.id, resolvedAt: new Date() } });
    await audit(tx, req, `HOLD_${b.action}`, "QualityHold", h.id, h, { ...u, note: b.note, batchOnHand: await batchOnHand(tx, h.batchId) });
    return u;
  });
  ok(res, out);
}));
