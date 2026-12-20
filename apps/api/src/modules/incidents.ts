import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { ah, notFound, ok, paged, pageArgs, pageQuery, parse } from "../lib/http";
import { requirePerm } from "../middleware/auth";
import { correctIncident, inspectIncident, simulate, SCENARIO_KEYS, verifyIncident } from "../services/incidents";
import { audit } from "../lib/audit";

export const router = Router();
const TX = { timeout: 30000 };

router.get("/scenarios", requirePerm("incident:read"), ah(async (_req, res) => ok(res, SCENARIO_KEYS)));

router.get("/", requirePerm("incident:read"), ah(async (req, res) => {
  const p = parse(pageQuery, req.query);
  const where: any = { ...(p.status ? { status: p.status } : {}), ...(p.q ? { OR: [{ title: { contains: p.q, mode: "insensitive" } }, { code: { contains: p.q, mode: "insensitive" } }] } : {}) };
  const [rows, total] = await Promise.all([prisma.incident.findMany({ where, ...pageArgs(p, ["detectedAt", "severity"], "detectedAt") }), prisma.incident.count({ where })]);
  paged(res, rows, total, p);
}));

const load = async (id: string) => {
  const inc = await prisma.incident.findUnique({ where: { id }, include: { events: { orderBy: { createdAt: "asc" } } } });
  if (!inc) throw notFound("Incident");
  return inc;
};

router.get("/:id", requirePerm("incident:read"), ah(async (req, res) => {
  const inc = await load(req.params.id);
  const [assignee, auditTrail] = await Promise.all([
    inc.assignedToId ? prisma.user.findUnique({ where: { id: inc.assignedToId }, select: { id: true, name: true, email: true } }) : null,
    prisma.auditLog.findMany({ where: { entity: "Incident", entityId: inc.id }, orderBy: { id: "asc" } }),
  ]);
  ok(res, { ...inc, assignee, auditTrail });
}));

/** Live inspection of affected records (re-runs the detection query). */
router.get("/:id/inspect", requirePerm("incident:read"), ah(async (req, res) => {
  const inc = await load(req.params.id);
  ok(res, await prisma.$transaction((tx) => inspectIncident(tx, inc), TX));
}));

router.post("/simulate", requirePerm("incident:manage"), ah(async (req, res) => {
  const { scenario } = parse(z.object({ scenario: z.enum(SCENARIO_KEYS) }), req.body);
  ok(res, await prisma.$transaction((tx) => simulate(tx, req, scenario), TX), 201);
}));

router.post("/:id/investigate", requirePerm("incident:manage"), ah(async (req, res) => {
  const b = parse(z.object({ note: z.string().min(3).max(1000), assignedToId: z.string().optional() }), req.body);
  const inc = await load(req.params.id);
  const u = await prisma.$transaction(async (tx) => {
    await tx.incidentEvent.create({ data: { incidentId: inc.id, kind: "NOTE", message: b.note, userId: req.user!.id } });
    const u = await tx.incident.update({ where: { id: inc.id }, data: { status: inc.status === "RESOLVED" ? "RESOLVED" : "INVESTIGATING", assignedToId: b.assignedToId ?? inc.assignedToId } });
    await audit(tx, req, "INCIDENT_NOTE", "Incident", inc.id, null, b);
    return u;
  });
  ok(res, u);
}));

router.post("/:id/correct", requirePerm("incident:manage"), ah(async (req, res) => {
  const inc = await load(req.params.id);
  ok(res, { correctiveAction: await prisma.$transaction((tx) => correctIncident(tx, req, inc), TX) });
}));

router.post("/:id/verify", requirePerm("incident:manage"), ah(async (req, res) => {
  const inc = await load(req.params.id);
  ok(res, await prisma.$transaction((tx) => verifyIncident(tx, req, inc), TX));
}));
