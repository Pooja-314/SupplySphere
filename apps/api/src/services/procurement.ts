import type { Request } from "express";
import { Prisma, Tx, num, round3 } from "../lib/prisma";
import { AppError, badRequest, code, conflict, forbidden, notFound } from "../lib/http";
import { postLedger } from "../lib/inventory";
import { audit, notify } from "../lib/audit";
import type { AuthUser } from "../middleware/auth";
import { assertWarehouse } from "../middleware/auth";
import { enqueue } from "../lib/jobs";

type Ctx = Pick<Request, "user" | "requestId">;

export interface ReceiptInput {
  poId: string;
  deliveryNote: string;
  idempotencyKey?: string;
  lines: { poLineId: string; receivedQty: number; rejectedQty?: number; binId?: string; batchCode?: string }[];
}

/** Approval limit: ADMIN with null limit is unlimited; other roles with null limit cannot approve. */
export function assertApprovalLimit(user: AuthUser, total: number) {
  if (user.role === "ADMIN" && user.approvalLimit === null) return;
  const limit = user.approvalLimit ?? 0;
  if (total > limit) throw new AppError(403, "APPROVAL_LIMIT_EXCEEDED", `PO total ${total.toFixed(2)} exceeds your approval limit ${limit.toFixed(2)}`);
}

export async function createPo(tx: Tx, ctx: Ctx, b: { supplierId: string; warehouseId: string; expectedDate: Date; lines: { itemId: string; qty: number; unitPrice: number }[] }) {
  const supplier = await tx.supplier.findUnique({ where: { id: b.supplierId } });
  if (!supplier) throw notFound("Supplier");
  if (supplier.status === "SUSPENDED") throw conflict("SUPPLIER_SUSPENDED", "Cannot order from a suspended supplier");
  if (new Set(b.lines.map((l) => l.itemId)).size !== b.lines.length) throw badRequest("Duplicate items in PO lines");
  const total = Math.round(b.lines.reduce((s, l) => s + l.qty * l.unitPrice, 0) * 100) / 100;
  const po = await tx.purchaseOrder.create({
    data: {
      number: code("PO"), supplierId: b.supplierId, warehouseId: b.warehouseId, expectedDate: b.expectedDate, total, createdById: ctx.user!.id,
      lines: { create: b.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitPrice: l.unitPrice })) },
    },
    include: { lines: true },
  });
  await audit(tx, ctx, "PO_CREATED", "PurchaseOrder", po.id, null, po);
  return po;
}

const TRANSITIONS: Record<string, { from: string[]; to: string }> = {
  submit: { from: ["DRAFT"], to: "PENDING_APPROVAL" },
  approve: { from: ["PENDING_APPROVAL"], to: "APPROVED" },
  reject: { from: ["PENDING_APPROVAL"], to: "DRAFT" },
  acknowledge: { from: ["APPROVED"], to: "ACKNOWLEDGED" },
  cancel: { from: ["DRAFT", "PENDING_APPROVAL", "APPROVED", "ACKNOWLEDGED"], to: "CANCELLED" },
};

