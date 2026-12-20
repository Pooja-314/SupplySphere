import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { config } from "../config";
import { prisma } from "../lib/prisma";
import { AppError, forbidden } from "../lib/http";
import { can, Permission, WAREHOUSE_SCOPED } from "../lib/permissions";
import type { Role } from "../generated/prisma/enums";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  supplierId: string | null;
  approvalLimit: number | null;
  warehouseIds: string[];
}

declare module "express-serve-static-core" {
  interface Request {
    user?: AuthUser;
    requestId: string;
  }
}

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const h = req.headers.authorization;
    if (!h?.startsWith("Bearer ")) throw new AppError(401, "UNAUTHENTICATED", "Missing bearer token");
    let payload: { sub: string };
    try {
      payload = jwt.verify(h.slice(7), config.JWT_ACCESS_SECRET, { algorithms: ["HS256"] }) as { sub: string };
    } catch {
      throw new AppError(401, "INVALID_TOKEN", "Access token is invalid or expired");
    }
    // Re-read user each request so deactivation / role changes apply immediately.
    const u = await prisma.user.findUnique({ where: { id: payload.sub }, include: { warehouses: true } });
    if (!u || !u.active) throw new AppError(401, "INVALID_TOKEN", "User inactive");
    req.user = {
      id: u.id, email: u.email, name: u.name, role: u.role, supplierId: u.supplierId,
      approvalLimit: u.approvalLimit === null ? null : Number(u.approvalLimit),
      warehouseIds: u.warehouses.map((w) => w.warehouseId),
    };
    next();
  } catch (e) {
    next(e);
  }
}

export const requirePerm = (...perms: Permission[]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) return next(new AppError(401, "UNAUTHENTICATED", "Not authenticated"));
  if (!perms.every((p) => can(req.user!.role, p))) return next(forbidden());
  next();
};

/** Resource-level check: warehouse-scoped roles may only touch assigned warehouses. */
export function assertWarehouse(user: AuthUser, warehouseId: string) {
  if (WAREHOUSE_SCOPED.includes(user.role) && !user.warehouseIds.includes(warehouseId))
    throw forbidden("You are not assigned to this warehouse");
}
/** Prisma filter limiting rows to the user's warehouses (undefined = no restriction). */
export const warehouseFilter = (user: AuthUser) =>
  WAREHOUSE_SCOPED.includes(user.role) ? { in: user.warehouseIds } : undefined;
