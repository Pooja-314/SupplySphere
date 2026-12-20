from datetime import date, timedelta

import pytest
from pydantic import ValidationError

from app.mrp import MrpInput, low_level_codes, run_mrp

T = date(2027, 1, 4)


def base(**over):
    data = {
        "today": T,
        "items": [
            {"id": "FG", "sku": "FG-PUMP", "type": "FINISHED", "lead_time_days": 2, "capacity_per_day": 10},
            {"id": "SUB", "sku": "CMP-IMP", "type": "COMPONENT", "lead_time_days": 1, "capacity_per_day": 50},
            {"id": "RM1", "sku": "RM-BLANK", "lead_time_days": 7, "on_hand": 10, "safety_stock": 5, "unit_cost": 100, "supplier": "Shakti"},
            {"id": "RM2", "sku": "RM-BOLT", "lead_time_days": 3, "on_hand": 1000, "reserved": 100, "unit_cost": 1, "reorder_point": 2000},
        ],
        "boms": {"FG": [{"component_id": "SUB", "qty_per": 2}, {"component_id": "RM2", "qty_per": 6}], "SUB": [{"component_id": "RM1", "qty_per": 1.03}]},
        "demands": [{"item_id": "FG", "qty": 20, "due": T + timedelta(days=14), "source": "SO-1"}],
    }
    data.update(over)
    return MrpInput(**data)


def rec(result, sku, kind=None):
    return [r for r in result["recommendations"] if r["sku"] == sku and (kind is None or r["type"] == kind)]


def test_low_level_codes():
    inp = base()
    assert low_level_codes(inp.items, inp.boms) == {"FG": 0, "SUB": 1, "RM1": 2, "RM2": 1}


def test_multi_level_explosion_and_netting():
    r = run_mrp(base())
    fg = rec(r, "FG-PUMP", "PRODUCE")[0]
    assert fg["qty"] == 20
    # capacity 10/day -> 2 days, lead time max(2, 2) = 2
    assert fg["releaseDate"] == (T + timedelta(days=12)).isoformat()
    sub = rec(r, "CMP-IMP", "PRODUCE")[0]
    assert sub["qty"] == 40 and sub["dueDate"] == fg["releaseDate"]
    # RM1: gross 41.2, available 10 - 5 safety = 5 -> net 36.2
    rm1 = rec(r, "RM-BLANK", "PURCHASE")[0]
    assert rm1["qty"] == pytest.approx(36.2)
    assert rm1["supplier"] == "Shakti"
    assert "Supplier lead time 7d" in rm1["explanation"]
    # RM2: gross 120, available 900 -> no purchase, but below reorder point -> REORDER
    assert not rec(r, "RM-BOLT", "PURCHASE")
    assert rec(r, "RM-BOLT", "REORDER")[0]["qty"] == pytest.approx(2000 - 780)


def test_scheduled_receipts_reduce_net_requirements():
    r = run_mrp(base(receipts=[{"item_id": "RM1", "qty": 30, "due": T + timedelta(days=5)}]))
    assert rec(r, "RM-BLANK", "PURCHASE")[0]["qty"] == pytest.approx(6.2)


def test_receipt_after_need_date_does_not_count():
    r = run_mrp(base(receipts=[{"item_id": "RM1", "qty": 30, "due": T + timedelta(days=60)}]))
    assert rec(r, "RM-BLANK", "PURCHASE")[0]["qty"] == pytest.approx(36.2)


def test_capacity_constraint_extends_lead_time_and_flags_late():
    r = run_mrp(base(demands=[{"item_id": "FG", "qty": 100, "due": T + timedelta(days=5), "source": "SO-BIG"}]))
    fg = rec(r, "FG-PUMP", "PRODUCE")[0]
    assert fg["releaseDate"] == (T - timedelta(days=5)).isoformat()  # needs 10 days of capacity
    assert fg["late"] is True
    assert any(s["sku"] == "FG-PUMP" and s["reason"] == "capacity constraint" for s in r["shortages"])


def test_safety_stock_deficit_is_replenished():
    r = run_mrp(base(demands=[{"item_id": "RM1", "qty": 1, "due": T + timedelta(days=30)}], items=[
        {"id": "FG", "sku": "FG-PUMP"}, {"id": "SUB", "sku": "CMP-IMP"}, {"id": "RM2", "sku": "RM-BOLT"},
        {"id": "RM1", "sku": "RM-BLANK", "on_hand": 2, "safety_stock": 5, "lead_time_days": 7},
    ]))
    assert rec(r, "RM-BLANK", "PURCHASE")[0]["qty"] == pytest.approx(4)  # 1 demand + 3 to restore safety


def test_min_lot_rounds_up():
    items = base().model_dump()["items"]
    items[2]["min_lot"] = 100
    assert rec(run_mrp(base(items=items)), "RM-BLANK", "PURCHASE")[0]["qty"] == 100


def test_rejects_cycles_and_unknown_items():
    with pytest.raises(ValidationError, match="circular BOM"):
        base(boms={"FG": [{"component_id": "SUB", "qty_per": 1}], "SUB": [{"component_id": "FG", "qty_per": 1}]})
    with pytest.raises(ValidationError, match="unknown item"):
        base(demands=[{"item_id": "NOPE", "qty": 1, "due": T}])
    with pytest.raises(ValidationError):
        base(demands=[{"item_id": "FG", "qty": -5, "due": T}])


def test_output_is_explainable():
    r = run_mrp(base())
    assert r["assumptions"] and all(x["explanation"] for x in r["recommendations"])
    assert r["summary"]["productionOrders"] == 2
