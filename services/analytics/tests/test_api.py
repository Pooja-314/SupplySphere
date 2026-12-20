"""API tests against the seeded PostgreSQL database (same DB the Express tests seed)."""

import os
import time

import jwt
import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("JWT_ACCESS_SECRET", "test-secret-test-secret-123456")
os.environ.setdefault("DATABASE_URL", "postgresql://ss:ss@localhost:5432/supplysphere_test")

from app import db  # noqa: E402
from app.main import app  # noqa: E402

client = TestClient(app)


def teardown_module():
    db.close()


def token(email: str, secret: str | None = None, exp: int = 600) -> dict:
    uid = db.rows('SELECT id FROM "User" WHERE email = %(e)s', {"e": email})[0]["id"]
    t = jwt.encode({"sub": uid, "exp": int(time.time()) + exp}, secret or os.environ["JWT_ACCESS_SECRET"], algorithm="HS256")
    return {"Authorization": f"Bearer {t}"}


@pytest.fixture(scope="module")
def planner():
    return token("planner@supplysphere.demo")


def test_health_and_ready():
    assert client.get("/health").json() == {"status": "ok"}
    assert client.get("/ready").json()["database"] == "up"


def test_auth_required_and_role_enforced():
    assert client.get("/api/v1/analytics/production-yield").status_code == 401
    assert client.get("/api/v1/analytics/production-yield", headers=token("planner@supplysphere.demo", secret="wrong-secret-wrong-secret")).status_code == 401
    assert client.get("/api/v1/analytics/production-yield", headers=token("planner@supplysphere.demo", exp=-10)).status_code == 401
    r = client.get("/api/v1/analytics/production-yield", headers=token("supplier@supplysphere.demo"))
    assert r.status_code == 403 and r.json()["error"]["code"] == "FORBIDDEN"
    assert client.get("/api/v1/mrp/plan", headers=token("finance@supplysphere.demo")).status_code == 403


def test_live_mrp_plan(planner):
    r = client.get("/api/v1/mrp/plan?horizonDays=90&includeForecast=true", headers=planner)
    assert r.status_code == 200
    d = r.json()["data"]
    assert d["items"] and d["assumptions"]
    assert d["summary"]["purchaseOrders"] + d["summary"]["reorders"] > 0
    assert all("explanation" in x for x in d["recommendations"])
    assert not any(i["sku"].startswith("SIM-") for i in d["items"])


def test_mrp_run_validation(planner):
    bad = {"today": "2027-01-01", "items": [{"id": "A", "sku": "A"}], "demands": [{"item_id": "B", "qty": 1, "due": "2027-01-02"}]}
    r = client.post("/api/v1/mrp/run", json=bad, headers=planner)
    assert r.status_code == 422 and r.json()["error"]["code"] == "VALIDATION_ERROR"


def test_shortages_forecast_rop_capacity(planner):
    assert "shortages" in client.get("/api/v1/mrp/shortages", headers=planner).json()["data"]
    f = client.get("/api/v1/planning/forecast", headers=planner).json()["data"]
    assert f and f[0]["method"].endswith("shipped quantity")
    rop = client.get("/api/v1/planning/reorder-points?pageSize=5", headers=planner).json()
    assert len(rop["data"]) == 5 and rop["meta"]["total"] >= 25
    cap = client.get("/api/v1/planning/capacity?days=7", headers=planner).json()["data"]
    assert len(cap[0]["daily"]) == 7


@pytest.mark.parametrize("path", [
    "supplier-performance", "inventory-aging", "inventory-turnover", "production-yield", "production-downtime",
    "order-fulfillment", "quality-rejection", "stock-shortage", "procurement-expenditure?groupBy=supplier", "production-efficiency",
])
def test_analytics_endpoints(path, planner):
    r = client.get(f"/api/v1/analytics/{path}", headers=planner)
    assert r.status_code == 200, r.text
    assert r.json()["data"] is not None


def test_analytics_values_and_pagination(planner):
    sp = client.get("/api/v1/analytics/supplier-performance?pageSize=5&page=1", headers=planner).json()
    assert len(sp["data"]) == 5 and sp["meta"]["total"] == 12
    y = client.get("/api/v1/analytics/production-yield", headers=planner).json()["data"]
    assert all(0 < row["yieldPct"] <= 100 for row in y)
    q = client.get("/api/v1/analytics/quality-rejection", headers=planner).json()["data"]
    assert q["overallRejectionPct"] > 0
    aging = client.get("/api/v1/analytics/inventory-aging", headers=planner).json()
    assert {b["bucket"] for b in aging["buckets"]} <= {"0-30", "31-60", "61-90", "91-180", "180+"}
    assert client.get("/api/v1/analytics/procurement-expenditure?groupBy=nope", headers=planner).status_code == 422
    assert client.get("/api/v1/analytics/supplier-performance?pageSize=500", headers=planner).status_code == 422