export async function transitionPo(tx: Tx, ctx: Ctx, id: string, action: keyof typeof TRANSITIONS, note?: string) {
  const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "PurchaseOrder" WHERE id = ${id} FOR UPDATE`;
  if (!locked) throw notFound("Purchase order");
  const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include: { lines: true } });
  const user = ctx.user!;
  if (user.role === "SUPPLIER" && po.supplierId !== user.supplierId) throw notFound("Purchase order");
  const t = TRANSITIONS[action];
  if (!t.from.includes(po.status)) throw conflict("INVALID_TRANSITION", `Cannot ${action} a PO in status ${po.status}`);
  if (action === "approve") {
    if (po.createdById === user.id && user.role !== "ADMIN") throw forbidden("Segregation of duties: you cannot approve your own PO");
    assertApprovalLimit(user, num(po.total));
  }
  if (action === "cancel" && po.lines.some((l) => num(l.receivedQty) > 0)) throw conflict("PO_HAS_RECEIPTS", "Cannot cancel a PO with receipts");
  const updated = await tx.purchaseOrder.update({
    where: { id },
    data: {
      status: t.to as any,
      ...(action === "approve" ? { approvedById: user.id } : {}),
      ...(action === "acknowledge" ? { acknowledgedAt: new Date() } : {}),
    },
  });
  await audit(tx, ctx, `PO_${action.toUpperCase()}`, "PurchaseOrder", id, { status: po.status }, { status: updated.status, note });
  if (action === "submit") {
    const approvers = await tx.user.findMany({ where: { role: { in: ["FINANCE_OFFICER", "ADMIN"] }, active: true }, select: { id: true } });
    await notify(tx, approvers.map((a) => a.id), `PO ${po.number} awaiting approval`, `Total ${num(po.total).toFixed(2)}`);
  }
  return updated;
}

/**
 * Goods receipt: one transaction locks the PO, validates open quantities, creates batches,
 * posts RECEIPT ledger rows for accepted qty, opens incoming inspections, and advances the PO.
 * Duplicates are blocked by UNIQUE(poId, deliveryNote) and UNIQUE(idempotencyKey).
 */
export async function receiveGoods(tx: Tx, ctx: Ctx, b: ReceiptInput) {
  const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "PurchaseOrder" WHERE id = ${b.poId} FOR UPDATE`;
  if (!locked) throw notFound("Purchase order");
  const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: b.poId }, include: { lines: true } });
  assertWarehouse(ctx.user!, po.warehouseId);
  if (!["APPROVED", "ACKNOWLEDGED", "PARTIALLY_RECEIVED"].includes(po.status))
    throw conflict("PO_NOT_RECEIVABLE", `PO in status ${po.status} cannot be received`);
  const dup = await tx.goodsReceipt.findFirst({ where: { OR: [{ poId: po.id, deliveryNote: b.deliveryNote }, ...(b.idempotencyKey ? [{ idempotencyKey: b.idempotencyKey }] : [])] } });
  if (dup) throw conflict("DUPLICATE_RECEIPT", `Delivery note ${b.deliveryNote} was already received as ${dup.number}`, { receiptId: dup.id });
  if (!b.lines.length) throw badRequest("At least one line is required");

  let receipt;
  try {
    receipt = await tx.goodsReceipt.create({ data: { number: code("GR"), poId: po.id, warehouseId: po.warehouseId, deliveryNote: b.deliveryNote, idempotencyKey: b.idempotencyKey, receivedById: ctx.user!.id } });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw conflict("DUPLICATE_RECEIPT", "Receipt already recorded");
    throw e;
  }
  for (const l of b.lines) {
    const pl = po.lines.find((x) => x.id === l.poLineId);
    if (!pl) throw badRequest(`PO line ${l.poLineId} does not belong to this PO`);
    const rejected = l.rejectedQty ?? 0;
    const accepted = round3(l.receivedQty - rejected);
    const open = round3(num(pl.qty) - num(pl.receivedQty));
    if (rejected > l.receivedQty) throw badRequest("Rejected quantity cannot exceed received quantity");
    if (accepted > open) throw conflict("OVER_RECEIPT", `Accepted ${accepted} exceeds open quantity ${open}`, { poLineId: pl.id, open });
    if (l.binId) {
      const bin = await tx.bin.findUnique({ where: { id: l.binId } });
      if (!bin || bin.warehouseId !== po.warehouseId) throw badRequest("Bin does not belong to the receiving warehouse");
    }
    const batch = await tx.batch.create({ data: { code: l.batchCode || code("LOT"), itemId: pl.itemId, supplierId: po.supplierId } });
    await tx.goodsReceiptLine.create({ data: { receiptId: receipt.id, poLineId: pl.id, itemId: pl.itemId, receivedQty: l.receivedQty, rejectedQty: rejected, batchId: batch.id, binId: l.binId } });
    if (accepted > 0) {
      await postLedger(tx, { itemId: pl.itemId, warehouseId: po.warehouseId, qty: accepted, type: "RECEIPT", refType: "GoodsReceipt", refId: receipt.id, unitCost: num(pl.unitPrice), batchId: batch.id, binId: l.binId, userId: ctx.user!.id });
      await tx.purchaseOrderLine.update({ where: { id: pl.id }, data: { receivedQty: { increment: accepted } } });
    }
    await tx.qualityInspection.create({ data: { number: code("QI"), type: "INCOMING", batchId: batch.id, sampleSize: Math.min(Math.ceil(l.receivedQty * 0.1), 50), defectsFound: 0 } });
  }
  const lines = await tx.purchaseOrderLine.findMany({ where: { poId: po.id } });
  const complete = lines.every((x) => num(x.receivedQty) >= num(x.qty));
  await tx.purchaseOrder.update({ where: { id: po.id }, data: { status: complete ? "RECEIVED" : "PARTIALLY_RECEIVED" } });
  await audit(tx, ctx, "GOODS_RECEIVED", "GoodsReceipt", receipt.id, null, { poId: po.id, deliveryNote: b.deliveryNote, lines: b.lines });
  await enqueue(tx, "RECALC_SUPPLIER_SCORE", { supplierId: po.supplierId }, `score:${po.supplierId}:${receipt.id}`);
  return tx.goodsReceipt.findUniqueOrThrow({ where: { id: receipt.id }, include: { lines: true } });
}
