"""Builds MRP input from the live database and computes planning baselines."""

from __future__ import annotations

import math
from datetime import date, timedelta

import numpy as np

from . import db
from .mrp import BomLine, Demand, Item, MrpInput, Receipt

NON_SANDBOX = 'SELECT id FROM "Warehouse" WHERE NOT "isSandbox"'


def convert(qty: float, frm: str, to: str, table: list[dict]) -> float:
    if frm == to:
        return qty
    for c in table:
        if c["fromCode"] == frm and c["toCode"] == to:
            return qty * float(c["factor"])
        if c["fromCode"] == to and c["toCode"] == frm:
            return qty / float(c["factor"])
    raise ValueError(f"no conversion {frm}->{to}")


def forecast_baseline(weeks_history: int = 12, horizon_weeks: int = 4, today: date | None = None) -> list[dict]:
    """Weekly demand baseline per finished good: simple moving average of shipped qty (DISPATCH ledger)."""
    today = today or date.today()
    df = db.frame(f"""
        SELECT l."itemId", i.sku, date_trunc('week', l."createdAt")::date AS week, SUM(-l.qty)::float AS qty
        FROM "StockLedger" l JOIN "Item" i ON i.id = l."itemId"
        WHERE l.type = 'DISPATCH' AND l."warehouseId" IN ({NON_SANDBOX}) AND l."createdAt" >= %(since)s
        GROUP BY 1, 2, 3""", {"since": today - timedelta(weeks=weeks_history)})
    if df.empty:
        return []
    out = []
    for (item_id, sku), g in df.groupby(["itemId", "sku"]):
        weekly = float(g["qty"].sum()) / weeks_history  # weeks without shipments count as zero
        std = float(np.std(np.concatenate([g["qty"].to_numpy(), np.zeros(max(0, weeks_history - len(g)))])))
        out.append({"itemId": item_id, "sku": sku, "weeklyForecast": round(weekly, 2), "stdDev": round(std, 2), "horizonWeeks": horizon_weeks,
                    "method": f"{weeks_history}-week simple moving average of shipped quantity"})
    return sorted(out, key=lambda r: r["sku"])


def load_input(today: date | None = None, include_forecast: bool = False, horizon_days: int = 60) -> MrpInput:
    today = today or date.today()
    conv = db.rows('SELECT "fromCode", "toCode", factor FROM "UnitConversion"')
    items = db.rows(f"""
        SELECT i.id, i.sku, i.type::text, i."leadTimeDays", i."safetyStock"::float, i."reorderPoint"::float, i."standardCost"::float, i."unitCode",
               s.name AS supplier,
               COALESCE((SELECT SUM("onHand") FROM "StockBalance" b WHERE b."itemId" = i.id AND b."warehouseId" IN ({NON_SANDBOX})),0)::float AS on_hand,
               COALESCE((SELECT SUM(reserved) FROM "StockBalance" b WHERE b."itemId" = i.id AND b."warehouseId" IN ({NON_SANDBOX})),0)::float AS reserved,
               (SELECT MIN(wc."capacityPerDay") FROM "WorkOrder" w JOIN "WorkCenter" wc ON wc.id = w."workCenterId" WHERE w."productId" = i.id)::float AS capacity
        FROM "Item" i LEFT JOIN "Supplier" s ON s.id = i."preferredSupplierId" WHERE i.sku NOT LIKE 'SIM-%%'""")
    unit_of = {r["id"]: r["unitCode"] for r in items}
    comps = db.rows("""
        SELECT b."productId", c."itemId", c.qty::float, c."unitCode", c."scrapPct"::float
        FROM "BomComponent" c JOIN "BomVersion" v ON v.id = c."bomVersionId" JOIN "Bom" b ON b.id = v."bomId"
        JOIN "Item" p ON p.id = b."productId" WHERE v.status = 'ACTIVE' AND p.sku NOT LIKE 'SIM-%%'""")
    boms: dict[str, list[BomLine]] = {}
    for c in comps:
        per = convert(c["qty"], c["unitCode"], unit_of[c["itemId"]], conv) * (1 + c["scrapPct"] / 100)
        boms.setdefault(c["productId"], []).append(BomLine(component_id=c["itemId"], qty_per=round(per, 6)))
    demands = [Demand(item_id=r["itemId"], qty=r["qty"], due=max(r["due"], today), source=r["number"]) for r in db.rows("""
        SELECT "itemId", (qty - "dispatchedQty")::float AS qty, "dueDate"::date AS due, number FROM "CustomerOrder"
        WHERE status IN ('OPEN','PARTIALLY_DISPATCHED') AND qty > "dispatchedQty" """)]
    # Open work orders not yet reserved create component demand; all open WOs are FG scheduled receipts.
    for w in db.rows(f"""
        SELECT w."productId", (w.qty - w."producedQty")::float AS qty, w."plannedStart"::date AS start, w."plannedEnd"::date AS due, w.status::text, w.number
        FROM "WorkOrder" w WHERE w.status IN ('DRAFT','PLANNED','MATERIALS_RESERVED','RELEASED','IN_PROGRESS','ON_HOLD') AND w."warehouseId" IN ({NON_SANDBOX})"""):
        if w["status"] in ("DRAFT", "PLANNED"):
            for line in boms.get(w["productId"], []):
                demands.append(Demand(item_id=line.component_id, qty=round(w["qty"] * line.qty_per, 3), due=max(w["start"], today), source=w["number"]))
    receipts = [Receipt(item_id=r["itemId"], qty=r["qty"], due=max(r["due"], today), source=r["number"]) for r in db.rows(f"""
        SELECT l."itemId", (l.qty - l."receivedQty")::float AS qty, po."expectedDate"::date AS due, po.number
        FROM "PurchaseOrderLine" l JOIN "PurchaseOrder" po ON po.id = l."poId"
        WHERE po.status IN ('APPROVED','ACKNOWLEDGED','PARTIALLY_RECEIVED') AND l.qty > l."receivedQty" AND po."warehouseId" IN ({NON_SANDBOX})""")]
    receipts += [Receipt(item_id=r["productId"], qty=r["qty"], due=max(r["due"], today), source=r["number"]) for r in db.rows(f"""
        SELECT "productId", (qty - "producedQty")::float AS qty, "plannedEnd"::date AS due, number FROM "WorkOrder"
        WHERE status IN ('DRAFT','PLANNED','MATERIALS_RESERVED','RELEASED','IN_PROGRESS','ON_HOLD') AND qty > "producedQty" AND "warehouseId" IN ({NON_SANDBOX})""")]
    if include_forecast:
        weeks = math.ceil(horizon_days / 7)
        for f in forecast_baseline(today=today):
            for w in range(1, weeks + 1):
                if f["weeklyForecast"] > 0:
                    demands.append(Demand(item_id=f["itemId"], qty=f["weeklyForecast"], due=today + timedelta(weeks=w), source=f"forecast wk{w}"))
    return MrpInput(
        today=today,
        items=[Item(id=r["id"], sku=r["sku"], type=r["type"], lead_time_days=r["leadTimeDays"], safety_stock=r["safetyStock"], reorder_point=r["reorderPoint"],
                    on_hand=r["on_hand"], reserved=min(r["reserved"], r["on_hand"]), unit_cost=r["standardCost"], supplier=r["supplier"], capacity_per_day=r["capacity"] or (50.0 if r["id"] in boms else None))
               for r in items],
        boms=boms, demands=[d for d in demands if d.due <= today + timedelta(days=horizon_days)], receipts=receipts,
    )


