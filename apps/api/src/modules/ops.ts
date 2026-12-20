import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { ah, conflict, notFound, ok, paged, pageArgs, pageQuery, parse } from "../lib/http";
import { requirePerm } from "../middleware/auth";
import { audit } from "../lib/audit";
import { cached } from "../lib/cache";
import { dashboardSummary } from "../services/dashboard";

/** Cross-cutting operational endpoints: dashboard, audit, notifications, jobs. */
export const router = Router();

router.get("/dashboard/summary", requirePerm("dashboard:read"), ah(async (_req, res) => ok(res, await cached("dashboard:summary", 30, dashboardSummary))));

router.get("/audit-logs", requirePerm("audit:read"), ah(async (req, res) => {
  const p = parse(pageQuery.extend({ entity: z.string().max(40).optional(), entityId: z.string().optional(), userId: z.string().optional() }), req.query);
  const where: any = { ...(p.entity ? { entity: p.entity } : {}), ...(p.entityId ? { entityId: p.entityId } : {}), ...(p.userId ? { userId: p.userId } : {}), ...(p.q ? { action: { contains: p.q, mode: "insensitive" } } : {}) };
  const [rows, total] = await Promise.all([prisma.auditLog.findMany({ where, skip: (p.page - 1) * p.pageSize, take: p.pageSize, orderBy: { id: p.order } }), prisma.auditLog.count({ where })]);
  const users = await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId!).filter(Boolean) } }, select: { id: true, name: true, email: true } });
  paged(res, rows.map((r) => ({ ...r, user: users.find((u) => u.id === r.userId) ?? null })), total, p);
}));

router.get("/notifications", ah(async (req, res) => {
  ok(res, await prisma.notification.findMany({ where: { userId: req.user!.id }, orderBy: { createdAt: "desc" }, take: 50 }));
}));
router.post("/notifications/:id/read", ah(async (req, res) => {
  const r = await prisma.notification.updateMany({ where: { id: req.params.id, userId: req.user!.id }, data: { readAt: new Date() } });
  if (!r.count) throw notFound("Notification");
  ok(res, { read: true });
}));

router.get("/jobs", requirePerm("job:manage"), ah(async (req, res) => {
  const p = parse(pageQuery, req.query);
  const where: any = p.status ? { status: p.status } : {};
  const [rows, total] = await Promise.all([prisma.job.findMany({ where, ...pageArgs(p, ["createdAt", "runAt"]) }), prisma.job.count({ where })]);
  paged(res, rows, total, p);
}));

/** Controlled recovery path for failed jobs. */
router.post("/jobs/:id/retry", requirePerm("job:manage"), ah(async (req, res) => {
  const j = await prisma.job.findUnique({ where: { id: req.params.id } });
  if (!j) throw notFound("Job");
  if (j.status !== "FAILED") throw conflict("JOB_NOT_FAILED", "Only FAILED jobs can be retried");
  const u = await prisma.job.update({ where: { id: j.id }, data: { status: "QUEUED", attempts: 0, runAt: new Date(), lastError: null } });
  await audit(prisma, req, "JOB_RETRIED", "Job", j.id, { status: j.status }, { status: "QUEUED" });
  ok(res, u);
}));
