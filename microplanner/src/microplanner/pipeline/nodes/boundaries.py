"""Boundary nodes: match_boundaries -> [resolve_boundaries] (D11/D12)."""

from __future__ import annotations

from typing import Any

from langgraph.types import interrupt

from microplanner.domain.models import BoundaryMatch, Event, MatchStatus
from microplanner.pipeline.deps import Deps
from microplanner.pipeline.nodes._base import node
from microplanner.pipeline.state import PlanState
from microplanner.services.boundary_matching.matcher import match_records


@node("match_boundaries")
def match_boundaries(state: PlanState, *, deps: Deps) -> dict[str, Any]:
    nodes = deps.boundaries.descendants(state["scope_boundary_code"])
    scope = next((n for n in nodes if n.code == state["scope_boundary_code"]), None)
    matches = match_records(
        state["records"],
        nodes,
        auto=deps.settings.boundary_auto_match,
        suggest=deps.settings.boundary_suggest,
    )
    return {
        "boundary_matches": [m.model_dump(mode="json") for m in matches],
        "scope_name": state.get("scope_name") or (scope.name if scope else state["scope_boundary_code"]),
    }


@node("resolve_boundaries")
def resolve_boundaries(state: PlanState, *, deps: Deps) -> dict[str, Any]:
    """HUMAN checkpoint. Resume value:
    {"resolutions": [{"record_key": ..., "status": "matched"|"new_settlement"|"unmatched",
                      "boundary_code": ... (when matched), "lat": ..., "lon": ... (optional)}]}
    Unresolved items stay unmatched; they never block the plan.
    """
    pending = [
        m
        for m in state["boundary_matches"]
        if m["status"] in {MatchStatus.SUGGESTED.value, MatchStatus.UNMATCHED.value}
    ]
    if not pending:
        return {}
    answer = interrupt({"type": "resolve_boundaries", "items": pending})
    by_key = {r["record_key"]: r for r in answer.get("resolutions", [])}
    updated, events = [], []
    for raw in state["boundary_matches"]:
        m = BoundaryMatch.model_validate(raw)
        r = by_key.get(m.record_key)
        if r:
            before = m.status.value
            m.status = MatchStatus(r["status"])
            m.boundary_code = r.get("boundary_code") if m.status is MatchStatus.MATCHED else None
            m.boundary_name = next((c["name"] for c in m.candidates if c["code"] == m.boundary_code), None)
            events.append(
                Event(
                    command="resolve_boundary",
                    actor_id="user",
                    payload=r,
                    before=before,
                    after=m.status.value,
                ).model_dump(mode="json")
            )
        updated.append(m.model_dump(mode="json"))
    # TODO(matching owner): save each resolution as an alias (loop L2)
    return {"boundary_matches": updated, "events": events}
