"""Static guard for anything that will be sent to the HCM source database, plus the read-only session settings.

This module proves properties of the SQL TEXT. It does not and cannot prove database permissions (the source account's
read-only status was verified separately against the real server). There is no connection code in this package.
"""
from __future__ import annotations

import re

from .allowlist import SOURCE_SCHEMA, Allowlist

# Applied to every source session via libpq environment (no secrets here; host/user/password come from the caller's env).
READ_ONLY_PGOPTIONS = "-c default_transaction_read_only=on -c statement_timeout=120000 -c idle_in_transaction_session_timeout=60000 -c lock_timeout=5000"


def session_env() -> dict[str, str]:
    return {
        "PGSSLMODE": "require",
        "PGCONNECT_TIMEOUT": "10",
        "PGAPPNAME": "niramaya-snapshot-extract",
        "PGOPTIONS": READ_ONLY_PGOPTIONS,
    }


class GuardError(ValueError):
    pass


_FORBIDDEN_WORDS = re.compile(
    r"\b(insert|update|delete|truncate|drop|alter|create|grant|revoke|copy|call|do|execute|merge|vacuum|analyze|"
    r"reindex|cluster|lock|listen|notify|set|reset|begin|commit|rollback|savepoint|prepare|deallocate|refresh|comment|"
    r"import|security|into|pg_read_file|pg_ls_dir|lo_import|lo_export|dblink|pg_sleep|nextval|setval)\b",
    re.I,
)
_TABLE_REF = re.compile(r"\b(?:from|join)\s+([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)", re.I)
_ANY_FROM_JOIN = re.compile(r"\b(from|join)\s+", re.I)
_COMMA_JOIN = re.compile(r"\bfrom\s+[A-Za-z_][\w.]*(\s+(as\s+)?[A-Za-z_]\w*)?\s*,", re.I)


def _strip_literals(sql: str) -> str:
    return re.sub(r"'(?:[^']|'')*'", "''", sql)


def validate_statement(sql: str, allow: Allowlist) -> None:
    """Raise GuardError unless `sql` is one bounded, read-only SELECT over allow-listed kb tables."""
    body = _strip_literals(sql)
    # psql variable references like :'project_ids' were reduced to '' above; any other ':' usage is rejected below.
    if ";" in body.rstrip().rstrip(";") or "--" in body or "/*" in body:
        raise GuardError("multiple statements or comments are not allowed")
    if not re.match(r"^\s*select\b", body, re.I):
        raise GuardError("only SELECT statements are allowed")
    if "*" in body:
        raise GuardError("'*' is not allowed (neither SELECT * nor wildcards)")
    m = _FORBIDDEN_WORDS.search(body)
    if m:
        raise GuardError(f"forbidden keyword: {m.group(1).lower()}")
    if _COMMA_JOIN.search(body):
        raise GuardError("comma joins are not allowed; every table must be explicit")
    refs = _TABLE_REF.findall(body)
    n_from = len(_ANY_FROM_JOIN.findall(body))
    if n_from != len(refs) or not refs:
        raise GuardError("every FROM/JOIN must reference <schema>.<table> explicitly")
    for schema, table in refs:
        if schema != SOURCE_SCHEMA:
            raise GuardError(f"schema {schema!r} is not allowed; only {SOURCE_SCHEMA!r}")
        if table not in allow.tables:
            raise GuardError(f"table {table!r} is not in the allow-list")
    if not re.search(r"\blimit\b", body, re.I):
        raise GuardError("query must be bounded with LIMIT")
    if not re.search(r"\bwhere\b", body, re.I):
        raise GuardError("query must have a WHERE (scope) clause")
