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


# ================================================================================================ extraction session script
# The extractor talks to the HCM source with a FIXED vocabulary of statements. Nothing here accepts SQL, table names or column
# names from a caller: the only queries are the ones build_queries derives from the reviewed allow-list, wrapped in a fixed COPY
# template, and every statement is re-validated against this closed list immediately before it is sent.
from . import build_queries as _bq

STATEMENT_TIMEOUT_S = 120
_TOKEN_RE = re.compile(r"^[0-9a-f]{32}$")

BEGIN_SQL = "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;"
TIMEOUT_SQL = f"SET LOCAL statement_timeout = '{STATEMENT_TIMEOUT_S}s';"
ENCODING_SQL = "SET LOCAL client_encoding = 'UTF8';"
# Server-side proof that the session really is what we asked for: aborts the script (ON_ERROR_STOP) before any extraction query.
DO_GUARD_SQL = ("DO $$ BEGIN IF current_setting('transaction_read_only') <> 'on' "
                "OR current_setting('transaction_isolation') <> 'repeatable read' "
                "THEN RAISE EXCEPTION 'unsafe session' USING ERRCODE = 'NK002'; END IF; END $$;")
FIXED_STATEMENTS = ("\\set ON_ERROR_STOP on", "\\set VERBOSITY sqlstate", BEGIN_SQL, TIMEOUT_SQL, ENCODING_SQL, DO_GUARD_SQL,
                    "ROLLBACK;", "\\q")


def check_token(token: str) -> str:
    if not isinstance(token, str) or not _TOKEN_RE.match(token):
        raise GuardError("invalid stream token")
    return token


def state_select(token: str) -> str:
    """One line describing the session, echoed back so the client can verify it before reading any data."""
    check_token(token)
    return (f"SELECT 'NMT-{token} STATE ro=' || current_setting('transaction_read_only') || ' iso=' || "
            f"replace(current_setting('transaction_isolation'), ' ', '_') || ' timeout=' || current_setting('statement_timeout') || ' ssl=' || "
            f"coalesce((SELECT ssl::text FROM pg_stat_ssl WHERE pid = pg_backend_pid()), 'unknown') || ' ver=' || "
            f"replace(current_setting('server_version'), ' ', '_');")


def echo(token: str, what: str) -> str:
    return f"\\echo NMT-{check_token(token)} {what}"


def copy_statement(select_sql: str) -> str:
    return f"COPY (\n{select_sql}\n) TO STDOUT WITH (FORMAT text);"


def preamble(token: str) -> list[str]:
    return [FIXED_STATEMENTS[0], FIXED_STATEMENTS[1], BEGIN_SQL, TIMEOUT_SQL, ENCODING_SQL, DO_GUARD_SQL, state_select(token),
            echo(token, "READY")]


def table_statements(allow: Allowlist, table: str, token: str) -> list[str]:
    if table not in allow.tables:
        raise GuardError("table is not in the allow-list")
    return [echo(token, f"BEGIN {table}"), copy_statement(_bq.build_query(allow, table)), echo(token, f"END {table}")]


def closing() -> list[str]:
    return ["ROLLBACK;", "\\q"]


def validate_script_statement(stmt: str, allow: Allowlist, token: str) -> None:
    """Raise GuardError unless `stmt` is exactly one statement of the closed vocabulary above."""
    check_token(token)
    if stmt in FIXED_STATEMENTS or stmt == state_select(token) or stmt == echo(token, "READY"):
        return
    m = re.fullmatch(rf"\\echo NMT-{token} (BEGIN|END) ([a-z_]+)", stmt)
    if m and m.group(2) in allow.tables:
        return
    m = re.fullmatch(r"COPY \(\n(.*)\n\) TO STDOUT WITH \(FORMAT text\);", stmt, re.S)
    if m:
        inner = m.group(1)
        if inner in {_bq.build_query(allow, t) for t in allow.tables}:          # byte-identical to a reviewed allow-list query
            validate_statement(inner, allow)                                       # and still a bounded, read-only SELECT
            return
    raise GuardError("statement is not part of the extraction vocabulary")
