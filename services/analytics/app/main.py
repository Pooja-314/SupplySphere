"""SupplySphere planning & operations analytics service (FastAPI).

Bounded context: read-only analytics and MRP over data owned by the Express API.
"""

from __future__ import annotations

import logging
import os
import time
import uuid
from contextlib import asynccontextmanager
from datetime import date, timedelta
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import analytics, db, planning
from .auth import ANALYTICS_ROLES, MRP_ROLES, require
from .mrp import MrpInput, run_mrp

logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"), format='{"ts":"%(asctime)s","level":"%(levelname)s","msg":"%(message)s"}')
log = logging.getLogger("analytics")


@asynccontextmanager
async def lifespan(_: FastAPI):
    _db_diagnostics()
    yield
    db.close()  # graceful shutdown: release pooled connections


def _db_diagnostics() -> None:
    """TEMPORARY: log DNS/connection target for DATABASE_URL without secrets. Remove after the Neon issue is resolved."""
    import socket
    from urllib.parse import parse_qs, urlsplit

    import psycopg
    import psycopg_pool

    raw = os.environ.get("DATABASE_URL")
    log.info("dbdiag driver=psycopg %s psycopg_pool %s path=app/db.py:pool() -> ConnectionPool(DATABASE_URL) set=%s", psycopg.__version__, psycopg_pool.__version__, bool(raw))
    if not raw:
        return
    u = urlsplit(raw)
    q = parse_qs(u.query)
    host, port = u.hostname or "", u.port or 5432
    log.info("dbdiag target host=%s port=%s db=%s user_set=%s password_set=%s sslmode=%s hostaddr_set=%s pooled=%s query_keys=%s",
             host, port, u.path.lstrip("/"), bool(u.username), bool(u.password), q.get("sslmode", ["(default)"])[0], "hostaddr" in q, "-pooler" in host, sorted(q))
    for name, fam in (("ipv4", socket.AF_INET), ("ipv6", socket.AF_INET6)):
        try:
            addrs = sorted({a[4][0] for a in socket.getaddrinfo(host, port, fam, socket.SOCK_STREAM)})
            log.info("dbdiag dns %s=%s", name, addrs)
        except OSError as e:
            log.info("dbdiag dns %s=none (%s)", name, e)
    order = [(socket.AddressFamily(a[0]).name, a[4][0]) for a in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)]
    log.info("dbdiag default order (psycopg tries each in turn)=%s", order)
    import time
    for fam, ip in dict.fromkeys(order):  # raw TCP reachability per address, 4 s timeout
        t = time.perf_counter()
        try:
            socket.create_connection((ip, port), timeout=4).close()
            log.info("dbdiag tcp family=%s ip=%s result=ok ms=%.0f", fam, ip, (time.perf_counter() - t) * 1000)
        except OSError as e:
            log.info("dbdiag tcp family=%s ip=%s result=fail ms=%.0f error=%s errno=%s", fam, ip, (time.perf_counter() - t) * 1000, type(e).__name__, e.errno)
    # psycopg raises only the LAST failed attempt; per-attempt reasons are logged at DEBUG on "psycopg" (host/hostaddr only, no password).
    logging.getLogger("psycopg").setLevel(logging.DEBUG)


app = FastAPI(title="SupplySphere Analytics & MRP", version="1.0.0", lifespan=lifespan,
              description="Read-only planning and analytics service. Auth: Bearer JWT issued by the SupplySphere API.")
app.add_middleware(CORSMiddleware, allow_origins=[o.strip() for o in os.environ.get("CORS_ORIGINS", "http://localhost:3000").split(",")],
                   allow_methods=["GET", "POST"], allow_headers=["Authorization", "Content-Type", "X-Request-Id"], expose_headers=["X-Request-Id"])


@app.middleware("http")
async def request_context(request: Request, call_next):
    rid = request.headers.get("X-Request-Id") or str(uuid.uuid4())
    request.state.rid = rid
    t = time.perf_counter()
    try:
        resp = await call_next(request)
    except Exception:  # noqa: BLE001
        log.exception("unhandled error rid=%s", rid)
        resp = JSONResponse({"error": {"code": "INTERNAL_ERROR", "message": "An unexpected error occurred", "requestId": rid}}, status_code=500)
    resp.headers["X-Request-Id"] = rid
    if not request.url.path.startswith("/health"):
        log.info("%s %s %s %.1fms rid=%s", request.method, request.url.path, resp.status_code, (time.perf_counter() - t) * 1000, rid)
    return resp


@app.exception_handler(HTTPException)
async def http_error(request: Request, exc: HTTPException):
    detail = exc.detail if isinstance(exc.detail, dict) else {"code": "ERROR", "message": str(exc.detail)}
    return JSONResponse({"error": {**detail, "requestId": getattr(request.state, "rid", None)}}, status_code=exc.status_code)


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    details = [{"loc": list(e["loc"]), "msg": e["msg"]} for e in exc.errors()]
    return JSONResponse({"error": {"code": "VALIDATION_ERROR", "message": "Request validation failed", "details": details, "requestId": getattr(request.state, "rid", None)}}, status_code=422)


@app.exception_handler(ValueError)
async def value_error(request: Request, exc: ValueError):
    return JSONResponse({"error": {"code": "INVALID_INPUT", "message": str(exc)[:300], "requestId": getattr(request.state, "rid", None)}}, status_code=422)


