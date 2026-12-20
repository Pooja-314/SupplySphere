"""Material Requirements Planning engine (pure, no I/O).

Algorithm (explainable, deterministic):
1. Low-level coding: every item gets the deepest BOM level it appears at, so a component is
   netted only after all of its parents have generated dependent demand.
2. For each item, level by level:
   gross requirements = independent demand (orders/forecast) + dependent demand (parents' planned orders)
   projected available = on hand - reserved - safety stock (+ scheduled receipts as they fall due)
   net requirement     = shortfall of projected available against each gross requirement, in date order
3. Each net requirement becomes a planned order (lot-for-lot, rounded up to min lot size):
   PRODUCE if the item has a BOM, else PURCHASE. Release date = due date - lead time, where for
   PRODUCE the lead time is max(item lead time, ceil(qty / capacity per day)) — finite capacity.
4. A planned PRODUCE order explodes into dependent demand for its components at the release date.
5. Release dates in the past are flagged late (shortage: cannot arrive in time without expediting).
6. Items without net requirements whose projected position falls below the reorder point get a
   REORDER recommendation up to reorder point + safety stock.
"""

from __future__ import annotations

import math
from collections import defaultdict
from datetime import date, timedelta

from pydantic import BaseModel, Field, model_validator


class Item(BaseModel):
    id: str
    sku: str
    type: str = "RAW"
    lead_time_days: int = Field(0, ge=0)
    safety_stock: float = Field(0, ge=0)
    reorder_point: float = Field(0, ge=0)
    on_hand: float = 0
    reserved: float = Field(0, ge=0)
    min_lot: float = Field(0, ge=0)
    capacity_per_day: float | None = Field(None, gt=0)
    unit_cost: float = Field(0, ge=0)
    supplier: str | None = None


class BomLine(BaseModel):
    component_id: str
    qty_per: float = Field(gt=0, description="Stock units per parent unit, scrap included")


class Demand(BaseModel):
    item_id: str
    qty: float = Field(gt=0)
    due: date
    source: str = "order"


class Receipt(BaseModel):
    item_id: str
    qty: float = Field(gt=0)
    due: date
    source: str = "PO"


class MrpInput(BaseModel):
    today: date
    items: list[Item] = Field(min_length=1)
    boms: dict[str, list[BomLine]] = {}
    demands: list[Demand] = []
    receipts: list[Receipt] = []

    @model_validator(mode="after")
    def _refs(self) -> MrpInput:
        ids = {i.id for i in self.items}
        if len(ids) != len(self.items):
            raise ValueError("duplicate item ids")
        missing = {d.item_id for d in self.demands} | {r.item_id for r in self.receipts} | set(self.boms)
        missing |= {c.component_id for lines in self.boms.values() for c in lines}
        missing -= ids
        if missing:
            raise ValueError(f"unknown item ids referenced: {sorted(missing)[:5]}")
        if cycle := find_cycle(self.boms):
            raise ValueError(f"circular BOM: {' -> '.join(cycle)}")
        return self


def find_cycle(boms: dict[str, list[BomLine]]) -> list[str] | None:
    state: dict[str, int] = {}
    path: list[str] = []

    def dfs(n: str) -> list[str] | None:
        if state.get(n) == 1:
            return path[path.index(n):] + [n]
        if state.get(n) == 2:
            return None
        state[n] = 1
        path.append(n)
        for c in boms.get(n, []):
            if found := dfs(c.component_id):
                return found
        path.pop()
        state[n] = 2
        return None

    for root in boms:
        if found := dfs(root):
            return found
    return None


def low_level_codes(items: list[Item], boms: dict[str, list[BomLine]]) -> dict[str, int]:
    llc = {i.id: 0 for i in items}
    changed = True
    while changed:  # terminates because the input is validated acyclic
        changed = False
        for parent, lines in boms.items():
            for c in lines:
                if llc[c.component_id] < llc[parent] + 1:
                    llc[c.component_id] = llc[parent] + 1
                    changed = True
    return llc


