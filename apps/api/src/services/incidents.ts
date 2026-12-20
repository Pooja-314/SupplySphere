import type { Request } from "express";
import type { Tx } from "../lib/prisma";
import { num, round3 } from "../lib/prisma";
import { code, conflict } from "../lib/http";
import { postLedger, reconciliation, reverseLedger } from "../lib/inventory";
import { audit, notify } from "../lib/audit";
import { createPo, receiveGoods } from "./procurement";
import { availability, capacityLoad, resequence, transitionWorkOrder } from "./workorders";
import { activateVersion, validateVersion } from "./bom";
import { enqueue } from "../lib/jobs";

/**
 * Controlled incident simulation. Every scenario runs ONLY against the sandbox warehouse "SIM",
 * the sandbox work center "SIM-WC" and the sandbox product "SIM-FG-01", all excluded from
 * dashboards and analytics. Real business records are never altered.
 */
type Ctx = Pick<Request, "user" | "requestId">;
interface Repro { title: string; severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL"; category: string; description: string; affectedEntities: { type: string; id: string; label: string }[]; evidence: unknown[] }
interface Scenario {
  reproduce(tx: Tx, ctx: Ctx): Promise<Repro>;
  inspect(tx: Tx, inc: IncidentRow): Promise<{ healthy: boolean; findings: unknown; rootCause: string }>;
  correct(tx: Tx, ctx: Ctx, inc: IncidentRow): Promise<string>;
}
type IncidentRow = { id: string; code: string; affectedEntities: any };

export async function sandbox(tx: Tx) {
  const wh = await tx.warehouse.findUnique({ where: { code: "SIM" } });
  const wc = await tx.workCenter.findUnique({ where: { code: "SIM-WC" } });
  const product = await tx.item.findUnique({ where: { sku: "SIM-FG-01" } });
  if (!wh?.isSandbox || !wc || !product) throw conflict("SANDBOX_MISSING", "Sandbox records missing; run the seed");
  return { wh, wc, product };
}
const ent = (inc: IncidentRow, type: string) => (inc.affectedEntities as any[]).filter((e) => e.type === type).map((e) => e.id as string);
const firstRaw = (tx: Tx) => tx.item.findFirstOrThrow({ where: { type: "RAW", sku: { not: { startsWith: "SIM-" } } }, orderBy: { sku: "asc" } });

export const SCENARIOS: Record<string, Scenario> = {
  STOCK_MISMATCH: {
    async reproduce(tx, ctx) {
      const { wh } = await sandbox(tx);
      const item = await firstRaw(tx);
      const l = await postLedger(tx, { itemId: item.id, warehouseId: wh.id, qty: 100, type: "OPENING", refType: "IncidentSim", refId: "STOCK_MISMATCH", userId: ctx.user?.id, note: "Sandbox opening balance" });
      // Simulated failure: projection updated without a ledger row (e.g. legacy direct write).
      await tx.$executeRaw`UPDATE "StockBalance" SET "onHand" = "onHand" - 7 WHERE "itemId" = ${item.id} AND "warehouseId" = ${wh.id}`;
      return {
        title: `Stock mismatch for ${item.sku} in SIM`, severity: "HIGH", category: "INVENTORY",
        description: "Cycle count shows physical/projected stock 7 units below the ledger total. Reservations may be computed from a wrong balance.",
        affectedEntities: [{ type: "Item", id: item.id, label: item.sku }, { type: "Warehouse", id: wh.id, label: wh.code }, { type: "StockLedger", id: l.id.toString(), label: `Ledger #${l.id}` }],
        evidence: [{ kind: "reconciliation", rows: await reconciliation(tx, wh.id) }],
      };
    },
    async inspect(tx, inc) {
      const [itemId] = ent(inc, "Item"), [whId] = ent(inc, "Warehouse");
      const rows = (await reconciliation(tx, whId)).filter((r) => r.itemId === itemId);
      return { healthy: rows.length === 0, findings: rows, rootCause: "StockBalance projection was decremented outside postLedger(), so it diverged from the immutable ledger (source of truth)." };
    },
    async correct(tx, ctx, inc) {
      const [itemId] = ent(inc, "Item"), [whId] = ent(inc, "Warehouse");
      // Ledger is authoritative: rebuild the projection from it (ledger is never edited).
      await tx.$executeRaw`UPDATE "StockBalance" b SET "onHand" = COALESCE((SELECT SUM(qty) FROM "StockLedger" l WHERE l."itemId" = b."itemId" AND l."warehouseId" = b."warehouseId"),0)
        WHERE b."itemId" = ${itemId} AND b."warehouseId" = ${whId}`;
      await audit(tx, ctx, "PROJECTION_REBUILT", "StockBalance", `${itemId}:${whId}`, null, { incident: inc.code });
      return "Rebuilt StockBalance for the affected item/warehouse from the ledger. Prevention: all stock writes go through postLedger(); nightly reconciliation job alerts on drift.";
    },
  },

  FAILED_WORK_ORDER: {
    async reproduce(tx, ctx) {
      const { wh, wc, product } = await sandbox(tx);
      const v = await tx.bomVersion.findFirstOrThrow({ where: { status: "ACTIVE", bom: { productId: product.id } } });
      const wo = await tx.workOrder.create({ data: { number: code("WO-SIM"), productId: product.id, bomVersionId: v.id, warehouseId: wh.id, workCenterId: wc.id, qty: 50, plannedStart: new Date(), plannedEnd: new Date(Date.now() + 864e5), createdById: ctx.user!.id } });
      await transitionWorkOrder(tx, ctx, wo.id, "PLANNED");
      const shortages = (await availability(tx, wo.id)).filter((a) => a.shortage > 0);
      await transitionWorkOrder(tx, ctx, wo.id, "FAILED", { note: `Material reservation failed: ${shortages.map((s) => `${s.sku} short ${s.shortage}`).join(", ")}` });
      return {
        title: `Work order ${wo.number} failed at material reservation`, severity: "HIGH", category: "PRODUCTION",
        description: "Reservation for the work order failed because component stock in the issuing warehouse is insufficient; the order was moved to FAILED.",
        affectedEntities: [{ type: "WorkOrder", id: wo.id, label: wo.number }, { type: "Warehouse", id: wh.id, label: wh.code }],
        evidence: [{ kind: "shortages", rows: shortages }],
      };
    },
    async inspect(tx, inc) {
      const [woId] = ent(inc, "WorkOrder");
      const wo = await tx.workOrder.findUniqueOrThrow({ where: { id: woId }, include: { events: { orderBy: { createdAt: "asc" } } } });
      const mat = await availability(tx, woId);
      return { healthy: wo.status === "MATERIALS_RESERVED", findings: { status: wo.status, holdReason: wo.holdReason, materials: mat, events: wo.events }, rootCause: "Components were never replenished into the issuing warehouse before planning; MRP shortage was not actioned." };
    },
    async correct(tx, ctx, inc) {
      const [woId] = ent(inc, "WorkOrder");
      const short = (await availability(tx, woId)).filter((a) => a.shortage > 0);
      const wo = await tx.workOrder.findUniqueOrThrow({ where: { id: woId } });
      for (const s of short) await postLedger(tx, { itemId: s.itemId, warehouseId: wo.warehouseId, qty: s.shortage, type: "TRANSFER_IN", refType: "IncidentCorrection", refId: inc.id, userId: ctx.user?.id, note: `Replenishment for ${inc.code}` });
      await transitionWorkOrder(tx, ctx, woId, "PLANNED", { note: `Re-planned after ${inc.code}` });
      await transitionWorkOrder(tx, ctx, woId, "MATERIALS_RESERVED", { note: "Reservation retried" });
      return `Replenished ${short.length} short component(s) into the sandbox warehouse, re-planned the work order and re-ran the atomic reservation.`;
    },
  },

  INCORRECT_BOM: {
    async reproduce(tx, ctx) {
      const { product } = await sandbox(tx);
      const bom = await tx.bom.findFirstOrThrow({ where: { productId: product.id } });
      const active = await tx.bomVersion.findFirstOrThrow({ where: { bomId: bom.id, status: "ACTIVE" }, include: { components: true } });
      const last = await tx.bomVersion.findFirstOrThrow({ where: { bomId: bom.id }, orderBy: { version: "desc" } });
      const bad = await tx.bomVersion.create({
        data: { bomId: bom.id, version: last.version + 1, effectiveFrom: new Date(), notes: "Imported revision (unit entered as pcs per 10)", components: { create: active.components.map((c, i) => ({ itemId: c.itemId, qty: i === 0 ? num(c.qty) * 10 : num(c.qty), unitCode: c.unitCode, scrapPct: c.scrapPct })) } },
      });
      await activateVersion(tx, bad.id, true); // force: simulates a legacy import that bypassed validation
      await audit(tx, ctx, "BOM_VERSION_ACTIVATED", "BomVersion", bad.id, null, { forced: true, incidentSim: true });
      return {
        title: `Incorrect BOM ${bom.code} v${bad.version} activated`, severity: "MEDIUM", category: "ENGINEERING",
        description: "A BOM revision with a 10x component quantity was activated, inflating MRP gross requirements and material cost.",
        affectedEntities: [{ type: "Bom", id: bom.id, label: bom.code }, { type: "BomVersion", id: bad.id, label: `v${bad.version}` }, { type: "BomVersion", id: active.id, label: `v${active.version} (previous)` }],
        evidence: [{ kind: "validation", issues: await validateVersion(tx, bad.id) }],
      };
    },
    async inspect(tx, inc) {
      const [bomId] = ent(inc, "Bom");
      const active = await tx.bomVersion.findFirstOrThrow({ where: { bomId, status: "ACTIVE" } });
      const issues = await validateVersion(tx, active.id);
      return { healthy: !issues.some((i) => i.level === "error"), findings: { activeVersion: active.version, issues }, rootCause: "Revision imported with the wrong unit basis and activated without running BOM validation (anomaly check bypassed)." };
    },
    async correct(tx, ctx, inc) {
      const [bomId] = ent(inc, "Bom");
      const [, prevId] = ent(inc, "BomVersion");
      const prev = await tx.bomVersion.findUniqueOrThrow({ where: { id: prevId }, include: { components: true } });
      const last = await tx.bomVersion.findFirstOrThrow({ where: { bomId }, orderBy: { version: "desc" } });
      const fixed = await tx.bomVersion.create({ data: { bomId, version: last.version + 1, effectiveFrom: new Date(), notes: `Corrected revision for ${inc.code}`, components: { create: prev.components.map((c) => ({ itemId: c.itemId, qty: c.qty, unitCode: c.unitCode, scrapPct: c.scrapPct })) } } });
      await activateVersion(tx, fixed.id);
      await audit(tx, ctx, "BOM_VERSION_ACTIVATED", "BomVersion", fixed.id, null, { incident: inc.code });
      return `Created and activated corrected v${fixed.version} (validation passed); the bad revision is OBSOLETE and kept for history.`;
    },
  },

  SUPPLIER_DELAY: {
    async reproduce(tx, ctx) {
      const { wh } = await sandbox(tx);
      const item = await firstRaw(tx);
      const supplier = await tx.supplier.findFirstOrThrow({ where: { status: "ACTIVE" }, orderBy: { code: "asc" } });
      const po = await createPo(tx, ctx, { supplierId: supplier.id, warehouseId: wh.id, expectedDate: new Date(Date.now() - 5 * 864e5), lines: [{ itemId: item.id, qty: 200, unitPrice: num(item.standardCost) }] });
      await tx.purchaseOrder.update({ where: { id: po.id }, data: { status: "ACKNOWLEDGED", acknowledgedAt: new Date(Date.now() - 10 * 864e5), approvedById: ctx.user!.id } });
      return {
        title: `Supplier delivery delay on ${po.number}`, severity: "MEDIUM", category: "PROCUREMENT",
        description: `${supplier.name} has not delivered ${item.sku}; PO is 5 days past expected date with no ASN received.`,
        affectedEntities: [{ type: "PurchaseOrder", id: po.id, label: po.number }, { type: "Supplier", id: supplier.id, label: supplier.code }],
        evidence: [{ kind: "po", number: po.number, expectedDate: po.expectedDate, receipts: 0 }],
      };
    },
    async inspect(tx, inc) {
      const [poId] = ent(inc, "PurchaseOrder");
      const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: poId }, include: { receipts: true } });
      const daysLate = Math.floor((Date.now() - po.expectedDate.getTime()) / 864e5);
      return { healthy: po.expectedDate.getTime() >= Date.now() - 864e5 || po.status === "RECEIVED", findings: { status: po.status, expectedDate: po.expectedDate, daysLate, receipts: po.receipts.length }, rootCause: "Supplier capacity issue; no expedite/ASN follow-up existed for acknowledged-but-late POs." };
    },
    async correct(tx, ctx, inc) {
      const [poId] = ent(inc, "PurchaseOrder");
      const [supplierId] = ent(inc, "Supplier");
      const before = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: poId } });
      const newDate = new Date(Date.now() + 3 * 864e5);
      await tx.purchaseOrder.update({ where: { id: poId }, data: { expectedDate: newDate } });
      await audit(tx, ctx, "PO_EXPEDITED", "PurchaseOrder", poId, { expectedDate: before.expectedDate }, { expectedDate: newDate, incident: inc.code });
      await enqueue(tx, "RECALC_SUPPLIER_SCORE", { supplierId }, `score:${supplierId}:${inc.id}`);
      const planners = await tx.user.findMany({ where: { role: "PRODUCTION_PLANNER" }, select: { id: true } });
      await notify(tx, planners.map((p) => p.id), `PO ${before.number} rescheduled`, `Supplier confirmed delivery ${newDate.toISOString().slice(0, 10)}; re-run MRP.`);
      return "Recorded supplier-confirmed revised date (+3 days), queued supplier score recalculation, notified planners to re-run MRP.";
    },
  },

  DUPLICATE_GOODS_RECEIPT: {
    async reproduce(tx, ctx) {
      const { wh } = await sandbox(tx);
      const item = await firstRaw(tx);
      const supplier = await tx.supplier.findFirstOrThrow({ where: { status: "ACTIVE" }, orderBy: { code: "asc" } });
      const po = await createPo(tx, ctx, { supplierId: supplier.id, warehouseId: wh.id, expectedDate: new Date(), lines: [{ itemId: item.id, qty: 100, unitPrice: num(item.standardCost) }] });
      await tx.purchaseOrder.update({ where: { id: po.id }, data: { status: "APPROVED", approvedById: ctx.user!.id } });
      const simCtx = { ...ctx, user: { ...ctx.user!, role: "ADMIN" as const } };
      const gr = await receiveGoods(tx, simCtx, { poId: po.id, deliveryNote: `DN-SIM-${po.number}`, lines: [{ poLineId: po.lines[0].id, receivedQty: 40 }] });
      let guard = "not tested";
      try { await receiveGoods(tx, simCtx, { poId: po.id, deliveryNote: `DN-SIM-${po.number}`, lines: [{ poLineId: po.lines[0].id, receivedQty: 40 }] }); guard = "NOT BLOCKED"; }
      catch (e: any) { guard = `API guard blocked re-post: ${e.code ?? e.message}`; }
      // Simulated legacy data: a duplicate RECEIPT ledger row posted by an old client retry before the guard existed.
      const original = await tx.stockLedger.findFirstOrThrow({ where: { refType: "GoodsReceipt", refId: gr.id } });
      const dup = await postLedger(tx, { itemId: original.itemId, warehouseId: original.warehouseId, qty: num(original.qty), type: "RECEIPT", refType: "GoodsReceipt", refId: gr.id, unitCost: num(original.unitCost), batchId: original.batchId, note: "Legacy retry (duplicate)" });
      return {
        title: `Duplicate goods receipt ledger entry for ${gr.number}`, severity: "CRITICAL", category: "INVENTORY",
        description: "Receipt quantity was posted twice to the stock ledger, overstating inventory by 40 units and risking payment of a duplicate invoice.",
        affectedEntities: [{ type: "GoodsReceipt", id: gr.id, label: gr.number }, { type: "PurchaseOrder", id: po.id, label: po.number }, { type: "StockLedger", id: dup.id.toString(), label: `Ledger #${dup.id} (duplicate)` }],
        evidence: [{ kind: "ledger", rows: [original.id.toString(), dup.id.toString()] }, { kind: "guard", result: guard }],
      };
    },
    async inspect(tx, inc) {
      const [grId] = ent(inc, "GoodsReceipt");
      const accepted = num((await tx.goodsReceiptLine.aggregate({ where: { receiptId: grId }, _sum: { receivedQty: true } }))._sum.receivedQty) - num((await tx.goodsReceiptLine.aggregate({ where: { receiptId: grId }, _sum: { rejectedQty: true } }))._sum.rejectedQty);
      const ledgerQty = num((await tx.stockLedger.aggregate({ where: { refType: "GoodsReceipt", refId: grId }, _sum: { qty: true } }))._sum.qty);
      const rows = await tx.stockLedger.findMany({ where: { refType: "GoodsReceipt", refId: grId }, orderBy: { id: "asc" } });
      return { healthy: round3(ledgerQty) === round3(accepted), findings: { acceptedQty: accepted, ledgerQty, entries: rows }, rootCause: "Client retried a timed-out receipt POST; before idempotency keys and UNIQUE(poId, deliveryNote), the retry posted a second ledger row." };
    },
    async correct(tx, ctx, inc) {
      const [dupId] = ent(inc, "StockLedger");
      const r = await reverseLedger(tx, BigInt(dupId), ctx.user?.id ?? null, `Compensating entry for ${inc.code}`);
      await audit(tx, ctx, "LEDGER_REVERSED", "StockLedger", dupId, null, { reversalId: r.id.toString(), incident: inc.code });
      return `Posted compensating REVERSAL ledger #${r.id} for the duplicate row (history preserved). Guard: Idempotency-Key + UNIQUE(poId, deliveryNote).`;
    },
  },

  PRODUCTION_QUEUE_BACKLOG: {
    async reproduce(tx, ctx) {
      const { wh, wc, product } = await sandbox(tx);
      const v = await tx.bomVersion.findFirstOrThrow({ where: { status: "ACTIVE", bom: { productId: product.id } } });
      const today = new Date(new Date().toISOString().slice(0, 10));
      const wos = [];
      for (let i = 0; i < 6; i++) {
        wos.push(await tx.workOrder.create({ data: { number: code("WO-SIM"), productId: product.id, bomVersionId: v.id, warehouseId: wh.id, workCenterId: wc.id, qty: 80, priority: (i % 3) + 1, status: "PLANNED", plannedStart: today, plannedEnd: today, createdById: ctx.user!.id } }));
      }
      const load = (await capacityLoad(tx, wc.id, today, 7))[0];
      return {
        title: `Production queue backlog on ${wc.code}`, severity: "HIGH", category: "PRODUCTION",
        description: `${wos.length} work orders (480 units) scheduled on one day against capacity ${wc.capacityPerDay}/day.`,
        affectedEntities: [{ type: "WorkCenter", id: wc.id, label: wc.code }, ...wos.map((w) => ({ type: "WorkOrder", id: w.id, label: w.number }))],
        evidence: [{ kind: "capacity", peak: Math.max(...load.days.map((d) => d.utilization)), days: load.days }],
      };
    },
    async inspect(tx, inc) {
      const [wcId] = ent(inc, "WorkCenter");
      const ids = ent(inc, "WorkOrder");
      const wc = await tx.workCenter.findUniqueOrThrow({ where: { id: wcId } });
      const wos = await tx.workOrder.findMany({ where: { id: { in: ids } } });
      const byDay = new Map<string, number>();
      for (const w of wos) {
        const span = Math.max(1, Math.round((w.plannedEnd.getTime() - w.plannedStart.getTime()) / 864e5) + 1);
        for (let d = 0; d < span; d++) { const k = new Date(w.plannedStart.getTime() + d * 864e5).toISOString().slice(0, 10); byDay.set(k, (byDay.get(k) ?? 0) + num(w.qty) / span); }
      }
      const peak = Math.max(...byDay.values());
      return { healthy: peak <= wc.capacityPerDay + 0.001, findings: { capacityPerDay: wc.capacityPerDay, peakLoad: round3(peak), byDay: Object.fromEntries(byDay) }, rootCause: "Orders were released with infinite-capacity scheduling (all on the requested date), ignoring work center capacity." };
    },
    async correct(tx, ctx, inc) {
      const [wcId] = ent(inc, "WorkCenter");
      const wc = await tx.workCenter.findUniqueOrThrow({ where: { id: wcId } });
      const wos = await tx.workOrder.findMany({ where: { id: { in: ent(inc, "WorkOrder") } } });
      const plan = resequence(wos.map((w) => ({ id: w.id, priority: w.priority, plannedStart: w.plannedStart, qty: num(w.qty) })), wc.capacityPerDay, new Date());
      for (const p of plan) await tx.workOrder.update({ where: { id: p.id }, data: { plannedStart: p.plannedStart, plannedEnd: p.plannedEnd } });
      await audit(tx, ctx, "WO_RESEQUENCED", "WorkCenter", wcId, null, { incident: inc.code, plan });
      return `Re-sequenced ${plan.length} work orders by priority with finite capacity (${wc.capacityPerDay}/day); last order now ends ${plan.at(-1)!.plannedEnd.toISOString().slice(0, 10)}.`;
    },
  },
};

