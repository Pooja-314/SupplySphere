"""Operations analytics. Queries are read-only; aggregation done in SQL + pandas."""

from __future__ import annotations

from datetime import date

import pandas as pd

from . import db

NS = 'SELECT id FROM "Warehouse" WHERE NOT "isSandbox"'


def _records(df: pd.DataFrame) -> list[dict]:
    return [] if df.empty else df.astype(object).where(pd.notnull(df), None).to_dict("records")


def supplier_performance(since: date) -> list[dict]:
    df = db.frame("""
        SELECT s.id, s.code, s.name, s.category, s.status::text,
          COUNT(DISTINCT po.id) FILTER (WHERE po.status NOT IN ('DRAFT','CANCELLED'))::int AS "poCount",
          COALESCE(SUM(DISTINCT po.total) FILTER (WHERE po.status NOT IN ('DRAFT','CANCELLED')),0)::float AS spend,
          COUNT(DISTINCT gr.id)::int AS receipts,
          COUNT(DISTINCT gr.id) FILTER (WHERE gr."receivedAt" <= po."expectedDate" + interval '1 day')::int AS "onTime",
          COALESCE(AVG(EXTRACT(EPOCH FROM gr."receivedAt" - po."createdAt") / 86400),0)::float AS "avgLeadDays",
          s."leadTimeDays" AS "quotedLeadDays"
        FROM "Supplier" s LEFT JOIN "PurchaseOrder" po ON po."supplierId" = s.id AND po."createdAt" >= %(since)s AND po."warehouseId" IN (""" + NS + """)
        LEFT JOIN "GoodsReceipt" gr ON gr."poId" = po.id
        GROUP BY s.id ORDER BY s.code""", {"since": since})
    q = db.frame("""
        SELECT po."supplierId" AS id, SUM(l."receivedQty")::float AS received, SUM(l."rejectedQty")::float AS rejected
        FROM "GoodsReceiptLine" l JOIN "GoodsReceipt" gr ON gr.id = l."receiptId" JOIN "PurchaseOrder" po ON po.id = gr."poId"
        WHERE po."createdAt" >= %(since)s GROUP BY 1""", {"since": since})
    if not q.empty:
        df = df.merge(q, on="id", how="left")
    else:
        df["received"], df["rejected"] = 0.0, 0.0
    df[["received", "rejected"]] = df[["received", "rejected"]].fillna(0.0)
    df["onTimePct"] = (df["onTime"] / df["receipts"].where(df["receipts"] > 0) * 100).round(1)
    df["qualityPct"] = ((df["received"] - df["rejected"]) / df["received"].where(df["received"] > 0) * 100).round(1)
    df["leadTimeVarianceDays"] = (df["avgLeadDays"] - df["quotedLeadDays"]).round(1)
    df["score"] = (0.55 * df["onTimePct"].fillna(0) + 0.45 * df["qualityPct"].fillna(0)).round(1)
    df["avgLeadDays"] = df["avgLeadDays"].round(1)
    return _records(df.sort_values("score", ascending=False))


def inventory_aging() -> list[dict]:
    df = db.frame("""
        SELECT i.sku, i.name, i.type::text, w.code AS warehouse, b.code AS batch, SUM(l.qty)::float AS qty,
               MAX(i."standardCost")::float AS cost, MIN(l."createdAt") AS received
        FROM "StockLedger" l JOIN "Item" i ON i.id = l."itemId" JOIN "Warehouse" w ON w.id = l."warehouseId" JOIN "Batch" b ON b.id = l."batchId"
        WHERE w."isSandbox" = false GROUP BY i.sku, i.name, i.type, w.code, b.code HAVING SUM(l.qty) > 0""")
    if df.empty:
        return []
    df["ageDays"] = (pd.Timestamp.now() - pd.to_datetime(df["received"])).dt.days
    df["bucket"] = pd.cut(df["ageDays"], bins=[-1, 30, 60, 90, 180, 100000], labels=["0-30", "31-60", "61-90", "91-180", "180+"]).astype(str)
    df["value"] = (df["qty"] * df["cost"]).round(2)
    df["received"] = df["received"].astype(str)
    return _records(df.sort_values("ageDays", ascending=False).drop(columns=["cost"]))


def aging_buckets(rows: list[dict]) -> list[dict]:
    if not rows:
        return []
    df = pd.DataFrame(rows)
    g = df.groupby("bucket").agg(qty=("qty", "sum"), value=("value", "sum"), batches=("batch", "count")).reset_index()
    order = {b: i for i, b in enumerate(["0-30", "31-60", "61-90", "91-180", "180+"])}
    return _records(g.sort_values("bucket", key=lambda s: s.map(order)).round(2))


