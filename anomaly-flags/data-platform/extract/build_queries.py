"""Build the read-only source SELECTs from the allow-list. Nothing here connects to a database.

Safety properties (each is unit-tested):
* every table is read as kb.<table> with kb a module constant; there is no schema parameter anywhere
* only allow-listed columns are selected; JSONB only through the typed key filter; never `*`
* scope values are NEVER spliced into SQL: queries reference psql variables (:'project_ids' etc.), and the variables are
  validated here and handed to psql with -v, which quotes them safely
* every query is bounded: explicit project scope, explicit time window where the table has one, and a row cap
"""
from __future__ import annotations

import re
from dataclasses import dataclass

from .allowlist import SOURCE_SCHEMA, Allowlist, Table
from .jsonfilter import sql_expression

PROJECT_ID_RE = re.compile(r"^[A-Za-z0-9_\-]{1,64}$")
MAX_PROJECTS = 50
MAX_WINDOW_DAYS = 366
DEFAULT_MAX_ROWS = 200_000
HARD_MAX_ROWS = 2_000_000
MS_PER_DAY = 86_400_000


class ScopeError(ValueError):
    pass


@dataclass(frozen=True)
class Scope:
    project_ids: tuple[str, ...]
    from_ms: int   # inclusive, epoch milliseconds (matches source createdtime)
    to_ms: int     # exclusive
    max_rows: int = DEFAULT_MAX_ROWS

    def validate(self) -> "Scope":
        if not self.project_ids or len(self.project_ids) > MAX_PROJECTS:
            raise ScopeError(f"project_ids must contain 1..{MAX_PROJECTS} ids (an explicit project scope is required)")
        if len(set(self.project_ids)) != len(self.project_ids):
            raise ScopeError("duplicate project id")
        for p in self.project_ids:
            if not isinstance(p, str) or not PROJECT_ID_RE.match(p):
                raise ScopeError("invalid project id format")
        for n, v in (("from_ms", self.from_ms), ("to_ms", self.to_ms), ("max_rows", self.max_rows)):
            if not isinstance(v, int) or isinstance(v, bool):
                raise ScopeError(f"{n} must be an integer")
        if not (0 < self.from_ms < self.to_ms):
            raise ScopeError("time window must satisfy 0 < from_ms < to_ms")
        if self.to_ms - self.from_ms > MAX_WINDOW_DAYS * MS_PER_DAY:
            raise ScopeError(f"time window may not exceed {MAX_WINDOW_DAYS} days")
        if not (1 <= self.max_rows <= HARD_MAX_ROWS):
            raise ScopeError(f"max_rows must be 1..{HARD_MAX_ROWS}")
        return self

    def psql_variables(self) -> dict[str, str]:
        """Values for `psql -v name=value`; psql quotes them via :'name', so they are never SQL text."""
        self.validate()
        return {
            "project_ids": ",".join(self.project_ids),
            "from_ms": str(self.from_ms),
            "to_ms": str(self.to_ms),
            "max_rows": str(self.max_rows),
        }


_PIDS = "string_to_array(:'project_ids', ',')"
_WINDOW = "{a}.createdtime >= (:'from_ms')::bigint AND {a}.createdtime < (:'to_ms')::bigint"
_CAP = "LIMIT (:'max_rows')::bigint + 1"   # +1 lets the loader detect truncation instead of silently losing rows


def _task_scope(a: str) -> str:
    return f"{a}.projectid = ANY ({_PIDS}) AND " + _WINDOW.format(a=a)


def _select_list(table: Table, alias: str) -> str:
    cols = [f"{alias}.{c.name}" for c in table.columns]
    # Transformed (worker id) columns leave the source RAW under their source name; the loader pseudonymises them in memory.
    # type_column values (e.g. sendertype) are already allow-listed plain columns.
    cols += [sql_expression(alias, j) for j in table.json]
    return ", ".join(cols)


def build_query(allow: Allowlist, table_name: str) -> str:
    t = allow.tables[table_name]
    a = "x"
    sel = _select_list(t, a)
    base = f"SELECT {sel}\nFROM {SOURCE_SCHEMA}.{t.name} AS {a}\n"
    if t.scope == "project_time":
        where = _task_scope(a)
    elif t.scope == "via_task":
        where = f"{a}.taskid IN (SELECT s.id FROM {SOURCE_SCHEMA}.project_task AS s WHERE {_task_scope('s')})"
    elif t.scope == "address_via_task":
        where = f"{a}.id IN (SELECT s.addressid FROM {SOURCE_SCHEMA}.project_task AS s WHERE {_task_scope('s')})"
    elif t.scope == "project_ids":
        where = f"{a}.id = ANY ({_PIDS})"
    elif t.scope == "by_project":
        where = f"{a}.projectid = ANY ({_PIDS})"
    elif t.scope == "stock_project_ref":
        where = f"{a}.referenceidtype = 'PROJECT' AND {a}.referenceid = ANY ({_PIDS}) AND " + _WINDOW.format(a=a)
    else:  # unreachable: allowlist.parse rejects unknown scopes
        raise AssertionError(t.scope)
    return f"{base}WHERE {where}\nORDER BY {a}.{t.pk}\n{_CAP}"


def build_all(allow: Allowlist) -> dict[str, str]:
    return {name: build_query(allow, name) for name in allow.tables}
