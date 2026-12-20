import type { Role } from "../generated/prisma/enums";

export const PERMISSIONS = [
  "dashboard:read",
  "supplier:read", "supplier:write",
  "po:read", "po:write", "po:approve", "po:acknowledge",
  "receipt:write",
  "inventory:read", "inventory:write", "adjustment:create", "adjustment:approve",
  "bom:read", "bom:write", "mrp:run",
  "wo:read", "wo:write", "wo:execute",
  "quality:read", "quality:write", "quality:release",
  "dispatch:read", "dispatch:write",
  "integration:use", "analytics:read",
  "incident:read", "incident:manage",
  "audit:read", "user:manage", "job:manage",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const R: Record<Role, Permission[]> = {
  ADMIN: [...PERMISSIONS],
  PROCUREMENT_OFFICER: ["dashboard:read", "supplier:read", "supplier:write", "po:read", "po:write", "po:approve", "inventory:read", "bom:read", "mrp:run", "wo:read", "analytics:read", "integration:use", "incident:read", "dispatch:read", "quality:read"],
  SUPPLIER: ["po:read", "po:acknowledge", "supplier:read"],
  WAREHOUSE_OPERATOR: ["dashboard:read", "po:read", "receipt:write", "inventory:read", "inventory:write", "adjustment:create", "wo:read", "bom:read", "dispatch:read", "dispatch:write", "quality:read", "integration:use", "incident:read"],
  PRODUCTION_PLANNER: ["dashboard:read", "bom:read", "bom:write", "mrp:run", "wo:read", "wo:write", "wo:execute", "inventory:read", "quality:read", "po:read", "analytics:read", "incident:read", "incident:manage", "dispatch:read"],
  QUALITY_INSPECTOR: ["dashboard:read", "quality:read", "quality:write", "quality:release", "inventory:read", "wo:read", "dispatch:read", "bom:read", "incident:read"],
  FINANCE_OFFICER: ["dashboard:read", "po:read", "po:approve", "supplier:read", "inventory:read", "adjustment:approve", "analytics:read", "audit:read", "dispatch:read", "incident:read"],
};

export const can = (role: Role, p: Permission) => R[role].includes(p);
export const permissionsFor = (role: Role) => R[role];
export const matrix = () => R;
/** Roles whose warehouse access is limited to assigned warehouses (UserWarehouse rows). */
export const WAREHOUSE_SCOPED: Role[] = ["WAREHOUSE_OPERATOR"];
