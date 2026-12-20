import type { Tx } from "../lib/prisma";
import { prisma } from "../lib/prisma";

/**
 * Supplier performance = 50% on-time delivery + 40% quality acceptance + 10% PO acknowledgement.
 * On-time: receipts dated on/before the PO expected date (+1 day grace).
 */
export async function supplierScore(db: Tx | typeof prisma, supplierId: string) {
  const [r] = await db.$queryRaw<{ receipts: number; ontime: number; received: number; rejected: number; pos: number; acked: number }[]>`
    WITH rc AS (
      SELECT gr.id, (gr."receivedAt" <= po."expectedDate" + interval '1 day') AS ontime
      FROM "GoodsReceipt" gr JOIN "PurchaseOrder" po ON po.id = gr."poId" WHERE po."supplierId" = ${supplierId}
    ), ql AS (
      SELECT COALESCE(SUM(l."receivedQty"),0) AS received, COALESCE(SUM(l."rejectedQty"),0) AS rejected
      FROM "GoodsReceiptLine" l JOIN "GoodsReceipt" gr ON gr.id = l."receiptId" JOIN "PurchaseOrder" po ON po.id = gr."poId" WHERE po."supplierId" = ${supplierId}
    ), pa AS (
      SELECT COUNT(*) FILTER (WHERE status NOT IN ('DRAFT','PENDING_APPROVAL','CANCELLED')) AS pos,
             COUNT(*) FILTER (WHERE "acknowledgedAt" IS NOT NULL) AS acked
      FROM "PurchaseOrder" WHERE "supplierId" = ${supplierId}
    )
    SELECT (SELECT COUNT(*) FROM rc)::int AS receipts, (SELECT COUNT(*) FILTER (WHERE ontime) FROM rc)::int AS ontime,
           ql.received::float AS received, ql.rejected::float AS rejected, pa.pos::int AS pos, pa.acked::int AS acked FROM ql, pa`;
  const deliveryReliability = r.receipts ? (r.ontime / r.receipts) * 100 : 0;
  const qualityRating = r.received ? ((r.received - r.rejected) / r.received) * 100 : 0;
  const ackRate = r.pos ? (r.acked / r.pos) * 100 : 0;
  const score = r.receipts ? 0.5 * deliveryReliability + 0.4 * qualityRating + 0.1 * ackRate : 0;
  const round = (n: number) => Math.round(n * 100) / 100;
  return { receipts: r.receipts, onTimeReceipts: r.ontime, receivedQty: r.received, rejectedQty: r.rejected, deliveryReliability: round(deliveryReliability), qualityRating: round(qualityRating), acknowledgementRate: round(ackRate), performanceScore: round(score) };
}

export async function recalcSupplier(db: Tx | typeof prisma, supplierId: string) {
  const s = await supplierScore(db, supplierId);
  if (!s.receipts) return s;
  await db.supplier.update({ where: { id: supplierId }, data: { deliveryReliability: s.deliveryReliability, qualityRating: s.qualityRating, performanceScore: s.performanceScore } });
  return s;
}
