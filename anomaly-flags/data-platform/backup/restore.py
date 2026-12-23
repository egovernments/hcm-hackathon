"""Restore a verified backup into a NEWLY CREATED disposable database, never over anything that exists.

Order: validate names (no docker call yet) -> manifest + checksum -> inspect the target CONTAINER (ports/mounts) -> archive
header/version -> required roles exist -> target DB must not exist -> CREATE DATABASE (this run) -> re-apply database-level ACL
-> pg_restore (single transaction, stop at first error; no clean-and-recreate options of any kind) -> post-restore verification. Any failure after
the CREATE drops ONLY the database this run created. Only codes and check names are ever reported."""
from __future__ import annotations

import json
import logging
from pathlib import Path

from . import archive, inventory, manifest
from .runner import RunnerError
from .safety import ROLE_RE, TARGET_DB_RE, PROTECTED_DB_NAMES, Refused, check_container_facts, check_restore_target

log = logging.getLogger("niramaya.backup")
_PRIV = {"c": "CONNECT", "t": "TEMPORARY", "C": "CREATE"}


class RestoreFailed(Exception):
    def __init__(self, code: str, checks: dict | None = None):
        super().__init__(code)
        self.code = code
        self.checks = checks or {}


def _q(name: str) -> str:
    if not ROLE_RE.match(name) and not TARGET_DB_RE.match(name):
        raise Refused("identifier_invalid")
    return '"' + name + '"'


def acl_statements(target_db: str, inv: dict) -> list[str]:
    """Database-level privileges are not part of a pg_dump archive; replay exactly what the manifest recorded."""
    out, owner = [], inv.get("database_owner")
    pub = inv.get("public_database_privileges")
    if pub is not None and pub != "DEFAULT":
        out.append(f"REVOKE ALL ON DATABASE {_q(target_db)} FROM PUBLIC")
        for p in [x for x in pub.split(",") if x]:
            if p not in set(_PRIV.values()):
                raise Refused("acl_privilege_unknown")
            out.append(f"GRANT {p} ON DATABASE {_q(target_db)} TO PUBLIC")
    flags = {r["name"]: r for r in inv.get("roles", [])}
    for role, chars in sorted((inv.get("database_privileges") or {}).items()):
        if role == owner or flags.get(role, {}).get("superuser"):
            continue
        privs = [_PRIV[c] for c in chars if c in _PRIV]
        if len(privs) != len(chars):
            raise Refused("acl_privilege_unknown")
        if privs:
            out.append(f"GRANT {', '.join(privs)} ON DATABASE {_q(target_db)} TO {_q(role)}")
    return out


def _drop_own(runner, target_db: str) -> None:
    if not TARGET_DB_RE.match(target_db) or target_db in PROTECTED_DB_NAMES:       # explicit check: asserts vanish under python -O
        raise Refused("refusing_to_drop_a_non_disposable_database")
    try:
        runner.sql("postgres", f"DROP DATABASE {_q(target_db)}")
    except RunnerError:
        log.error("cleanup of the database created by this run failed")


def restore_backup(runner, backup: Path | str, target_db: str) -> dict:
    backup = Path(backup)
    check_restore_target(runner.container, target_db, runner.user, runner.password_env)      # nothing has run yet
    m = manifest.load(backup)                                                                   # presence, schema, SHA-256
    check_container_facts(runner.inspect_target())
    try:
        info = runner.sql("postgres", "SELECT current_setting('server_version_num')").strip()
        server_num = int(info)
    except (RunnerError, ValueError):
        raise Refused("target_server_unreachable") from None
    server_major = server_num // 10000
    rc, toc = runner.toc(backup)
    if rc != 0:
        raise Refused("archive_invalid")
    archive.validate(archive.parse_header(toc), server_major, m["postgres_version_num"] // 10000)
    inv = m["inventory"]
    for r in inv.get("roles", []):
        if not ROLE_RE.match(r.get("name", "")):
            raise Refused("manifest_role_name_invalid")
    names = [r["name"] for r in inv.get("roles", [])]
    have = json.loads(runner.sql("postgres", "SELECT coalesce(jsonb_agg(jsonb_build_object('name', rolname, 'superuser', rolsuper, "
                                 "'createdb', rolcreatedb, 'createrole', rolcreaterole, 'replication', rolreplication, "
                                 "'bypassrls', rolbypassrls, 'conn_limit', rolconnlimit, 'can_login', rolcanlogin)), '[]')::text "
                                 "FROM pg_roles").strip())
    by_name = {r["name"]: r for r in have}
    if [n for n in names if n not in by_name]:
        raise Refused("required_roles_missing")
    if any(by_name[r["name"]] != r for r in inv["roles"]):
        raise Refused("role_attributes_mismatch")
    owner = inv.get("database_owner")
    if owner not in by_name:
        raise Refused("required_roles_missing")
    if int(runner.sql("postgres", f"SELECT count(*) FROM pg_database WHERE datname = '{target_db}'").strip()) != 0:
        raise Refused("target_database_exists")                                                 # nothing was changed
    dbs_before = json.loads(runner.sql("postgres", inventory.DATABASES_SQL).strip())
    stmts = acl_statements(target_db, inv)                                                      # validated BEFORE creating anything

    runner.sql("postgres", f"CREATE DATABASE {_q(target_db)} OWNER {_q(owner)} TEMPLATE template0 ENCODING 'UTF8'")
    checks: dict[str, bool] = {}
    try:
        for s in stmts:
            runner.sql("postgres", s)
        rc, err_lines = runner.restore_from(target_db, backup)
        checks["pg_restore_reported_no_errors"] = rc == 0 and err_lines == 0
        if not checks["pg_restore_reported_no_errors"]:
            raise RestoreFailed("pg_restore_failed", checks)
        checks["connection_ok"] = runner.sql(target_db, "SELECT 1").strip() == "1"
        actual = inventory.capture(runner, target_db)
        failed = inventory.compare(inv, actual)
        for name in ("schemas", "migration_ledger", "table_row_counts", "table_structure", "constraints", "sequence_state",
                     "table_ownership", "schema_ownership", "roles", "schema_privileges", "table_privileges",
                     "database_privileges", "public_database_privileges", "database_owner"):
            checks[name] = name not in failed
        checks["expected_schemas_present"] = all(s in actual["schemas"] for s in inventory.EXPECTED_SCHEMAS)
        checks["no_unexpected_schemas"] = not inventory.unexpected_schemas(actual)
        dbs_after = json.loads(runner.sql("postgres", inventory.DATABASES_SQL).strip())
        checks["no_unexpected_databases"] = sorted(dbs_after) == sorted(dbs_before + [target_db])
        if not all(checks.values()):
            raise RestoreFailed("post_restore_verification_failed", checks)
    except RestoreFailed:
        _drop_own(runner, target_db)
        raise
    except Exception as exc:  # noqa: BLE001
        _drop_own(runner, target_db)
        raise RestoreFailed(getattr(exc, "code", "restore_error"), checks) from None
    log.info("restore complete checks=%d", len(checks))
    return {"status": "SUCCESS", "target_database": target_db, "checks": checks}
