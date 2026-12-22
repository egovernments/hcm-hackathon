"""Plan nodes: build_plan -> run_checks -> gate -> recalculate."""

from __future__ import annotations

from typing import Any

from microplanner.domain.models import Event, Issue, Severity
from microplanner.pipeline.deps import Deps
from microplanner.pipeline.nodes._base import node
from microplanner.pipeline.state import PlanState
from microplanner.services.calculation.recalculate import recalculate as run_recalculate
from microplanner.services.planning.build_plan import build_plan as run_build
from microplanner.services.validation.gate import run_gate
from microplanner.services.validation.rules import run_checks
from microplanner.utils.ids import new_id


@node("build_plan")
def build_plan(state: PlanState, *, deps: Deps) -> dict[str, Any]:
    profile = deps.profile(state["campaign_type"])
    plan = run_build(
        state["records"],
        state["boundary_matches"],
        profile,
        state["scope_boundary_code"],
        state.get("scope_name", state["scope_boundary_code"]),
    )
    event = Event(
        command="create_plan_from_ingest",
        after={
            "entities": len(plan["entities"]),
            "values": sum(len(v) for v in plan["field_values"].values()),
        },
    )
    return {**plan, "events": [event.model_dump(mode="json")]}


@node("run_checks")
def checks(state: PlanState, *, deps: Deps) -> dict[str, Any]:
    plan = {k: state.get(k) for k in ("entities", "field_values", "boundary_matches")}
    return {"issues": [i.model_dump(mode="json") for i in run_checks(plan)]}


@node("gate")
def gate(state: PlanState, *, deps: Deps) -> dict[str, Any]:
    result = run_gate(state["records"], state["field_values"], state["lineage"])
    issues = []
    if not result["passed"]:
        issues.append(
            Issue(
                issue_id=new_id("I"),
                layer=1,
                rule="gate_failed",
                severity=Severity.FATAL,
                message="Reconciliation gate failed; see gate checks.",
                evidence=result,
            ).model_dump(mode="json")
        )
    return {"gate": result, "issues": issues}


@node("recalculate")
def recalculate(state: PlanState, *, deps: Deps) -> dict[str, Any]:
    profile = deps.profile(state["campaign_type"])
    fvs, errors = run_recalculate(
        state["entities"], state["service_links"], state["field_values"], state["assumptions"], profile
    )
    event = Event(command="recalculate", payload={"scenario": "base"}, after={"errors": len(errors)})
    return {
        "field_values": fvs,
        "calc_errors": errors,
        "needs_recalc": False,
        "events": [event.model_dump(mode="json")],
    }
