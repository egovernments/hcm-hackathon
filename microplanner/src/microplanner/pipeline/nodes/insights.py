"""Insight nodes: compare_sources (Layer 6) -> suggest (Layer 5) -> [review] -> export_package."""

from __future__ import annotations

from typing import Any

from langgraph.types import interrupt

from microplanner.domain import commands
from microplanner.domain.models import IssueStatus
from microplanner.pipeline.deps import Deps
from microplanner.pipeline.nodes._base import node
from microplanner.pipeline.state import PlanState
from microplanner.services.export.package_builder import build_package
from microplanner.services.suggestions.transport import transport_suggestions


@node("compare_sources")
def compare_sources(state: PlanState, *, deps: Deps) -> dict[str, Any]:
    """TODO(comparison owner, Layer 6): golden set (HCM past campaign), WorldPop, building counts ->
    observations -> gap % per settlement -> issues with evidence + suggested fix. See LAYER_DESIGN 6.0."""
    return {}


@node("suggest")
def suggest(state: PlanState, *, deps: Deps) -> dict[str, Any]:
    profile = deps.profile(state["campaign_type"])
    found = transport_suggestions(state["entities"], state["field_values"], profile)
    return {"issues": [i.model_dump(mode="json") for i in found]}


@node("review")
def review(state: PlanState, *, deps: Deps) -> dict[str, Any]:
    """HUMAN checkpoint. Resume value:
    {"decisions": [{"issue_id": ..., "decision": "accepted"|"rejected"|"edited",
                    "value": <for edited>, "note": ...}]}
    Accepting runs the issue's suggested_fix through domain.commands (same path as the UI/copilot).
    """
    pending = [
        i for i in state.get("issues", []) if i["status"] == IssueStatus.OPEN.value and i.get("suggested_fix")
    ]
    if not pending:
        return {}
    answer = interrupt({"type": "review_suggestions", "issues": pending})
    by_id = {i["issue_id"]: i for i in pending}
    fvs = state["field_values"]
    issues, events, changed = [], [], False
    for d in answer.get("decisions", []):
        issue = by_id.get(d["issue_id"])
        if issue is None:
            continue
        decision = IssueStatus(d["decision"])
        updated, ev = commands.decide_issue(issue, decision, note=d.get("note"))
        issues.append(updated)
        events.append(ev.model_dump(mode="json"))
        if decision in {IssueStatus.ACCEPTED, IssueStatus.EDITED}:
            fix = issue["suggested_fix"]
            value = d.get("value", fix["value"]) if decision is IssueStatus.EDITED else fix["value"]
            fvs, ev2 = commands.set_override(
                fvs,
                fix["entity_id"],
                fix["field"],
                value,
                reason=f"{decision.value} suggestion {issue['issue_id']}",
            )
            events.append(ev2.model_dump(mode="json"))
            changed = True
    return {"issues": issues, "events": events, "field_values": fvs, "needs_recalc": changed}


@node("export_package")
def export_package(state: PlanState, *, deps: Deps) -> dict[str, Any]:
    package = build_package(dict(state), deps.profile(state["campaign_type"]))
    return {"package": package.model_dump(mode="json")}
