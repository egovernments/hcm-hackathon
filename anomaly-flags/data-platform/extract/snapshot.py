"""Snapshot and re-extraction semantics, for everything that READS `src` (the future source-to-engine adapter, reports).

The rules are deliberately simple, and the loader already enforces its half of them:

* Every extraction gets a unique batch id and writes it into `_batch_id` of every row it upserts.
* A batch is ACTIVE only if its `src.import_batch.status` is 'COMPLETE'. A failed or interrupted extraction rolls back as a whole
  (nothing it loaded survives) and leaves, at most, a 'FAILED' audit row that is never selected here.
* Loading is additive. A later extraction NEVER deletes or soft-deletes a record because it is absent: `isdeleted` is only ever the
  source's own flag. A record that was not re-extracted simply keeps its OLD batch id.
* Therefore "current" is defined by the batch id and nothing else: a row is current only if `_batch_id` equals the batch the reader
  chose. A record absent from the newest extraction (deleted at the source, moved out of scope, or hidden by a smaller cap) is still
  stored, for provenance, but is STALE and invisible to any reader that follows this rule. It cannot "look current".
* Readers name the batch explicitly (from a manifest, or via `active_batch_sql` for one exact scope). Never "the latest batch of
  anything": a later batch with a different scope must not demote the rows of an earlier, different scope.
* Removing stale rows would be a reconciliation policy (verified, explicit, audited). None exists yet, so nothing is removed.

SUPPORTED USE: ONE ACTIVE SNAPSHOT SCOPE. `_batch_id` records the LAST batch that touched a row, not batch membership, so two COMPLETE
batches with overlapping but different scopes could not both be read back correctly (the later one re-stamps the shared rows). The
loader therefore REFUSES a new batch while a COMPLETE batch with a different scope exists (`ScopeConflict`, code
`snapshot_scope_conflict`, checked before the source is contacted and again inside the load transaction). Re-running the identical
scope is allowed. Failed or still-running batches never count. Nothing is deleted or replaced automatically; supporting several scopes
needs a proper batch-membership table first.

These helpers only build SQL TEXT from validated inputs; they never run it.
"""
from __future__ import annotations

import re
import uuid

from .allowlist import Allowlist
from .allowlist import load as load_allowlist
from .build_queries import PROJECT_ID_RE, Scope

SEMANTICS = {
    "batch_identity": "unique uuid per extraction, stored in src.import_batch and in _batch_id of every upserted row",
    "active": "status = 'COMPLETE' and the exact scope; failed batches roll back and are never active",
    "absent_records": "kept, never deleted or soft-deleted; stale because their _batch_id is not the active batch",
    "supported_scopes": "ONE active scope; a different scope is refused by the loader until batch membership is tracked",
    "readers": "select rows WHERE _batch_id = <explicit active batch id>; never infer currency from row existence",
    "reconciliation": "none implemented; would need an explicit, verified, audited policy",
}


def batch_uuid(value) -> str:
    """Canonical lower-case uuid text, or ValueError. The only form that is ever put into SQL."""
    return str(uuid.UUID(str(value)))


def _array(ids) -> str:
    ids = sorted(ids)
    if not ids or any(not PROJECT_ID_RE.match(i) for i in ids):
        raise ValueError("invalid project ids")
    return "ARRAY[" + ", ".join("'" + i + "'" for i in ids) + "]::text[]"


def active_batch_sql(scope: Scope) -> str:
    """The newest COMPLETE batch whose scope equals `scope` exactly (same projects, same window)."""
    scope.validate()
    return ("SELECT batch_id FROM src.import_batch\n"
            "WHERE status = 'COMPLETE'\n"
            f"  AND (SELECT array_agg(p ORDER BY p) FROM unnest(scope_project_ids) AS p) = {_array(scope.project_ids)}\n"
            f"  AND from_ms = {int(scope.from_ms)} AND to_ms = {int(scope.to_ms)}\n"
            "ORDER BY finished_at DESC, started_at DESC\nLIMIT 1")


def current_rows_sql(table: str, batch_id, allow: Allowlist | None = None) -> str:
    """Rows of `table` that belong to ONE named batch: explicit columns from the allow-list (no `*`), explicit batch."""
    allow = allow or load_allowlist()
    if table not in allow.tables:
        raise ValueError("table is not in the allow-list")
    cols = ", ".join(f"t.{c}" for c in allow.tables[table].target_columns())
    return f"SELECT {cols}\nFROM src.{table} AS t\nWHERE t._batch_id = '{batch_uuid(batch_id)}'::uuid"
