import type { Tx } from "./prisma";
import { num, round3 } from "./prisma";
import { conflict, notFound } from "./http";
import type { LedgerType } from "../generated/prisma/enums";

export interface LedgerInput {
  itemId: string;
  warehouseId: string;
  qty: number; // signed
  type: LedgerType;
  refType: string;
  refId: string;
  unitCost?: number;
  batchId?: string | null;
  binId?: string | null;
  userId?: string | null;
  note?: string;
  reversesId?: bigint;
}

// Seed-only hook to write historical timestamps (the ledger cannot be UPDATEd afterwards).
let clock: () => Date = () => new Date();
export const setLedgerClock = (fn: (() => Date) | null) => { clock = fn ?? (() => new Date()); };

/**
 * The only way stock changes. Appends an immutable ledger row and updates the
 * balance projection in the same transaction. The conditional UPDATE makes the
 * check-and-decrement atomic under concurrency (row lock + re-evaluated WHERE),
 * and DB CHECK constraints are the last line of defence.
 */
export async function postLedger(tx: Tx, e: LedgerInput) {
  const qty = round3(e.qty);
  if (qty === 0) throw conflict("ZERO_QUANTITY", "Ledger quantity cannot be zero");
  await tx.$executeRaw`INSERT INTO "StockBalance" ("itemId","warehouseId","onHand","reserved","updatedAt") VALUES (${e.itemId}, ${e.warehouseId}, 0, 0, now()) ON CONFLICT DO NOTHING`;
  const updated = await tx.$executeRaw`UPDATE "StockBalance" SET "onHand" = "onHand" + ${qty}::numeric, "updatedAt" = now()
    WHERE "itemId" = ${e.itemId} AND "warehouseId" = ${e.warehouseId} AND "onHand" + ${qty}::numeric >= "reserved"`;
  if (updated === 0) {
    const b = await tx.stockBalance.findUnique({ where: { itemId_warehouseId: { itemId: e.itemId, warehouseId: e.warehouseId } } });
    throw conflict("INSUFFICIENT_STOCK", "Not enough unreserved stock for this movement", {
      itemId: e.itemId, warehouseId: e.warehouseId, requested: -qty, onHand: num(b?.onHand), reserved: num(b?.reserved),
    });
  }
  let unitCost = e.unitCost;
  if (unitCost === undefined) unitCost = num((await tx.item.findUnique({ where: { id: e.itemId }, select: { standardCost: true } }))?.standardCost);
  return tx.stockLedger.create({
    data: {
      itemId: e.itemId, warehouseId: e.warehouseId, qty, type: e.type, refType: e.refType, refId: e.refId,
      unitCost, batchId: e.batchId ?? null, binId: e.binId ?? null, createdById: e.userId ?? null, note: e.note, reversesId: e.reversesId, createdAt: clock(),
    },
  });
}

/** Compensating entry. reversesId is UNIQUE so a row can be reversed only once. */
export async function reverseLedger(tx: Tx, ledgerId: bigint, userId: string | null, note: string) {
  const row = await tx.stockLedger.findUnique({ where: { id: ledgerId } });
  if (!row) throw notFound("Ledger entry");
  if (row.type === "REVERSAL") throw conflict("CANNOT_REVERSE_REVERSAL", "A reversal cannot itself be reversed");
  const existing = await tx.stockLedger.findUnique({ where: { reversesId: ledgerId } });
  if (existing) throw conflict("ALREADY_REVERSED", "Ledger entry already reversed");
  return postLedger(tx, {
    itemId: row.itemId, warehouseId: row.warehouseId, qty: -num(row.qty), type: "REVERSAL", refType: row.refType, refId: row.refId,
    unitCost: num(row.unitCost), batchId: row.batchId, binId: row.binId, userId, note, reversesId: row.id,
  });
}

/** Atomic reservation: succeeds only if available (onHand - reserved) covers qty. */
export async function reserve(tx: Tx, itemId: string, warehouseId: string, qty: number) {
  const n = await tx.$executeRaw`UPDATE "StockBalance" SET reserved = reserved + ${round3(qty)}::numeric, "updatedAt" = now()
    WHERE "itemId" = ${itemId} AND "warehouseId" = ${warehouseId} AND "onHand" - reserved >= ${round3(qty)}::numeric`;
  return n === 1;
}

export async function unreserve(tx: Tx, itemId: string, warehouseId: string, qty: number) {
  await tx.$executeRaw`UPDATE "StockBalance" SET reserved = GREATEST(reserved - ${round3(qty)}::numeric, 0), "updatedAt" = now()
    WHERE "itemId" = ${itemId} AND "warehouseId" = ${warehouseId}`;
}

/** On-hand quantity of a batch in a warehouse, derived from the ledger (source of truth). */
export async function batchOnHand(tx: Tx, batchId: string, warehouseId?: string) {
  const r = await tx.stockLedger.aggregate({ _sum: { qty: true }, where: { batchId, ...(warehouseId ? { warehouseId } : {}) } });
  return num(r._sum.qty);
}

/** Ledger-vs-projection reconciliation rows (non-zero differences only). */
export async function reconciliation(tx: Tx, warehouseId?: string) {
  const rows = await tx.$queryRaw<{ itemId: string; warehouseId: string; ledger: string; onHand: string }[]>`
    SELECT b."itemId", b."warehouseId", COALESCE(SUM(l.qty),0)::text AS ledger, b."onHand"::text AS "onHand"
    FROM "StockBalance" b LEFT JOIN "StockLedger" l ON l."itemId" = b."itemId" AND l."warehouseId" = b."warehouseId"
    WHERE (${warehouseId ?? null}::text IS NULL OR b."warehouseId" = ${warehouseId ?? null}::text)
    GROUP BY b."itemId", b."warehouseId", b."onHand"
    HAVING COALESCE(SUM(l.qty),0) <> b."onHand"`;
  return rows.map((r) => ({ itemId: r.itemId, warehouseId: r.warehouseId, ledgerQty: Number(r.ledger), projectedQty: Number(r.onHand), difference: round3(Number(r.onHand) - Number(r.ledger)) }));
}
