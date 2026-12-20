"""Read-only data access. Express/PostgreSQL owns all business data; this service never writes."""

from __future__ import annotations

import logging
import os
from contextlib import contextmanager

import pandas as pd
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

_pool: ConnectionPool | None = None
GUARDS = "SET TRANSACTION READ ONLY; SET LOCAL statement_timeout = '15s'"


def pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        url = os.environ.get("DATABASE_URL", "postgresql://localhost:5432/supplysphere")
        # Small pool for Neon free tier. No startup "options": Neon's pooled endpoint (PgBouncer) rejects them.
        _pool = ConnectionPool(url, min_size=1, max_size=int(os.environ.get("DB_POOL_MAX", "4")), open=True)
    return _pool


@contextmanager
def conn():
    with pool().connection() as c:  # one transaction per checkout; committed/rolled back on exit
        c.row_factory = dict_row
        # Transaction-scoped guards: valid through PgBouncer and reset at transaction end, so nothing leaks between checkouts.
        c.execute(GUARDS)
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
    except Exception as e:  # noqa: BLE001 - readiness must never raise
        logging.getLogger("analytics").warning("database readiness check failed: %s", type(e).__name__)
        return False


def close() -> None:
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None
