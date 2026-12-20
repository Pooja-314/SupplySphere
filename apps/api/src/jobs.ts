import { prisma, num } from "./lib/prisma";
import { registerJob } from "./lib/jobs";
import { recalcSupplier } from "./services/scoring";
import { notify, audit } from "./lib/audit";

/** Job handlers. Each is idempotent: re-running after a crash produces the same end state. */
export function registerHandlers() {
  registerJob("RECALC_SUPPLIER_SCORE", async ({ supplierId }) => {
    await recalcSupplier(prisma, supplierId);
  });

  registerJob("PROCESS_ASN", async ({ eventId }) => {
    const ev = await prisma.integrationEvent.findUnique({ where: { id: eventId } });
    if (!ev || ev.status === "PROCESSED") return;
    await prisma.integrationEvent.update({ where: { id: ev.id }, data: { attempts: { increment: 1 } } });
    const p = ev.payload as { poNumber: string; expectedDelivery: string; carrierRef?: string };
    const po = await prisma.purchaseOrder.findUnique({ where: { number: p.poNumber } });
    if (!po) {
      await prisma.integrationEvent.update({ where: { id: ev.id }, data: { status: "FAILED", error: `Unknown PO ${p.poNumber}` } });
      return; // permanent error: do not retry
    }
    await prisma.$transaction(async (tx) => {
      await tx.purchaseOrder.update({ where: { id: po.id }, data: { expectedDate: new Date(p.expectedDelivery) } });
      await tx.integrationEvent.update({ where: { id: ev.id }, data: { status: "PROCESSED", error: null } });
      await audit(tx, null, "ASN_APPLIED", "PurchaseOrder", po.id, { expectedDate: po.expectedDate }, { expectedDate: p.expectedDelivery, eventId: ev.id });
    });
  });

  registerJob("LOW_STOCK_SCAN", async () => {
    const low = await prisma.$queryRaw<{ sku: string; onHand: number; reorderPoint: number }[]>`
      SELECT i.sku, COALESCE(SUM(b."onHand"),0)::float AS "onHand", i."reorderPoint"::float AS "reorderPoint"
      FROM "Item" i LEFT JOIN "StockBalance" b ON b."itemId" = i.id AND b."warehouseId" IN (SELECT id FROM "Warehouse" WHERE "isSandbox" = false)
      WHERE i.type <> 'FINISHED' AND i.sku NOT LIKE 'SIM-%' GROUP BY i.id HAVING COALESCE(SUM(b."onHand"),0) <= i."reorderPoint"`;
    if (!low.length) return;
    const users = await prisma.user.findMany({ where: { role: { in: ["PROCUREMENT_OFFICER", "PRODUCTION_PLANNER"] }, active: true }, select: { id: true } });
    await notify(prisma, users.map((u) => u.id), `${low.length} item(s) at or below reorder point`, low.slice(0, 10).map((l) => `${l.sku}: ${num(l.onHand)}/${num(l.reorderPoint)}`).join(", "));
  });
}
