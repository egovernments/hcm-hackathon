"""Graph state: the contract between nodes. Change it only through a PR that updates ARCHITECTURE.md.

Rules:
* JSON-serialisable values only (dicts/lists/str/numbers), so the checkpointer can persist and resume.
* A node returns ONLY the keys it changes (a partial update), never the whole state.
* ``issues`` and ``events`` use reducers: return just your new items; they are merged in.
"""

from __future__ import annotations

import operator
from typing import Annotated, Any, TypedDict


def merge_issues(left: list[dict[str, Any]], right: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Upsert by ``issue_id``; drop a NEW issue whose ``dedupe_key`` already exists (no re-raising)."""
    merged = list(left or [])
    by_id = {i["issue_id"]: n for n, i in enumerate(merged)}
    keys = {i.get("dedupe_key") for i in merged if i.get("dedupe_key")}
    for issue in right or []:
        if issue["issue_id"] in by_id:
            merged[by_id[issue["issue_id"]]] = issue
        elif issue.get("dedupe_key") and issue["dedupe_key"] in keys:
            continue
        else:
            by_id[issue["issue_id"]] = len(merged)
            keys.add(issue.get("dedupe_key"))
            merged.append(issue)
    return merged


class PlanState(TypedDict, total=False):
    # --- setup (D13): given when the run starts
    plan_id: str
    plan_name: str
    tenant_id: str
    campaign_type: str  # profile id, e.g. "llin_mass_campaign"
    scope_boundary_code: str  # boundary picked by the user
    scope_name: str
    files: list[dict[str, Any]]  # UploadedFile

    # --- Layer 1: ingest
    sheets: list[dict[str, Any]]  # RawSheet
    mappings: list[dict[str, Any]]  # SheetMapping (one per file)
    records: list[dict[str, Any]]
    excluded_rows: list[dict[str, Any]]
    dropped_pii_cells: int
    boundary_matches: list[dict[str, Any]]  # BoundaryMatch

    # --- Layer 2: plan
    entities: list[dict[str, Any]]
    service_links: dict[str, str]  # settlement_id -> delivery_point_id
    field_values: dict[str, dict[str, dict[str, Any]]]
    lineage: dict[str, dict[str, Any]]
    assumptions: dict[str, dict[str, Any]]

    # --- Layer 3+ results
    gate: dict[str, Any]
    calc_errors: list[dict[str, Any]]
    needs_recalc: bool
    package: dict[str, Any]

    # --- reducers
    issues: Annotated[list[dict[str, Any]], merge_issues]
    events: Annotated[list[dict[str, Any]], operator.add]
