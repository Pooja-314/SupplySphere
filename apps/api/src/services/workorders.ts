import type { Request } from "express";
import type { Tx } from "../lib/prisma";
import { num, round3 } from "../lib/prisma";
import { badRequest, code, conflict, notFound } from "../lib/http";
import { postLedger, reserve, unreserve } from "../lib/inventory";
import { audit } from "../lib/audit";
import { loadConversions } from "../lib/units";
import { perUnit } from "./bom";
import type { WorkOrderStatus } from "../generated/prisma/enums";

type Ctx = Pick<Request, "user" | "requestId">;

/** Allowed state machine. Enforced here (backend), the UI only renders what this allows. */
export const WO_TRANSITIONS: Record<WorkOrderStatus, WorkOrderStatus[]> = {
  DRAFT: ["PLANNED", "CANCELLED"],
  PLANNED: ["MATERIALS_RESERVED", "ON_HOLD", "CANCELLED", "FAILED"],
  MATERIALS_RESERVED: ["RELEASED", "ON_HOLD", "CANCELLED"],
  RELEASED: ["IN_PROGRESS", "ON_HOLD", "CANCELLED", "FAILED"],
  IN_PROGRESS: ["COMPLETED", "ON_HOLD", "FAILED"],
  ON_HOLD: ["PLANNED", "MATERIALS_RESERVED", "RELEASED", "IN_PROGRESS", "CANCELLED"],
  FAILED: ["PLANNED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

export async function requirements(tx: Tx, woId: string) {
  const wo = await tx.workOrder.findUniqueOrThrow({ where: { id: woId }, include: { bomVersion: { include: { components: { include: { item: true } } } } } });
  const conv = await loadConversions(tx);
  return wo.bomVersion.components.map((c) => ({ itemId: c.itemId, sku: c.item.sku, unit: c.item.unitCode, unitCost: num(c.item.standardCost), qty: round3(perUnit(c, conv) * num(wo.qty)) }));
}

export async function availability(tx: Tx, woId: string) {
  const wo = await tx.workOrder.findUniqueOrThrow({ where: { id: woId } });
  const reqs = await requirements(tx, woId);
  const bal = await tx.stockBalance.findMany({ where: { warehouseId: wo.warehouseId, itemId: { in: reqs.map((r) => r.itemId) } } });
  return reqs.map((r) => {
    const b = bal.find((x) => x.itemId === r.itemId);
    const available = num(b?.onHand) - num(b?.reserved);
    return { ...r, available, shortage: Math.max(0, round3(r.qty - available)) };
  });
}

async function releaseReservations(tx: Tx, woId: string) {
  const rs = await tx.stockReservation.findMany({ where: { workOrderId: woId, status: "ACTIVE" } });
  for (const r of rs) await unreserve(tx, r.itemId, r.warehouseId, num(r.qty));
  await tx.stockReservation.updateMany({ where: { workOrderId: woId, status: "ACTIVE" }, data: { status: "RELEASED" } });
}

export interface TransitionOpts { note?: string; producedQty?: number; scrapQty?: number }

export async function transitionWorkOrder(tx: Tx, ctx: Ctx, id: string, to: WorkOrderStatus, o: TransitionOpts = {}) {
  // Row lock: concurrent transitions on the same work order are serialized.
  const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "WorkOrder" WHERE id = ${id} FOR UPDATE`;
  if (!locked) throw notFound("Work order");
  const wo = await tx.workOrder.findUniqueOrThrow({ where: { id }, include: { bomVersion: true } });
  const from = wo.status;
  if (!WO_TRANSITIONS[from].includes(to)) throw conflict("INVALID_TRANSITION", `Work order cannot move from ${from} to ${to}`, { allowed: WO_TRANSITIONS[from] });
  const userId = ctx.user?.id ?? null;
  const data: any = { status: to };

  if (from === "ON_HOLD") {
    // Resume only to the state we paused from.
    const last = await tx.workOrderEvent.findFirst({ where: { workOrderId: id, toStatus: "ON_HOLD" }, orderBy: { createdAt: "desc" } });
    if (to !== "CANCELLED" && last?.fromStatus && last.fromStatus !== to) throw conflict("INVALID_RESUME", `Work order must resume to ${last.fromStatus}`);
    data.holdReason = null;
  }
  if (to === "PLANNED" && from !== "ON_HOLD") {
    if (wo.bomVersion.status !== "ACTIVE") throw conflict("BOM_NOT_ACTIVE", "Work order BOM version is not active");
    if (from === "FAILED") data.holdReason = null;
  }
  if (to === "MATERIALS_RESERVED" && from !== "ON_HOLD") {
    // All-or-nothing: any shortage throws and the whole transaction (incl. earlier reservations) rolls back.
    const reqs = await requirements(tx, id);
    const shortages: any[] = [];
    for (const r of reqs) {
      if (!(await reserve(tx, r.itemId, wo.warehouseId, r.qty))) shortages.push(r);
      else await tx.stockReservation.create({ data: { workOrderId: id, itemId: r.itemId, warehouseId: wo.warehouseId, qty: r.qty } });
    }
    if (shortages.length) throw conflict("INSUFFICIENT_MATERIAL", `Materials cannot be fully reserved: ${shortages.map((s) => s.sku).join(", ")}`, { shortages: (await availability(tx, id)).filter((a) => a.shortage > 0) });
  }
  if (to === "IN_PROGRESS" && from === "RELEASED") {
    // Issue = consume reserved stock into WIP.
    const rs = await tx.stockReservation.findMany({ where: { workOrderId: id, status: "ACTIVE" } });
    for (const r of rs) {
      await unreserve(tx, r.itemId, r.warehouseId, num(r.qty));
      await postLedger(tx, { itemId: r.itemId, warehouseId: r.warehouseId, qty: -num(r.qty), type: "ISSUE", refType: "WorkOrder", refId: id, userId, note: `Issued to ${wo.number}` });
      await tx.materialIssue.create({ data: { workOrderId: id, itemId: r.itemId, warehouseId: r.warehouseId, qty: r.qty } });
    }
    await tx.stockReservation.updateMany({ where: { workOrderId: id, status: "ACTIVE" }, data: { status: "CONSUMED" } });
    data.actualStart = new Date();
  }
  if (to === "COMPLETED") {
    const produced = o.producedQty ?? num(wo.qty);
    const scrap = o.scrapQty ?? 0;
    if (produced <= 0) throw badRequest("producedQty must be > 0");
    if (produced + scrap > num(wo.qty) * 1.1) throw badRequest("Produced + scrap exceeds planned quantity by more than 10%");
    const issued = await tx.materialIssue.findMany({ where: { workOrderId: id } });
    const items = await tx.item.findMany({ where: { id: { in: issued.map((i) => i.itemId) } } });
    const materialCost = issued.reduce((s, i) => s + num(i.qty) * num(items.find((x) => x.id === i.itemId)?.standardCost), 0);
    const batch = await tx.batch.create({ data: { code: code("FG"), itemId: wo.productId, workOrderId: id } });
    await postLedger(tx, { itemId: wo.productId, warehouseId: wo.warehouseId, qty: produced, type: "PRODUCTION_OUTPUT", refType: "WorkOrder", refId: id, unitCost: round3(materialCost / produced), batchId: batch.id, userId, note: `Output of ${wo.number}` });
    await tx.qualityInspection.create({ data: { number: code("QI"), type: "FINAL", batchId: batch.id, sampleSize: Math.min(Math.ceil(produced * 0.05), 20) } });
    Object.assign(data, { producedQty: produced, scrapQty: scrap, actualEnd: new Date() });
  }
  if (to === "ON_HOLD") data.holdReason = o.note ?? "On hold";
  if (to === "FAILED") data.holdReason = o.note ?? "Failed";
  if (to === "CANCELLED" || to === "FAILED") await releaseReservations(tx, id);

  const updated = await tx.workOrder.update({ where: { id }, data });
  await tx.workOrderEvent.create({ data: { workOrderId: id, fromStatus: from, toStatus: to, note: o.note, userId } });
  await audit(tx, ctx, "WO_TRANSITION", "WorkOrder", id, { status: from }, { status: to, ...o });
  return updated;
}

/** In-progress partial output reporting (does not move stock until completion). */
export async function reportProgress(tx: Tx, ctx: Ctx, id: string, producedQty: number) {
  const wo = await tx.workOrder.findUnique({ where: { id } });
  if (!wo) throw notFound("Work order");
  if (wo.status !== "IN_PROGRESS") throw conflict("INVALID_STATE", "Progress can only be reported for IN_PROGRESS work orders");
  if (producedQty < 0 || producedQty > num(wo.qty) * 1.1) throw badRequest("producedQty out of range");
  const u = await tx.workOrder.update({ where: { id }, data: { producedQty } });
  await tx.workOrderEvent.create({ data: { workOrderId: id, toStatus: "IN_PROGRESS", note: `Progress: ${producedQty}/${num(wo.qty)}`, userId: ctx.user?.id } });
  return u;
}

/** Daily load per work center vs capacity (units/day), spread evenly over planned days. */
export async function capacityLoad(tx: Tx, workCenterId?: string, from = new Date(Date.now() - 864e5 * 3), days = 21) {
  const wcs = await tx.workCenter.findMany({ where: workCenterId ? { id: workCenterId } : {} });
  const wos = await tx.workOrder.findMany({ where: { workCenterId: { in: wcs.map((w) => w.id) }, status: { in: ["PLANNED", "MATERIALS_RESERVED", "RELEASED", "IN_PROGRESS", "ON_HOLD"] } } });
  const day0 = new Date(from.toISOString().slice(0, 10));
  return wcs.map((wc) => {
    const load: number[] = Array(days).fill(0);
    for (const w of wos.filter((x) => x.workCenterId === wc.id)) {
      const s = Math.floor((new Date(w.plannedStart.toISOString().slice(0, 10)).getTime() - day0.getTime()) / 864e5);
      const e = Math.floor((new Date(w.plannedEnd.toISOString().slice(0, 10)).getTime() - day0.getTime()) / 864e5);
      const span = Math.max(1, e - s + 1);
      const remaining = Math.max(0, num(w.qty) - num(w.producedQty));
      for (let d = s; d <= e; d++) if (d >= 0 && d < days) load[d] += remaining / span;
    }
    return {
      workCenterId: wc.id, code: wc.code, name: wc.name, capacityPerDay: wc.capacityPerDay,
      days: load.map((l, i) => ({ date: new Date(day0.getTime() + i * 864e5).toISOString().slice(0, 10), load: round3(l), utilization: round3((l / wc.capacityPerDay) * 100) })),
    };
  });
}

/**
 * Finite-capacity resequencing: orders by priority then planned start. An order shares a day only if it
 * fits the remaining capacity; larger orders get consecutive dedicated days. Returns the plan (not persisted).
 */
export function resequence(wos: { id: string; priority: number; plannedStart: Date; qty: number }[], capacityPerDay: number, start: Date) {
  const sorted = [...wos].sort((a, b) => a.priority - b.priority || a.plannedStart.getTime() - b.plannedStart.getTime());
  const day0 = new Date(start.toISOString().slice(0, 10)).getTime();
  const at = (d: number) => new Date(day0 + d * 864e5);
  let day = 0, used = 0;
  return sorted.map((w) => {
    if (w.qty <= capacityPerDay - used) {
      used += w.qty;
      return { id: w.id, plannedStart: at(day), plannedEnd: at(day) };
    }
    if (used > 0) { day++; used = 0; }
    const span = Math.ceil(w.qty / capacityPerDay);
    const s = day, e = day + span - 1;
    if (span > 1) { day = e + 1; used = 0; } else used = w.qty;
    return { id: w.id, plannedStart: at(s), plannedEnd: at(e) };
  });
}