def inventory_turnover(days: int) -> list[dict]:
    df = db.frame(f"""
        SELECT i.sku, i.name, i.type::text,
          COALESCE(SUM(-l.qty * l."unitCost") FILTER (WHERE l.type IN ('ISSUE','DISPATCH') AND l."createdAt" >= now() - make_interval(days => %(d)s)),0)::float AS cogs,
          COALESCE((SELECT SUM("onHand") FROM "StockBalance" sb WHERE sb."itemId" = i.id AND sb."warehouseId" IN ({NS})),0)::float * i."standardCost"::float AS "inventoryValue"
        FROM "Item" i LEFT JOIN "StockLedger" l ON l."itemId" = i.id AND l."warehouseId" IN ({NS})
        WHERE i.sku NOT LIKE 'SIM-%%' GROUP BY i.id ORDER BY i.sku""", {"d": days})
    df["turnover"] = (df["cogs"] / df["inventoryValue"].where(df["inventoryValue"] > 0)).round(2)
    df["daysOfSupply"] = (df["inventoryValue"] / (df["cogs"] / days).where(df["cogs"] > 0)).round(0)
    return _records(df.round(2))


def production_yield() -> list[dict]:
    df = db.frame("""
        SELECT i.sku, i.name, COUNT(*)::int AS "completedOrders", SUM(w.qty)::float AS planned, SUM(w."producedQty")::float AS produced, SUM(w."scrapQty")::float AS scrap
        FROM "WorkOrder" w JOIN "Item" i ON i.id = w."productId" JOIN "Warehouse" wh ON wh.id = w."warehouseId"
        WHERE w.status = 'COMPLETED' AND NOT wh."isSandbox" GROUP BY i.sku, i.name ORDER BY i.sku""")
    if df.empty:
        return []
    df["yieldPct"] = (df["produced"] / (df["produced"] + df["scrap"]) * 100).round(1)
    df["attainmentPct"] = (df["produced"] / df["planned"] * 100).round(1)
    return _records(df)


def production_downtime() -> list[dict]:
    """Downtime = time spent ON_HOLD/FAILED, from work-order state-change events."""
    ev = db.frame("""
        SELECT e."workOrderId", w.number, wc.code AS "workCenter", e."toStatus"::text AS status, e.note, e."createdAt" AS at
        FROM "WorkOrderEvent" e JOIN "WorkOrder" w ON w.id = e."workOrderId" JOIN "WorkCenter" wc ON wc.id = w."workCenterId"
        JOIN "Warehouse" wh ON wh.id = w."warehouseId" WHERE NOT wh."isSandbox" ORDER BY e."workOrderId", e."createdAt" """)
    if ev.empty:
        return []
    ev["at"] = pd.to_datetime(ev["at"], utc=True)
    out = []
    now = pd.Timestamp.now(tz="UTC")
    for (_wo, number, wc), g in ev.groupby(["workOrderId", "number", "workCenter"]):
        g = g.reset_index(drop=True)
        for i, r in g.iterrows():
            if r["status"] in ("ON_HOLD", "FAILED"):
                end = g.loc[i + 1, "at"] if i + 1 < len(g) else now
                out.append({"workOrder": number, "workCenter": wc, "reason": r["note"] or r["status"], "status": r["status"],
                            "start": r["at"].isoformat(), "hours": round((end - r["at"]).total_seconds() / 3600, 1), "ongoing": i + 1 >= len(g)})
    return sorted(out, key=lambda x: -x["hours"])


def order_fulfillment() -> dict:
    df = db.frame("""
        SELECT o.number, c.name AS customer, o.qty::float, o."dispatchedQty"::float AS dispatched, o."dueDate", o.status::text,
               MAX(d."shippedAt") AS "lastShipped"
        FROM "CustomerOrder" o JOIN "Customer" c ON c.id = o."customerId" LEFT JOIN "Dispatch" d ON d."customerOrderId" = o.id AND d.status IN ('SHIPPED','DELIVERED')
        GROUP BY o.id, c.name ORDER BY o."dueDate" """)
    if df.empty:
        return {"orders": [], "summary": {}}
    df["fillRatePct"] = (df["dispatched"] / df["qty"] * 100).round(1)
    df["onTime"] = (df["status"] == "DISPATCHED") & (pd.to_datetime(df["lastShipped"], utc=True) <= pd.to_datetime(df["dueDate"], utc=True) + pd.Timedelta(days=1))
    df["overdue"] = (df["status"].isin(["OPEN", "PARTIALLY_DISPATCHED"])) & (pd.to_datetime(df["dueDate"], utc=True) < pd.Timestamp.now(tz="UTC"))
    shipped = df[df["status"] == "DISPATCHED"]
    summary = {
        "orders": len(df), "fullyDispatched": int(len(shipped)), "overdueOpen": int(df["overdue"].sum()),
        "unitFillRatePct": round(float(df["dispatched"].sum() / df["qty"].sum() * 100), 1),
        "onTimeInFullPct": round(float(shipped["onTime"].mean() * 100), 1) if len(shipped) else None,
    }
    for col in ("dueDate", "lastShipped"):
        df[col] = df[col].astype(str)
    return {"orders": _records(df), "summary": summary}


