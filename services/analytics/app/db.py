"""Read-only data access. Express/PostgreSQL owns all business data; this service never writes."""

from __future__ import annotations

import logging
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
    except Exception as e:  # noqa: BLE001 - readiness must never raise
        # TEMPORARY diagnostic: type + libpq message (contains host/IP, never the password) and the chained cause.
        cause = e.__cause__ or e.__context__
        logging.getLogger("analytics").warning("dbdiag ready_failed type=%s msg=%s cause_type=%s cause=%s",
                                               type(e).__name__, str(e)[:500], type(cause).__name__ if cause else None, str(cause)[:500] if cause else None)
        return False


def close() -> None:
    if _pool is not None:
        _pool.close()
