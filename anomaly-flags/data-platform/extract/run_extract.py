"""DRY-RUN ONLY (Stage 1 steps 1-4). Prints the exact read-only SQL that a later, separately approved stage would send to
the HCM source. It opens NO connection and reads NO environment secrets. There is deliberately no --schema option and no
execute mode.

    python -m extract.run_extract --project-id <id> [--project-id <id> ...] --from-date 2025-01-01 --to-date 2025-01-08
"""
from __future__ import annotations

import argparse
import sys
from datetime import datetime, timezone

from . import allowlist as al
from .build_queries import DEFAULT_MAX_ROWS, Scope, ScopeError, build_all
from .source_guard import GuardError, session_env, validate_statement


def _ms(day: str) -> int:
    return int(datetime.strptime(day, "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp() * 1000)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="run_extract", description="Dry-run: print guarded read-only extraction SQL.")
    ap.add_argument("--project-id", action="append", required=True, dest="project_ids")
    ap.add_argument("--from-date", required=True, help="inclusive, YYYY-MM-DD (UTC)")
    ap.add_argument("--to-date", required=True, help="exclusive, YYYY-MM-DD (UTC)")
    ap.add_argument("--max-rows", type=int, default=DEFAULT_MAX_ROWS)
    args = ap.parse_args(argv)
    try:
        scope = Scope(tuple(args.project_ids), _ms(args.from_date), _ms(args.to_date), args.max_rows).validate()
        allow = al.load()
        queries = build_all(allow)
        for q in queries.values():
            validate_statement(q, allow)
    except (ScopeError, GuardError, al.AllowlistError, ValueError) as exc:
        print(f"refused: {exc}", file=sys.stderr)
        return 2
    print(f"-- DRY RUN. No connection is opened. Source schema is fixed: {al.SOURCE_SCHEMA}")
    print("-- Session settings (libpq env, no secrets):")
    for k, v in session_env().items():
        print(f"--   {k}={v}")
    print("-- psql variables (passed with -v, quoted by psql as :'name'):")
    for k, v in scope.psql_variables().items():
        print(f"--   {k}={v}")
    for name, sql in queries.items():
        print(f"\n-- table: {name}\n{sql};")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
