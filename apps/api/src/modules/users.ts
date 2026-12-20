import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { ah, notFound, ok, parse, badRequest } from "../lib/http";
import { requirePerm } from "../middleware/auth";
import { matrix, PERMISSIONS } from "../lib/permissions";
import { audit } from "../lib/audit";

export const router = Router();

router.get("/permissions", ah(async (_req, res) => ok(res, { permissions: PERMISSIONS, roles: matrix() })));

router.get("/", requirePerm("user:manage"), ah(async (_req, res) => {
  const users = await prisma.user.findMany({
    orderBy: { email: "asc" },
    select: { id: true, email: true, name: true, role: true, active: true, approvalLimit: true, supplierId: true, plantId: true, warehouses: { select: { warehouseId: true } } },
  });
  ok(res, users.map((u) => ({ ...u, warehouseIds: u.warehouses.map((w) => w.warehouseId), warehouses: undefined })));
}));

router.patch("/:id", requirePerm("user:manage"), ah(async (req, res) => {
  const b = parse(z.object({
    role: z.enum(["ADMIN", "PROCUREMENT_OFFICER", "SUPPLIER", "WAREHOUSE_OPERATOR", "PRODUCTION_PLANNER", "QUALITY_INSPECTOR", "FINANCE_OFFICER"]).optional(),
    active: z.boolean().optional(),
    approvalLimit: z.number().nonnegative().max(1e9).nullable().optional(),
    warehouseIds: z.array(z.string()).max(50).optional(),
  }), req.body);
  const before = await prisma.user.findUnique({ where: { id: req.params.id }, include: { warehouses: true } });
  if (!before) throw notFound("User");
  if (before.id === req.user!.id && (b.active === false || (b.role && b.role !== "ADMIN"))) throw badRequest("You cannot demote or deactivate yourself");
  const after = await prisma.$transaction(async (tx) => {
    if (b.warehouseIds) {
      await tx.userWarehouse.deleteMany({ where: { userId: before.id } });
      await tx.userWarehouse.createMany({ data: b.warehouseIds.map((warehouseId) => ({ userId: before.id, warehouseId })) });
    }
    const u = await tx.user.update({ where: { id: before.id }, data: { role: b.role, active: b.active, approvalLimit: b.approvalLimit } });
    if (b.active === false) await tx.refreshToken.updateMany({ where: { userId: u.id, revokedAt: null }, data: { revokedAt: new Date() } });
    const { passwordHash: _a, ...safeBefore } = before;
    const { passwordHash: _b, ...safeAfter } = u;
    await audit(tx, req, "USER_UPDATED", "User", u.id, safeBefore, { ...safeAfter, warehouseIds: b.warehouseIds });
    return safeAfter;
  });
  ok(res, after);
}));
