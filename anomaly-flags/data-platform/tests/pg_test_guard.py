"""Safety guard for the database integration tests: they may ONLY target the dedicated disposable test instance
(127.0.0.1:55434), and must refuse the persistent database (port 55433 / database 'anomaly') and anything else."""
from __future__ import annotations

import os
from typing import Mapping
from urllib.parse import unquote, urlsplit

DISPOSABLE_PORT = 55434
PERSISTENT_PORT = 55433
PERSISTENT_DB = "anomaly"
LOOPBACK = {"localhost", "127.0.0.1", "::1"}


class UnsafeTarget(Exception):
    pass


def assert_disposable_target(url: str | None, env: Mapping[str, str] | None = None) -> None:
    env = os.environ if env is None else env
    if not url:
        raise UnsafeTarget("no test database URL given")
    try:
        u = urlsplit(url)
        port = u.port
    except ValueError:
        raise UnsafeTarget("unparseable test database URL") from None
    if u.scheme not in ("postgresql", "postgres"):
        raise UnsafeTarget("URL must be a postgresql:// URL")
    if u.query or u.fragment:
        raise UnsafeTarget("query string/fragment not allowed (it can override host, port or database)")
    if u.password:
        raise UnsafeTarget("do not embed a password in the URL; use PGPASSWORD")
    if env.get("PGSERVICE") or env.get("PGSERVICEFILE"):
        raise UnsafeTarget("PGSERVICE/PGSERVICEFILE must not be set (it can redirect the connection)")
    host = (u.hostname or "").lower()
    if host not in LOOPBACK:
        raise UnsafeTarget("test database must be on a loopback host given explicitly in the URL")
    if port is None:
        raw = env.get("PGPORT")
        port = int(raw) if raw and raw.isdigit() else 5432
    db = unquote(u.path.lstrip("/")) or env.get("PGDATABASE", "")
    if port == PERSISTENT_PORT:
        raise UnsafeTarget(f"refusing port {PERSISTENT_PORT}: that is the PERSISTENT niramaya-anomaly-db")
    if db.strip().lower() == PERSISTENT_DB:
        raise UnsafeTarget(f"refusing database {PERSISTENT_DB!r}: that is the persistent application database")
    if port != DISPOSABLE_PORT:
        raise UnsafeTarget(f"only the disposable test instance on port {DISPOSABLE_PORT} is allowed (got {port})")