def run_mrp(inp: MrpInput) -> dict:
    items = {i.id: i for i in inp.items}
    llc = low_level_codes(inp.items, inp.boms)
    gross: dict[str, list[tuple[date, float, str]]] = defaultdict(list)
    for d in inp.demands:
        gross[d.item_id].append((d.due, d.qty, d.source))
    receipts: dict[str, list[Receipt]] = defaultdict(list)
    for r in inp.receipts:
        receipts[r.item_id].append(r)

    recs: list[dict] = []
    rows: list[dict] = []
    shortages: list[dict] = []
    for item_id in sorted(items, key=lambda i: (llc[i], items[i].sku)):
        it = items[item_id]
        reqs = sorted(gross[item_id])
        sched = sorted(receipts[item_id], key=lambda r: r.due)
        available = it.on_hand - it.reserved - it.safety_stock
        total_gross = sum(q for _, q, _ in reqs)
        total_receipts = sum(r.qty for r in sched)
        net_total = 0.0
        ri = 0
        for due, qty, source in reqs:
            while ri < len(sched) and sched[ri].due <= due:
                available += sched[ri].qty
                ri += 1
            if available >= qty:
                available -= qty
                continue
            before = available
            shortfall = qty - available  # includes rebuilding safety stock if already below it
            available = 0.0
            order_qty = max(shortfall, it.min_lot) if it.min_lot else shortfall
            order_qty = math.ceil(round(order_qty * 1000, 6)) / 1000
            net_total += shortfall
            makes = item_id in inp.boms
            lead = it.lead_time_days
            cap_days = 0
            if makes and it.capacity_per_day:
                cap_days = math.ceil(order_qty / it.capacity_per_day)
                lead = max(lead, cap_days)
            release = due - timedelta(days=lead)
            late = release < inp.today
            available += order_qty - shortfall  # lot-size excess carries forward
            why = (
                f"Gross {qty:g} for {source} due {due}; projected available after safety stock "
                f"{before:g}; net {shortfall:g}."
            )
            if makes:
                why += f" Lead time {lead}d (item {it.lead_time_days}d" + (f", capacity {it.capacity_per_day:g}/day needs {cap_days}d" if cap_days else "") + ")."
            else:
                why += f" Supplier lead time {lead}d."
            if late:
                why += f" Release date {release} is in the past: expedite or reschedule."
            recs.append({
                "type": "PRODUCE" if makes else "PURCHASE",
                "itemId": item_id, "sku": it.sku, "qty": round(order_qty, 3),
                "releaseDate": release.isoformat(), "dueDate": due.isoformat(), "late": late,
                "supplier": None if makes else it.supplier, "estimatedCost": round(order_qty * it.unit_cost, 2),
                "explanation": why,
            })
            if late:
                reason = "capacity constraint" if cap_days > it.lead_time_days else "insufficient lead time"
                shortages.append({"itemId": item_id, "sku": it.sku, "shortQty": round(shortfall, 3), "neededBy": due.isoformat(), "reason": reason})
            if makes:
                for c in inp.boms[item_id]:
                    gross[c.component_id].append((release, round(order_qty * c.qty_per, 3), f"{it.sku} planned order"))
        while ri < len(sched):
            available += sched[ri].qty
            ri += 1
        projected_end = available + it.safety_stock
        if net_total == 0 and it.reorder_point and projected_end < it.reorder_point:
            qty = round(it.reorder_point + it.safety_stock - projected_end, 3)
            recs.append({
                "type": "REORDER", "itemId": item_id, "sku": it.sku, "qty": qty,
                "releaseDate": inp.today.isoformat(), "dueDate": (inp.today + timedelta(days=it.lead_time_days)).isoformat(), "late": False,
                "supplier": it.supplier, "estimatedCost": round(qty * it.unit_cost, 2),
                "explanation": f"Projected position {projected_end:g} below reorder point {it.reorder_point:g}; replenish to ROP + safety stock.",
            })
        rows.append({
            "itemId": item_id, "sku": it.sku, "type": it.type, "lowLevelCode": llc[item_id],
            "onHand": it.on_hand, "reserved": it.reserved, "safetyStock": it.safety_stock,
            "grossRequirements": round(total_gross, 3), "scheduledReceipts": round(total_receipts, 3),
            "netRequirements": round(net_total, 3), "projectedEnd": round(projected_end, 3),
        })
    return {
        "today": inp.today.isoformat(),
        "items": rows,
        "recommendations": sorted(recs, key=lambda r: (r["releaseDate"], r["sku"])),
        "shortages": shortages,
        "summary": {
            "purchaseOrders": sum(1 for r in recs if r["type"] == "PURCHASE"),
            "productionOrders": sum(1 for r in recs if r["type"] == "PRODUCE"),
            "reorders": sum(1 for r in recs if r["type"] == "REORDER"),
            "lateOrders": sum(1 for r in recs if r["late"]),
            "estimatedPurchaseCost": round(sum(r["estimatedCost"] for r in recs if r["type"] != "PRODUCE"), 2),
        },
        "assumptions": ASSUMPTIONS,
    }


ASSUMPTIONS = [
    "Lot-for-lot sizing, rounded up to the item's minimum lot when set.",
    "Safety stock is never planned to be consumed; it is subtracted from projected availability.",
    "Reserved stock (active work-order reservations) is unavailable for new demand.",
    "Scheduled receipts = open lines of APPROVED/ACKNOWLEDGED/PARTIALLY_RECEIVED POs and remaining quantity of open work orders, available on their due date.",
    "Purchase lead time = item lead time; production lead time = max(item lead time, ceil(qty / work-center capacity per day)).",
    "Dependent demand for components falls on the parent's planned release date.",
    "Quantities are converted to stock units with BOM scrap allowances applied before planning.",
    "Sandbox (incident simulation) warehouses are excluded.",
]
