"""Helpers for DATABASE tests of the loader. Every call goes through the disposable-target guard (127.0.0.1:55434 only)."""
import os
import re
import shutil
import subprocess
import uuid
from pathlib import Path

import pytest

from pg_test_guard import assert_disposable_target

URL = os.environ.get("NIRAMAYA_TEST_PG_URL")
ENABLED = bool(URL and os.environ.get("NIRAMAYA_TEST_PG_DISPOSABLE") == "yes" and shutil.which("psql"))
SKIP_REASON = "no disposable PostgreSQL test instance configured (NIRAMAYA_TEST_PG_URL + NIRAMAYA_TEST_PG_DISPOSABLE=yes + psql)"
SQL = Path(__file__).resolve().parent.parent / "sql"
MIGRATIONS = sorted(SQL.glob("V[0-9][0-9][0-9]__*.sql"))


def target(db: str) -> str:
    t = re.sub(r"/[^/]*$", f"/{db}", URL)
    assert_disposable_target(t)
    return t


def psql(db: str, sql: str, role: str | None = None) -> subprocess.CompletedProcess:
    pre = f"SET ROLE {role};\n" if role else ""
    return subprocess.run(["psql", target(db), "-v", "ON_ERROR_STOP=1", "-X", "-q", "-A", "-t"], input=pre + sql, text=True,
                          encoding="utf-8", capture_output=True)


def q(db: str, sql: str, role: str | None = None) -> list[str]:
    r = psql(db, sql, role)
    assert r.returncode == 0, r.stderr[:400]
    return [l for l in r.stdout.splitlines() if l != ""]


def new_database() -> str:
    assert_disposable_target(URL)
    name = "niramaya_test_" + uuid.uuid4().hex[:8]
    assert psql("postgres", f"CREATE DATABASE {name};").returncode == 0
    assert psql(name, "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anomaly_admin') THEN "
                      "CREATE ROLE anomaly_admin SUPERUSER; END IF; END $$;").returncode == 0
    for f in MIGRATIONS:
        r = psql(name, f.read_text(encoding="utf-8"), role="anomaly_admin")
        assert r.returncode == 0, (f.name, r.stderr[:400])
    return name


def drop_database(name: str) -> None:
    psql("postgres", f"DROP DATABASE IF EXISTS {name};")


@pytest.fixture
def db():
    name = new_database()
    yield name
    drop_database(name)


def dump_everything(db: str) -> str:
    """Every persisted value of the snapshot schema as text (to search for leaks)."""
    out = []
    tables = q(db, "SELECT table_name FROM information_schema.tables WHERE table_schema='src' AND table_type='BASE TABLE' ORDER BY 1")
    for t in tables:
        out += q(db, f"SELECT x::text FROM src.{t} x")
    out += q(db, "SELECT x::text FROM meta.schema_migrations x")
    return "\n".join(out)
