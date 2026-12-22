"""Layer 1 nodes: receive -> read_files -> map_columns -> [confirm_mapping] -> extract_records."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from langgraph.types import interrupt

from microplanner.domain.models import Event, Issue, Severity, new_id, sha256_bytes
from microplanner.graph.deps import Deps
from microplanner.graph.nodes._base import node
from microplanner.graph.state import PlanState
from microplanner.ingest.extract import extract_records
from microplanner.ingest.mapping import SheetMapping, best_mapping
from microplanner.ingest.reader import RawSheet, read_file


@node("receive")
def receive(state: PlanState, *, deps: Deps) -> dict[str, Any]:
    files = []
    for f in state["files"]:
        data = Path(f["path"]).read_bytes()
        files.append({**f, "sha256": f.get("sha256") or sha256_bytes(data)})
    # TODO(ingest owner): same sha256 already ingested -> reuse the earlier result
    return {
        "files": files,
        "events": [
            Event(command="receive_files", payload={"files": [f["filename"] for f in files]}).model_dump(
                mode="json"
            )
        ],
    }


@node("read_files")
def read_files(state: PlanState, *, deps: Deps) -> dict[str, Any]:
    sheets = [
        s.model_dump(mode="json") for f in state["files"] for s in read_file(f["file_id"], Path(f["path"]))
    ]
    return {"sheets": sheets}


@node("map_columns")
def map_columns(state: PlanState, *, deps: Deps) -> dict[str, Any]:
    profile = deps.profile(state["campaign_type"])
    sheets = [RawSheet.model_validate(s) for s in state["sheets"]]
    mappings: list[dict[str, Any]] = []
    issues: list[dict[str, Any]] = []
    for f in state["files"]:
        found = best_mapping(
            [s for s in sheets if s.file_id == f["file_id"]],
            profile,
            auto_accept=deps.settings.column_auto_accept,
            llm=deps.llm,
        )
        if found:
            mappings.append(found[0].model_dump(mode="json"))
        else:
            issues.append(
                Issue(
                    issue_id=new_id("I"),
                    layer=1,
                    rule="no_table_found",
                    severity=Severity.FATAL,
                    message=f"No village-level table recognised in {f['filename']}.",
                ).model_dump(mode="json")
            )
    return {"mappings": mappings, "issues": issues}


@node("confirm_mapping")
def confirm_mapping(state: PlanState, *, deps: Deps) -> dict[str, Any]:
    """HUMAN checkpoint. Resume value: {"mappings": [SheetMapping, ...]} (edited) or {"accept": true}."""
    mappings = [SheetMapping.model_validate(m) for m in state["mappings"]]
    if not any(m.needs_confirmation for m in mappings):
        return {}
    answer = interrupt({"type": "confirm_mapping", "mappings": [m.model_dump(mode="json") for m in mappings]})
    if answer.get("mappings"):
        mappings = [SheetMapping.model_validate(m) for m in answer["mappings"]]
    profile = deps.profile(state["campaign_type"])
    issues = []
    for m in mappings:
        for c in m.columns:
            if c.field != "unmapped":
                c.confirmed, c.method = True, c.method if c.method != "llm" else "llm+human"
        mapped = {c.field for c in m.columns}
        m.missing_required = [f for f in profile.required_columns if f not in mapped]
        if m.missing_required:
            issues.append(
                Issue(
                    issue_id=new_id("I"),
                    layer=1,
                    rule="missing_required_column",
                    severity=Severity.FATAL,
                    message=f"Missing columns: {m.missing_required}",
                    evidence={"sheet": m.sheet},
                ).model_dump(mode="json")
            )
    event = Event(command="confirm_mapping", actor_id="user", payload={"accepted": True})
    return {
        "mappings": [m.model_dump(mode="json") for m in mappings],
        "issues": issues,
        "events": [event.model_dump(mode="json")],
    }


@node("extract_records")
def extract(state: PlanState, *, deps: Deps) -> dict[str, Any]:
    profile = deps.profile(state["campaign_type"])
    sheets = {(s["file_id"], s["sheet"]): RawSheet.model_validate(s) for s in state["sheets"]}
    records: list[dict[str, Any]] = []
    excluded: list[dict[str, Any]] = []
    pii = 0
    for m in state["mappings"]:
        mapping = SheetMapping.model_validate(m)
        out = extract_records(sheets[(mapping.file_id, mapping.sheet)], mapping, profile)
        records += out["records"]
        excluded += out["excluded"]
        pii += out["dropped_pii_cells"]
    issues = []
    if pii:
        issues.append(
            Issue(
                issue_id=new_id("I"),
                layer=1,
                rule="pii_dropped",
                severity=Severity.INFO,
                message=f"{pii} cells with names/phone numbers were dropped (not stored).",
                dedupe_key="pii_dropped",
            ).model_dump(mode="json")
        )
    return {"records": records, "excluded_rows": excluded, "dropped_pii_cells": pii, "issues": issues}
