import type { Tx } from "../lib/prisma";
import { prisma, num, round3 } from "../lib/prisma";
import { conflict, notFound } from "../lib/http";
import { ConversionTable, convertWith, loadConversions } from "../lib/units";

type Db = Tx | typeof prisma;
export const activeVersionOf = (db: Db, productId: string) =>
  db.bomVersion.findFirst({ where: { status: "ACTIVE", bom: { productId } }, include: { components: { include: { item: true } } } });

/** Component qty per one parent unit, in the component item's stock unit, including scrap. */
export function perUnit(c: { qty: unknown; unitCode: string; scrapPct: unknown; item: { unitCode: string } }, conv: ConversionTable) {
  return convertWith(conv, num(c.qty), c.unitCode, c.item.unitCode) * (1 + num(c.scrapPct) / 100);
}

/** Pure cycle check over a product -> components graph. Returns the cycle path or null. */
export function findCycle(graph: Map<string, string[]>, start: string): string[] | null {
  const stack: string[] = [];
  const onPath = new Set<string>();
  const done = new Set<string>();
  const dfs = (n: string): string[] | null => {
    if (onPath.has(n)) return [...stack.slice(stack.indexOf(n)), n];
    if (done.has(n)) return null;
    onPath.add(n); stack.push(n);
    for (const m of graph.get(n) ?? []) { const c = dfs(m); if (c) return c; }
    onPath.delete(n); stack.pop(); done.add(n);
    return null;
  };
  return dfs(start);
}

export interface BomIssue { level: "error" | "warning"; code: string; message: string }

/** Validation run before activation: structure, units, cycles, and anomaly vs previous version. */
export async function validateVersion(db: Db, versionId: string): Promise<BomIssue[]> {
  const v = await db.bomVersion.findUnique({ where: { id: versionId }, include: { bom: true, components: { include: { item: true } } } });
  if (!v) throw notFound("BOM version");
  const issues: BomIssue[] = [];
  const conv = await loadConversions(db);
  if (!v.components.length) issues.push({ level: "error", code: "EMPTY", message: "BOM has no components" });
  for (const c of v.components) {
    if (c.itemId === v.bom.productId) issues.push({ level: "error", code: "SELF_REFERENCE", message: `${c.item.sku} references its own product` });
    if (num(c.qty) <= 0) issues.push({ level: "error", code: "NON_POSITIVE_QTY", message: `${c.item.sku} qty must be > 0` });
    if (c.item.type === "FINISHED" && !(await activeVersionOf(db, c.itemId))) issues.push({ level: "warning", code: "NO_SUB_BOM", message: `${c.item.sku} is finished goods without an active BOM` });
    try { convertWith(conv, 1, c.unitCode, c.item.unitCode); } catch { issues.push({ level: "error", code: "UNIT_MISMATCH", message: `No conversion ${c.unitCode} -> ${c.item.unitCode} for ${c.item.sku}` }); }
  }
  // Cycle detection over all ACTIVE BOMs plus this candidate version.
  const actives = await db.bomVersion.findMany({ where: { status: "ACTIVE" }, include: { bom: true, components: true } });
  const graph = new Map<string, string[]>();
  for (const a of actives) if (a.bom.productId !== v.bom.productId) graph.set(a.bom.productId, a.components.map((c) => c.itemId));
  graph.set(v.bom.productId, v.components.map((c) => c.itemId));
  const cycle = findCycle(graph, v.bom.productId);
  if (cycle) {
    const skus = await db.item.findMany({ where: { id: { in: cycle } }, select: { id: true, sku: true } });
    issues.push({ level: "error", code: "CIRCULAR_DEPENDENCY", message: `Circular BOM: ${cycle.map((id) => skus.find((s) => s.id === id)?.sku ?? id).join(" -> ")}` });
  }
  // Anomaly guard (catches the "incorrect BOM" incident class): qty jump > 5x vs current active version.
  const prev = await db.bomVersion.findFirst({ where: { bomId: v.bomId, status: "ACTIVE", NOT: { id: v.id } }, include: { components: true } })
    ?? await db.bomVersion.findFirst({ where: { bomId: v.bomId, version: { lt: v.version }, status: "OBSOLETE" }, orderBy: { version: "desc" }, include: { components: true } });
  if (prev) for (const c of v.components) {
    const p = prev.components.find((x) => x.itemId === c.itemId);
    if (p && num(c.qty) / num(p.qty) > 5) issues.push({ level: "error", code: "QTY_ANOMALY", message: `${c.item.sku} qty ${num(c.qty)} is ${round3(num(c.qty) / num(p.qty))}x v${prev.version} (${num(p.qty)})` });
  }
  return issues;
}

export async function activateVersion(tx: Tx, versionId: string, force = false) {
  const issues = await validateVersion(tx, versionId);
  const errors = issues.filter((i) => i.level === "error" && !(force && i.code === "QTY_ANOMALY"));
  if (errors.length) throw conflict("BOM_INVALID", "BOM validation failed", errors);
  const v = await tx.bomVersion.findUniqueOrThrow({ where: { id: versionId } });
  if (v.status === "OBSOLETE") throw conflict("BOM_OBSOLETE", "Obsolete versions cannot be re-activated; create a new version");
  // Lock the BOM's versions so two activations cannot leave two ACTIVE rows.
  await tx.$queryRaw`SELECT id FROM "BomVersion" WHERE "bomId" = ${v.bomId} FOR UPDATE`;
  await tx.bomVersion.updateMany({ where: { bomId: v.bomId, status: "ACTIVE", NOT: { id: v.id } }, data: { status: "OBSOLETE", effectiveTo: new Date() } });
  return tx.bomVersion.update({ where: { id: v.id }, data: { status: "ACTIVE", effectiveFrom: new Date() } });
}

export interface ExplodedLine { level: number; itemId: string; sku: string; name: string; type: string; unit: string; qtyPer: number; totalQty: number; unitCost: number; extendedCost: number }

/** Multi-level explosion with cost roll-up (leaf items at standard cost). */
export async function explode(db: Db, productId: string, qty: number, conv?: ConversionTable, level = 1, seen = new Set<string>()): Promise<{ lines: ExplodedLine[]; materialCost: number }> {
  conv ??= await loadConversions(db);
  if (seen.has(productId)) throw conflict("CIRCULAR_DEPENDENCY", "Circular BOM detected during explosion");
  const v = await activeVersionOf(db, productId);
  if (!v) throw notFound("Active BOM for product");
  const lines: ExplodedLine[] = [];
  let materialCost = 0;
  for (const c of v.components) {
    const per = perUnit(c, conv);
    const total = round3(per * qty);
    const sub = c.item.type !== "RAW" ? await activeVersionOf(db, c.itemId) : null;
    if (sub) {
      const child = await explode(db, c.itemId, total, conv, level + 1, new Set([...seen, productId]));
      const unitCost = total ? child.materialCost / total : 0;
      lines.push({ level, itemId: c.itemId, sku: c.item.sku, name: c.item.name, type: c.item.type, unit: c.item.unitCode, qtyPer: round3(per), totalQty: total, unitCost: round3(unitCost), extendedCost: round3(child.materialCost) });
      lines.push(...child.lines);
      materialCost += child.materialCost;
    } else {
      const cost = num(c.item.standardCost);
      lines.push({ level, itemId: c.itemId, sku: c.item.sku, name: c.item.name, type: c.item.type, unit: c.item.unitCode, qtyPer: round3(per), totalQty: total, unitCost: cost, extendedCost: round3(total * cost) });
      materialCost += total * cost;
    }
  }
  return { lines, materialCost: Math.round(materialCost * 100) / 100 };
}
