"""Read-only data access. Express/PostgreSQL owns all business data; this service never writes."""

from __future__ import annotations

import os
from contextlib import contextmanager

import pandas as pd
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

_pool: ConnectionPool | None = None


def pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        url = os.environ.get("DATABASE_URL", "postgresql://localhost:5432/supplysphere")
        # Small pool for Neon free tier; read-only transactions enforce the service boundary.
        _pool = ConnectionPool(url, min_size=1, max_size=int(os.environ.get("DB_POOL_MAX", "4")), open=True,
                               kwargs={"options": "-c default_transaction_read_only=on -c statement_timeout=15000"})
    return _pool


@contextmanager
def conn():
    with pool().connection() as c:
        c.row_factory = dict_row
        yield c


def rows(sql: str, params: dict | None = None) -> list[dict]:
    with conn() as c:
        return list(c.execute(sql, params or {}).fetchall())


def frame(sql: str, params: dict | None = None) -> pd.DataFrame:
    return pd.DataFrame(rows(sql, params))


def ping() -> bool:
    try:
        rows("SELECT 1 AS ok")
        return True
    except Exception:  # noqa: BLE001 - readiness must never raise
        return False


def close() -> None:
    if _pool is not None:
        _pool.close()