def reorder_points(lookback_days: int = 90) -> list[dict]:
    """ROP = average daily usage x lead time + safety stock, usage from ISSUE ledger history."""
    usage = db.frame(f"""
        SELECT l."itemId", SUM(-l.qty)::float AS used FROM "StockLedger" l
        WHERE l.type = 'ISSUE' AND l."createdAt" >= now() - make_interval(days => %(d)s) AND l."warehouseId" IN ({NON_SANDBOX}) GROUP BY 1""", {"d": lookback_days})
    items = db.frame(f"""
        SELECT i.id AS "itemId", i.sku, i.name, i."leadTimeDays" AS lead, i."safetyStock"::float AS safety, i."reorderPoint"::float AS current_rop,
               COALESCE((SELECT SUM("onHand" - reserved) FROM "StockBalance" b WHERE b."itemId" = i.id AND b."warehouseId" IN ({NON_SANDBOX})),0)::float AS available
        FROM "Item" i WHERE i.type <> 'FINISHED' AND i.sku NOT LIKE 'SIM-%%' ORDER BY i.sku""")
    df = items.merge(usage, on="itemId", how="left") if not usage.empty else items.assign(used=0.0)
    df["used"] = df["used"].fillna(0.0)
    df["avgDailyUsage"] = (df["used"] / lookback_days).round(3)
    df["suggestedRop"] = (df["avgDailyUsage"] * df["lead"] + df["safety"]).round(1)
    df["status"] = np.where(df["available"] <= df["current_rop"], "REORDER_NOW", "OK")
    return df.rename(columns={"lead": "leadTimeDays", "safety": "safetyStock", "current_rop": "currentRop"}).drop(columns=["used"]).to_dict("records")


def capacity(days: int = 14, today: date | None = None) -> list[dict]:
    today = today or date.today()
    wos = db.frame("""
        SELECT wc.code, wc."capacityPerDay"::float AS cap, w."plannedStart"::date AS s, w."plannedEnd"::date AS e, (w.qty - w."producedQty")::float AS qty
        FROM "WorkOrder" w JOIN "WorkCenter" wc ON wc.id = w."workCenterId"
        WHERE w.status IN ('PLANNED','MATERIALS_RESERVED','RELEASED','IN_PROGRESS','ON_HOLD') AND wc.code NOT LIKE 'SIM-%%'""")
    centers = db.rows("""SELECT code, "capacityPerDay"::float AS cap FROM "WorkCenter" WHERE code NOT LIKE 'SIM-%%' ORDER BY code""")
    out = []
    for c in centers:
        load = np.zeros(days)
        sub = wos[wos["code"] == c["code"]] if not wos.empty else wos
        for _, w in sub.iterrows():
            span = max(1, (w["e"] - w["s"]).days + 1)
            for d in range(span):
                idx = (w["s"] - today).days + d
                if 0 <= idx < days:
                    load[idx] += w["qty"] / span
        out.append({"workCenter": c["code"], "capacityPerDay": c["cap"], "peakUtilizationPct": round(float(load.max() / c["cap"] * 100), 1),
                    "overloadedDays": int((load > c["cap"]).sum()), "daily": [round(float(x), 2) for x in load]})
    return out
