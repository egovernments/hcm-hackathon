"""End-to-end: messy CSV -> human checkpoints -> microplan package. Keep this test green on every PR."""

from __future__ import annotations

from typing import Any

from langgraph.types import Command

from microplanner.domain.models import FieldValue
from microplanner.domain.package import MicroplanPackage


def _pending(graph: Any, cfg: dict[str, Any]) -> dict[str, Any] | None:
    snapshot = graph.get_state(cfg)
    return snapshot.interrupts[0].value if snapshot.interrupts else None


def _eff(state: dict[str, Any], entity_suffix: str, field: str) -> Any:
    eid = next(e for e in state["field_values"] if e.endswith(entity_suffix))
    return FieldValue.model_validate(state["field_values"][eid][field]).effective


def test_full_run_with_human_checkpoints(graph: Any, initial_state: dict[str, Any]) -> None:
    cfg = {"configurable": {"thread_id": "e2e"}}
    graph.invoke(initial_state, cfg)

    # 1) boundary checkpoint: "Nouveau Quartier" is not in the tenant boundaries
    pending = _pending(graph, cfg)
    assert pending and pending["type"] == "resolve_boundaries"
    names = {i["name_in_file"] for i in pending["items"]}
    assert "Nouveau Quartier" in names
    resolutions = []
    for item in pending["items"]:
        top = item["candidates"][0] if item["candidates"] else None
        if top and top["score"] >= 80:
            resolutions.append(
                {"record_key": item["record_key"], "status": "matched", "boundary_code": top["code"]}
            )
        else:
            resolutions.append({"record_key": item["record_key"], "status": "new_settlement"})
    graph.invoke(Command(resume={"resolutions": resolutions}), cfg)

    # 2) review checkpoint: transport suggestions for both sites
    pending = _pending(graph, cfg)
    assert pending and pending["type"] == "review_suggestions"
    by_site = {i["entity_id"].rsplit("/", 1)[-1]: i for i in pending["issues"]}
    assert set(by_site) == {"site-alpha-1", "site-beta-1"}
    decisions = [
        {"issue_id": by_site["site-alpha-1"]["issue_id"], "decision": "accepted"},
        {"issue_id": by_site["site-beta-1"]["issue_id"], "decision": "rejected", "note": "road too bad"},
    ]
    graph.invoke(Command(resume={"decisions": decisions}), cfg)

    # 3) finished
    assert _pending(graph, cfg) is None
    state = graph.get_state(cfg).values
    assert state["gate"]["passed"]
    assert state["dropped_pii_cells"] == 1
    assert {r["reason"] for r in state["excluded_rows"]} >= {"subtotal"}

    # facts from the file, strategy from the profile (5 people/household, 2 per net, 50 per bale)
    assert _eff(state, "site-alpha-1", "households") == 180 + 166 + 120
    assert _eff(state, "site-alpha-1", "bales") == 24
    assert _eff(state, "site-alpha-1", "transport_mode") == "tricycle"  # accepted suggestion
    assert _eff(state, "site-alpha-1", "trips") == 2  # recalculated after accept
    assert _eff(state, "site-beta-1", "transport_mode") == "motorbike"  # rejected suggestion

    package = MicroplanPackage.model_validate(state["package"])
    assert package.results.commodities and package.results.workforce
    assert package.quality.gate["passed"]
    commands = [e["command"] for e in state["events"]]
    assert "create_plan_from_ingest" in commands and "set_override" in commands
