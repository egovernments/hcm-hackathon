"""Fixed-snapshot import: HCM source (read-only) -> local `src` schema, in ONE all-or-nothing batch.

    python -m extract.run_snapshot --project-id <id> [--project-id <id> ...] --from-date 2025-01-01 --to-date 2025-01-08
        DRY RUN (the default): validates the scope and prints the plan. Reads no environment, opens no connection.
    python -m extract.run_snapshot ... --execute
        Runs it. Needs, in the environment (never on the command line):
          SRC_PGHOST SRC_PGPORT(opt) SRC_PGDATABASE SRC_PGUSER SRC_PGPASSWORD
          [SRC_PGSSLMODE]    require (default, as documented by the organisers: encrypted, server NOT authenticated) or verify-full
          [SRC_PGSSLROOTCERT] absolute path to the trusted CA certificate (PEM); required for, and only used by, verify-full
          Plaintext and every other mode are refused.
          PSEUDONYM_KEY or PSEUDONYM_KEY_FILE     (hex, >= 32 bytes; never generated here, must stay the same across imports)
          DEST_PGURL  postgresql://anomaly_loader@host:port/anomaly   (no password in the URL; PGPASSWORD for the destination)

Stock is OFF. `--include-stock` is refused unless `--stock-scope-verified` is also given, and that flag is only legitimate after
every item of `extract.source.STOCK_VERIFICATION_REQUIRED` has been checked by a person.
ONE active snapshot scope: a run is refused (`snapshot_scope_conflict`) if a COMPLETE batch with a different scope already exists;
re-running the identical scope is allowed. Nothing is deleted or replaced automatically.
Exit codes: 0 done, 2 refused (configuration, scope, guard), 3 failed (the batch was rolled back). Output: codes and counts only.
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from typing import Callable, Mapping

from . import allowlist as al
from .build_queries import DEFAULT_MAX_ROWS, Scope, ScopeError
from .loader import LoaderError
from .pipeline import PipelineError, build_loader, build_session, run_snapshot
from .source import STOCK_VERIFICATION_REQUIRED, SourceError, explain
from .source_guard import STATEMENT_TIMEOUT_S


LOADER_MESSAGES = {
    "snapshot_scope_conflict": "a COMPLETE snapshot with a different scope already exists; this version supports ONE active snapshot "
                               "scope (same projects and same dates may be re-run). Nothing was changed.",
}


def _ms(day: str) -> int:
    return int(datetime.strptime(day, "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp() * 1000)


def _summary(m: dict) -> dict:
    return {"status": "COMPLETE", "batch_id": m["batch_id"], "scope": m["scope"], "max_rows": m["max_rows"],
            "pseudonym_key_fingerprint": m["pseudonym_key_fingerprint"], "extraction": m.get("extraction", {}),
            "tables": {t: {k: d[k] for k in ("received", "accepted_rows", "distinct_ids", "quarantined_rows", "excluded_rows")}
                       for t, d in m["tables"].items() if d["received"] or d["quarantined_rows"]}}


def main(argv: list[str] | None = None, env: Mapping[str, str] | None = None,
         session_factory: Callable | None = None, loader_factory: Callable | None = None) -> int:
    ap = argparse.ArgumentParser(prog="run_snapshot", description="Fixed-snapshot HCM -> local src import (dry run by default).")
    ap.add_argument("--project-id", action="append", required=True, dest="project_ids")
    ap.add_argument("--from-date", required=True, help="inclusive, YYYY-MM-DD (UTC)")
    ap.add_argument("--to-date", required=True, help="exclusive, YYYY-MM-DD (UTC)")
    ap.add_argument("--max-rows", type=int, default=DEFAULT_MAX_ROWS)
    ap.add_argument("--execute", action="store_true", help="actually connect and import (default: dry run)")
    ap.add_argument("--include-stock", action="store_true")
    ap.add_argument("--stock-scope-verified", action="store_true")
    ap.add_argument("--note", default=None)
    a = ap.parse_args(argv)
    try:
        scope = Scope(tuple(a.project_ids), _ms(a.from_date), _ms(a.to_date), a.max_rows).validate()
        if a.include_stock and not a.stock_scope_verified:
            raise SourceError("stock_extraction_disabled")
        allow = al.load()
        tables = [t for t in allow.tables if t != "stock" or a.include_stock]
        if not a.execute:
            print(json.dumps({"mode": "DRY_RUN", "connects": False, "tables": tables, "scope": scope.psql_variables(),
                              "isolation": "REPEATABLE READ READ ONLY", "statement_timeout_s": STATEMENT_TIMEOUT_S,
                              "stock": "enabled_verified" if a.include_stock else "disabled",
                              "stock_must_be_verified_first": list(STOCK_VERIFICATION_REQUIRED) if not a.include_stock else []}))
            return 0
        loader = (loader_factory or build_loader)(env)                       # key first: nothing is opened without it
        session = (session_factory or build_session)(scope, env, include_stock=a.include_stock,
                                                     stock_scope_verified=a.stock_scope_verified)
        print(json.dumps(_summary(run_snapshot(scope, loader, session, note=a.note))))
        return 0
    except (ScopeError, ValueError):
        print(json.dumps({"status": "REFUSED", "code": "scope_invalid"}), file=sys.stderr)
        return 2
    except (SourceError, PipelineError, LoaderError) as e:
        refused = e.code in ("stock_extraction_disabled", "pseudonym_key_invalid", "destination_not_configured",
                             "source_config_invalid", "scope_invalid", "scope_required",
                             "source_tls_required", "snapshot_scope_conflict", "key_fingerprint_mismatch", "source_tls_ca_certificate_missing",
                             "source_tls_ca_certificate_unreadable", "source_tls_ca_certificate_invalid")
        out = {"status": "REFUSED" if refused else "FAILED", "code": e.code}
        if explain(e.code) or e.code in LOADER_MESSAGES:
            out["message"] = explain(e.code) or LOADER_MESSAGES[e.code]
        print(json.dumps(out), file=sys.stderr)
        return 2 if refused else 3
    except Exception:  # noqa: BLE001 - never print a traceback (it could carry argument or row values)
        print(json.dumps({"status": "FAILED", "code": "unexpected_error"}), file=sys.stderr)
        return 3


if __name__ == "__main__":
    raise SystemExit(main())
