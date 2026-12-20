import { prisma } from "../lib/prisma";

/** Every KPI is computed from live records; sandbox (incident simulation) warehouses are excluded. */
export async function dashboardSummary() {
  const one = async <T = any>(q: Promise<T[]>) => (await q)[0];
  const [spend, poStatus, inv, lowStock, wo, yieldRow, quality, dispatch, overdue, incidents, suppliers, spendTrend, util, rawAvail] = await Promise.all([
    one(prisma.$queryRaw<any[]>`SELECT COALESCE(SUM(po.total),0)::float AS total, COUNT(*)::int AS count FROM "PurchaseOrder" po JOIN "Warehouse" w ON w.id = po."warehouseId" WHERE w."isSandbox" = false AND po.status NOT IN ('DRAFT','CANCELLED')`),
    prisma.$queryRaw<any[]>`SELECT po.status, COUNT(*)::int AS count FROM "PurchaseOrder" po JOIN "Warehouse" w ON w.id = po."warehouseId" WHERE w."isSandbox" = false GROUP BY po.status ORDER BY po.status`,
    one(prisma.$queryRaw<any[]>`SELECT COALESCE(SUM(b."onHand" * i."standardCost"),0)::float AS value,
        COALESCE(SUM(b."onHand" * i."standardCost") FILTER (WHERE i.type = 'RAW'),0)::float AS raw,
        COALESCE(SUM(b."onHand" * i."standardCost") FILTER (WHERE i.type = 'COMPONENT'),0)::float AS component,
        COALESCE(SUM(b."onHand" * i."standardCost") FILTER (WHERE i.type = 'FINISHED'),0)::float AS finished,
        COALESCE(SUM(b."onHand") FILTER (WHERE i.type = 'FINISHED'),0)::float AS "finishedUnits"
      FROM "StockBalance" b JOIN "Item" i ON i.id = b."itemId" JOIN "Warehouse" w ON w.id = b."warehouseId" WHERE w."isSandbox" = false`),
    prisma.$queryRaw<any[]>`SELECT i.id, i.sku, i.name, i."reorderPoint"::float AS "reorderPoint", COALESCE(SUM(b."onHand"),0)::float AS "onHand", COALESCE(SUM(b.reserved),0)::float AS reserved
      FROM "Item" i LEFT JOIN "StockBalance" b ON b."itemId" = i.id AND b."warehouseId" IN (SELECT id FROM "Warehouse" WHERE "isSandbox" = false)
      WHERE i.type <> 'FINISHED' AND i.sku NOT LIKE 'SIM-%' GROUP BY i.id HAVING COALESCE(SUM(b."onHand"),0) <= i."reorderPoint" ORDER BY i.sku`,
    prisma.$queryRaw<any[]>`SELECT wo.status, COUNT(*)::int AS count FROM "WorkOrder" wo JOIN "Warehouse" w ON w.id = wo."warehouseId" WHERE w."isSandbox" = false GROUP BY wo.status ORDER BY wo.status`,
    one(prisma.$queryRaw<any[]>`SELECT COALESCE(SUM("producedQty"),0)::float AS produced, COALESCE(SUM("scrapQty"),0)::float AS scrap FROM "WorkOrder" wo JOIN "Warehouse" w ON w.id = wo."warehouseId" WHERE w."isSandbox" = false AND wo.status = 'COMPLETED'`),
    one(prisma.$queryRaw<any[]>`SELECT COUNT(*) FILTER (WHERE status <> 'PENDING')::int AS inspected, COUNT(*) FILTER (WHERE status = 'FAILED')::int AS failed, COUNT(*) FILTER (WHERE status = 'PENDING')::int AS pending,
        (SELECT COUNT(*) FROM "QualityHold" WHERE status IN ('ACTIVE','REWORK'))::int AS "activeHolds" FROM "QualityInspection"`),
    one(prisma.$queryRaw<any[]>`SELECT COUNT(*) FILTER (WHERE status IN ('SHIPPED','DELIVERED'))::int AS shipped,
        COUNT(*) FILTER (WHERE status IN ('SHIPPED','DELIVERED') AND "shippedAt" <= "plannedDate" + interval '1 day')::int AS "onTime",
        COUNT(*) FILTER (WHERE status = 'DELAYED' OR (status IN ('PLANNED','READY') AND "plannedDate" < now()))::int AS delayed,
        COUNT(*) FILTER (WHERE status IN ('PLANNED','READY'))::int AS pending FROM "Dispatch"`),
    prisma.$queryRaw<any[]>`SELECT po.id, po.number, s.name AS supplier, po."expectedDate", po.status, po.total::float AS total, EXTRACT(DAY FROM now() - po."expectedDate")::int AS "daysLate"
      FROM "PurchaseOrder" po JOIN "Supplier" s ON s.id = po."supplierId" JOIN "Warehouse" w ON w.id = po."warehouseId"
      WHERE w."isSandbox" = false AND po.status IN ('APPROVED','ACKNOWLEDGED','PARTIALLY_RECEIVED') ORDER BY po."expectedDate" LIMIT 10`,
    prisma.$queryRaw<any[]>`SELECT status, severity, COUNT(*)::int AS count FROM "Incident" GROUP BY status, severity`,
    prisma.$queryRaw<any[]>`SELECT id, code, name, "performanceScore"::float AS score, "deliveryReliability"::float AS delivery, "qualityRating"::float AS quality, status FROM "Supplier" ORDER BY "performanceScore" DESC`,
    prisma.$queryRaw<any[]>`SELECT to_char(date_trunc('month', po."createdAt"), 'YYYY-MM') AS month, SUM(po.total)::float AS total FROM "PurchaseOrder" po JOIN "Warehouse" w ON w.id = po."warehouseId"
      WHERE w."isSandbox" = false AND po.status NOT IN ('DRAFT','CANCELLED') GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<any[]>`SELECT wc.code, wc."capacityPerDay" AS capacity,
        COALESCE(SUM((wo.qty - wo."producedQty") / GREATEST(1, (wo."plannedEnd"::date - wo."plannedStart"::date + 1))) FILTER (WHERE wo.status IN ('RELEASED','IN_PROGRESS') AND now()::date BETWEEN wo."plannedStart"::date AND wo."plannedEnd"::date),0)::float AS "todayLoad"
      FROM "WorkCenter" wc LEFT JOIN "WorkOrder" wo ON wo."workCenterId" = wc.id WHERE wc.code NOT LIKE 'SIM-%' GROUP BY wc.id ORDER BY wc.code`,
    one(prisma.$queryRaw<any[]>`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE avail > i."reorderPoint")::int AS healthy FROM (
        SELECT i.id, i."reorderPoint", COALESCE(SUM(b."onHand" - b.reserved),0) AS avail FROM "Item" i LEFT JOIN "StockBalance" b ON b."itemId" = i.id AND b."warehouseId" IN (SELECT id FROM "Warehouse" WHERE "isSandbox" = false)
        WHERE i.type = 'RAW' GROUP BY i.id, i."reorderPoint") x JOIN "Item" i ON i.id = x.id`),
  ]);
  const produced = yieldRow.produced, scrap = yieldRow.scrap;
  return {
    procurement: { totalSpend: spend.total, poCount: spend.count, byStatus: poStatus, monthlySpend: spendTrend, outstandingDeliveries: overdue },
    inventory: { ...inv, lowStock, rawMaterialAvailabilityPct: rawAvail.total ? Math.round((rawAvail.healthy / rawAvail.total) * 1000) / 10 : 0 },
    production: {
      workOrdersByStatus: wo,
      yieldPct: produced + scrap ? Math.round((produced / (produced + scrap)) * 1000) / 10 : 0,
      producedUnits: produced, scrapUnits: scrap,
      utilization: util.map((u) => ({ ...u, utilizationPct: Math.round((u.todayLoad / u.capacity) * 1000) / 10 })),
    },
    quality: { ...quality, rejectionRatePct: quality.inspected ? Math.round((quality.failed / quality.inspected) * 1000) / 10 : 0 },
    dispatch: { ...dispatch, onTimePct: dispatch.shipped ? Math.round((dispatch.onTime / dispatch.shipped) * 1000) / 10 : 0 },
    suppliers,
    incidents,
    generatedAt: new Date().toISOString(),
  };
}
