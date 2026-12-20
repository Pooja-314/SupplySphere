"""MRP correctness + performance benchmark on a synthetic 3-level BOM network.

Run: python bench.py  (writes samples/benchmark.json)
"""

import json
import random
import time
from datetime import date, timedelta
from pathlib import Path

from app.mrp import MrpInput, run_mrp


def build(n_fg: int, n_sub: int, n_raw: int, n_orders: int, seed: int = 7) -> MrpInput:
    rnd = random.Random(seed)
    today = date(2027, 1, 4)
    items = [{"id": f"F{i}", "sku": f"FG-{i}", "type": "FINISHED", "lead_time_days": 2, "capacity_per_day": 40} for i in range(n_fg)]
    items += [{"id": f"S{i}", "sku": f"SUB-{i}", "type": "COMPONENT", "lead_time_days": 1, "capacity_per_day": 200, "on_hand": rnd.randint(0, 50)} for i in range(n_sub)]
    items += [{"id": f"R{i}", "sku": f"RM-{i}", "lead_time_days": rnd.randint(3, 21), "on_hand": rnd.randint(0, 2000), "safety_stock": 50, "reorder_point": 300, "unit_cost": rnd.uniform(1, 500)} for i in range(n_raw)]
    boms = {f"F{i}": [{"component_id": f"S{rnd.randrange(n_sub)}", "qty_per": rnd.randint(1, 3)}] + [{"component_id": f"R{j}", "qty_per": rnd.randint(1, 8)} for j in rnd.sample(range(n_raw), 4)] for i in range(n_fg)}
    boms |= {f"S{i}": [{"component_id": f"R{j}", "qty_per": round(rnd.uniform(0.1, 3), 3)} for j in rnd.sample(range(n_raw), 3)] for i in range(n_sub)}
    demands = [{"item_id": f"F{rnd.randrange(n_fg)}", "qty": rnd.randint(5, 200), "due": today + timedelta(days=rnd.randint(1, 90))} for _ in range(n_orders)]
    return MrpInput(today=today, items=items, boms=boms, demands=demands)


def conservation_check(inp: MrpInput, out: dict) -> bool:
    """Every raw item's planned purchases + usable stock must cover its gross requirement."""
    rows = {r["itemId"]: r for r in out["items"]}
    for it in inp.items:
        if it.id in inp.boms:
            continue
        r = rows[it.id]
        planned = sum(x["qty"] for x in out["recommendations"] if x["itemId"] == it.id and x["type"] == "PURCHASE")
        if planned + max(it.on_hand - it.reserved - it.safety_stock, 0) + 1e-6 < r["grossRequirements"] - 0:
            return False
    return True


if __name__ == "__main__":
    results = []
    for size in [(15, 5, 25, 50), (100, 30, 300, 1000), (500, 100, 1500, 5000)]:
        inp = build(*size)
        t = time.perf_counter()
        out = run_mrp(inp)
        ms = (time.perf_counter() - t) * 1000
        results.append({"finished": size[0], "components": size[1], "raw": size[2], "orders": size[3], "runtimeMs": round(ms, 1),
                        "recommendations": len(out["recommendations"]), "conservationOk": conservation_check(inp, out)})
        print(results[-1])
    Path("samples").mkdir(exist_ok=True)
    Path("samples/benchmark.json").write_text(json.dumps(results, indent=2))
    sample = build(3, 2, 6, 5, seed=1)
    Path("samples/mrp_sample_input.json").write_text(sample.model_dump_json(indent=2))
    Path("samples/mrp_sample_output.json").write_text(json.dumps(run_mrp(sample), indent=2))