export const SCENARIO_KEYS = Object.keys(SCENARIOS) as [string, ...string[]];

export async function simulate(tx: Tx, ctx: Ctx, scenario: string) {
  const r = await SCENARIOS[scenario].reproduce(tx, ctx);
  const count = await tx.incident.count();
  const inc = await tx.incident.create({
    data: { code: `INC-${String(count + 1).padStart(4, "0")}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`, scenario, title: r.title, severity: r.severity, category: r.category, description: r.description, affectedEntities: r.affectedEntities as any, evidence: r.evidence as any, assignedToId: ctx.user?.id },
  });
  await tx.incidentEvent.create({ data: { incidentId: inc.id, kind: "DETECTED", message: "Incident reproduced in sandbox and detected", userId: ctx.user?.id } });
  await audit(tx, ctx, "INCIDENT_SIMULATED", "Incident", inc.id, null, { scenario });
  return inc;
}

export async function inspectIncident(tx: Tx, inc: IncidentRow & { scenario: string }) {
  return SCENARIOS[inc.scenario].inspect(tx, inc);
}

export async function correctIncident(tx: Tx, ctx: Ctx, inc: IncidentRow & { scenario: string; status: string }) {
  if (inc.status === "RESOLVED") throw conflict("ALREADY_RESOLVED", "Incident already resolved");
  const before = await SCENARIOS[inc.scenario].inspect(tx, inc);
  if (before.healthy) throw conflict("NOTHING_TO_CORRECT", "Inspection shows no defect to correct");
  const action = await SCENARIOS[inc.scenario].correct(tx, ctx, inc);
  await tx.incident.update({ where: { id: inc.id }, data: { correctiveAction: action, rootCause: before.rootCause, status: "INVESTIGATING" } });
  await tx.incidentEvent.create({ data: { incidentId: inc.id, kind: "CORRECTED", message: action, userId: ctx.user?.id } });
  await audit(tx, ctx, "INCIDENT_CORRECTED", "Incident", inc.id, null, { action });
  return action;
}

export async function verifyIncident(tx: Tx, ctx: Ctx, inc: IncidentRow & { scenario: string }) {
  const r = await SCENARIOS[inc.scenario].inspect(tx, inc);
  await tx.incidentEvent.create({ data: { incidentId: inc.id, kind: r.healthy ? "VERIFIED" : "VERIFY_FAILED", message: r.healthy ? "Verification passed: defect no longer present" : "Verification failed: defect still present", userId: ctx.user?.id } });
  if (r.healthy) await tx.incident.update({ where: { id: inc.id }, data: { status: "RESOLVED", resolvedAt: new Date() } });
  await audit(tx, ctx, r.healthy ? "INCIDENT_RESOLVED" : "INCIDENT_VERIFY_FAILED", "Incident", inc.id, null, r.findings);
  return r;
}