def quality_rejection(since: date) -> dict:
    df = db.frame("""
        SELECT q.type::text, q.status::text, q."defectClass"::text, i.sku, s.name AS supplier
        FROM "QualityInspection" q JOIN "Batch" b ON b.id = q."batchId" JOIN "Item" i ON i.id = b."itemId" LEFT JOIN "Supplier" s ON s.id = b."supplierId"
        WHERE q.status <> 'PENDING' AND q."createdAt" >= %(since)s""", {"since": since})
    if df.empty:
        return {"byType": [], "bySupplier": [], "byDefectClass": [], "overallRejectionPct": 0}
    df["failed"] = df["status"] == "FAILED"
    def agg(col: str) -> list[dict]:
        g = df.groupby(col).agg(inspected=("failed", "size"), failed=("failed", "sum")).reset_index()
        g["rejectionPct"] = (g["failed"] / g["inspected"] * 100).round(1)
        return _records(g.sort_values("rejectionPct", ascending=False))
    return {"overallRejectionPct": round(float(df["failed"].mean() * 100), 1), "byType": agg("type"), "bySupplier": agg("supplier") if df["supplier"].notna().any() else [], "byDefectClass": agg("defectClass")}


def stock_shortage() -> list[dict]:
    df = db.frame(f"""
        SELECT i.sku, i.name, i.type::text, i."reorderPoint"::float AS "reorderPoint", i."safetyStock"::float AS "safetyStock", i."leadTimeDays",
          COALESCE(SUM(b."onHand"),0)::float AS "onHand", COALESCE(SUM(b.reserved),0)::float AS reserved,
          COALESCE((SELECT SUM(l.qty - l."receivedQty") FROM "PurchaseOrderLine" l JOIN "PurchaseOrder" p ON p.id = l."poId"
                    WHERE l."itemId" = i.id AND p.status IN ('APPROVED','ACKNOWLEDGED','PARTIALLY_RECEIVED')),0)::float AS "onOrder"
        FROM "Item" i LEFT JOIN "StockBalance" b ON b."itemId" = i.id AND b."warehouseId" IN ({NS})
        WHERE i.type <> 'FINISHED' AND i.sku NOT LIKE 'SIM-%%' GROUP BY i.id""")
    df["available"] = df["onHand"] - df["reserved"]
    df["gap"] = (df["reorderPoint"] - df["available"] - df["onOrder"]).clip(lower=0).round(3)
    df["severity"] = pd.cut(df["available"] / df["reorderPoint"].where(df["reorderPoint"] > 0), bins=[-1e9, 0.25, 0.5, 1.0, 1e9], labels=["CRITICAL", "HIGH", "MEDIUM", "OK"]).astype(str)
    return _records(df[df["available"] <= df["reorderPoint"]].sort_values("available"))


def procurement_expenditure(group_by: str, since: date) -> list[dict]:
    key = {"month": "to_char(date_trunc('month', po.\"createdAt\"), 'YYYY-MM')", "supplier": "s.name", "category": "s.category"}[group_by]
    return db.rows(f"""
        SELECT {key} AS "group", COUNT(*)::int AS "poCount", SUM(po.total)::float AS spend, ROUND(AVG(po.total)::numeric, 2)::float AS "avgPo"
        FROM "PurchaseOrder" po JOIN "Supplier" s ON s.id = po."supplierId"
        WHERE po.status NOT IN ('DRAFT','CANCELLED') AND po."createdAt" >= %(since)s AND po."warehouseId" IN ({NS})
        GROUP BY 1 ORDER BY {"1" if group_by == "month" else "3 DESC"}""", {"since": since})


def production_efficiency() -> list[dict]:
    df = db.frame("""
        SELECT wc.code AS "workCenter", wc."capacityPerDay"::float AS capacity, w.number, w.qty::float, w."producedQty"::float AS produced,
               w."plannedStart", w."plannedEnd", w."actualStart", w."actualEnd"
        FROM "WorkOrder" w JOIN "WorkCenter" wc ON wc.id = w."workCenterId" JOIN "Warehouse" wh ON wh.id = w."warehouseId"
        WHERE w.status = 'COMPLETED' AND NOT wh."isSandbox" """)
    if df.empty:
        return []
    for c in ("plannedStart", "plannedEnd", "actualStart", "actualEnd"):
        df[c] = pd.to_datetime(df[c], utc=True)
    df["plannedDays"] = ((df["plannedEnd"] - df["plannedStart"]).dt.total_seconds() / 86400).clip(lower=1)
    df["actualDays"] = ((df["actualEnd"] - df["actualStart"]).dt.total_seconds() / 86400).clip(lower=1 / 24)
    df["scheduleAdherence"] = df["actualEnd"] <= df["plannedEnd"] + pd.Timedelta(days=1)
    g = df.groupby(["workCenter", "capacity"]).agg(orders=("number", "count"), produced=("produced", "sum"), plannedDays=("plannedDays", "sum"),
                                                   actualDays=("actualDays", "sum"), onSchedule=("scheduleAdherence", "mean")).reset_index()
    g["throughputPerDay"] = (g["produced"] / g["actualDays"]).round(1)
    g["efficiencyPct"] = (g["plannedDays"] / g["actualDays"] * 100).clip(upper=999).round(1)
    g["onSchedulePct"] = (g["onSchedule"] * 100).round(1)
    return _records(g.drop(columns=["onSchedule"]).round(2))