def page(items: list, p: int, size: int) -> dict:
    return {"data": items[(p - 1) * size: p * size], "meta": {"page": p, "pageSize": size, "total": len(items), "totalPages": -(-len(items) // size)}}


Page = Query(1, ge=1, alias="page")
Size = Query(20, ge=1, le=100, alias="pageSize")
Since = Query(None, description="ISO date; defaults to 180 days ago")
since_or_default = lambda s: s or (date.today() - timedelta(days=180))  # noqa: E731


@app.get("/health", tags=["ops"])
def health():
    return {"status": "ok"}


@app.get("/ready", tags=["ops"])
def ready():
    ok = db.ping()
    return JSONResponse({"status": "ready" if ok else "not_ready", "database": "up" if ok else "down"}, status_code=200 if ok else 503)


# ---------- MRP & planning
@app.post("/api/v1/mrp/run", tags=["mrp"], summary="Run MRP on a supplied dataset (pure engine)")
def mrp_run(body: MrpInput, _=Depends(require(MRP_ROLES))):
    return {"data": run_mrp(body)}


@app.get("/api/v1/mrp/plan", tags=["mrp"], summary="Run MRP on live data")
def mrp_plan(horizon_days: int = Query(60, ge=7, le=365, alias="horizonDays"), include_forecast: bool = Query(False, alias="includeForecast"), _=Depends(require(MRP_ROLES))):
    t = time.perf_counter()
    result = run_mrp(planning.load_input(include_forecast=include_forecast, horizon_days=horizon_days))
    result["runtimeMs"] = round((time.perf_counter() - t) * 1000, 1)
    result["horizonDays"] = horizon_days
    result["includeForecast"] = include_forecast
    return {"data": result}


@app.get("/api/v1/mrp/shortages", tags=["mrp"], summary="Material shortage report")
def mrp_shortages(_=Depends(require(MRP_ROLES))):
    r = run_mrp(planning.load_input())
    return {"data": {"shortages": r["shortages"], "lateRecommendations": [x for x in r["recommendations"] if x["late"]]}}


@app.get("/api/v1/planning/forecast", tags=["planning"], summary="Demand forecast baseline (moving average)")
def forecast(weeks: int = Query(12, ge=2, le=52), _=Depends(require(MRP_ROLES))):
    return {"data": planning.forecast_baseline(weeks_history=weeks)}


@app.get("/api/v1/planning/reorder-points", tags=["planning"], summary="Reorder point recommendations")
def rop(lookback_days: int = Query(90, ge=7, le=365, alias="lookbackDays"), p: int = Page, size: int = Size, _=Depends(require(MRP_ROLES))):
    return page(planning.reorder_points(lookback_days), p, size)


@app.get("/api/v1/planning/capacity", tags=["planning"], summary="Work-center load vs capacity")
def cap(days: int = Query(14, ge=1, le=60), _=Depends(require(MRP_ROLES))):
    return {"data": planning.capacity(days)}


# ---------- Analytics
@app.get("/api/v1/analytics/supplier-performance", tags=["analytics"])
def supplier_performance(since: date | None = Since, p: int = Page, size: int = Size, _=Depends(require(ANALYTICS_ROLES))):
    return page(analytics.supplier_performance(since_or_default(since)), p, size)


@app.get("/api/v1/analytics/inventory-aging", tags=["analytics"])
def inventory_aging(p: int = Page, size: int = Size, _=Depends(require(ANALYTICS_ROLES))):
    rows = analytics.inventory_aging()
    return {**page(rows, p, size), "buckets": analytics.aging_buckets(rows)}


@app.get("/api/v1/analytics/inventory-turnover", tags=["analytics"])
def inventory_turnover(days: int = Query(90, ge=7, le=365), p: int = Page, size: int = Size, _=Depends(require(ANALYTICS_ROLES))):
    return page(analytics.inventory_turnover(days), p, size)


@app.get("/api/v1/analytics/production-yield", tags=["analytics"])
def production_yield(_=Depends(require(ANALYTICS_ROLES))):
    return {"data": analytics.production_yield()}


@app.get("/api/v1/analytics/production-downtime", tags=["analytics"])
def production_downtime(_=Depends(require(ANALYTICS_ROLES))):
    return {"data": analytics.production_downtime()}


@app.get("/api/v1/analytics/order-fulfillment", tags=["analytics"])
def order_fulfillment(_=Depends(require(ANALYTICS_ROLES))):
    return {"data": analytics.order_fulfillment()}


@app.get("/api/v1/analytics/quality-rejection", tags=["analytics"])
def quality_rejection(since: date | None = Since, _=Depends(require(ANALYTICS_ROLES))):
    return {"data": analytics.quality_rejection(since_or_default(since))}


@app.get("/api/v1/analytics/stock-shortage", tags=["analytics"])
def stock_shortage(p: int = Page, size: int = Size, _=Depends(require(ANALYTICS_ROLES))):
    return page(analytics.stock_shortage(), p, size)


@app.get("/api/v1/analytics/procurement-expenditure", tags=["analytics"])
def procurement_expenditure(group_by: Literal["month", "supplier", "category"] = Query("month", alias="groupBy"), since: date | None = Since, _=Depends(require(ANALYTICS_ROLES))):
    return {"data": analytics.procurement_expenditure(group_by, since_or_default(since))}


@app.get("/api/v1/analytics/production-efficiency", tags=["analytics"])
def production_efficiency(_=Depends(require(ANALYTICS_ROLES))):
    return {"data": analytics.production_efficiency()}
