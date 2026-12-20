"""Regression: Neon's pooled endpoint rejects startup 'options' (statement_timeout, default_transaction_read_only)."""

import os

os.environ.setdefault("DATABASE_URL", "postgresql://ss:ss@localhost:5432/supplysphere_test")

import psycopg  # noqa: E402
import pytest  # noqa: E402

from app import db  # noqa: E402


def test_pool_sends_no_startup_options():
    p = db.pool()
    assert "options" not in p.kwargs
    assert "statement_timeout" not in p.conninfo and "options" not in psycopg.conninfo.conninfo_to_dict(p.conninfo)


def test_guards_are_transaction_scoped():
    with db.conn() as c:
        assert c.execute("SHOW transaction_read_only").fetchone()["transaction_read_only"] == "on"
        assert c.execute("SHOW statement_timeout").fetchone()["statement_timeout"] == "15s"
        with pytest.raises(psycopg.errors.ReadOnlySqlTransaction):
            c.execute("CREATE TEMP TABLE x (i int)")
    with db.pool().connection() as raw:  # same pooled connection, new transaction: settings did not leak
        assert raw.execute("SHOW statement_timeout").fetchone()[0] == "0"
        assert raw.execute("SHOW transaction_read_only").fetchone()[0] == "off"


def teardown_module():
    db.close()
