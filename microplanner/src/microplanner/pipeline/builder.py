r"""Wire the pipeline graph. This file is the single place where the flow is defined.

receive -> read_files -> map_columns -> confirm_mapping* -> extract_records -> match_boundaries
-> resolve_boundaries* -> build_plan -> run_checks -> gate --(fail)--> END
                                       \--(pass)--> recalculate -> compare_sources -> suggest
-> review* --(accepted fix)--> recalculate (loop)  /  --(nothing to change)--> export_package -> END
(* = human checkpoint via interrupt())
"""

from __future__ import annotations

from functools import partial
from typing import Any

from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import END, START, StateGraph

from microplanner.domain.models import Severity
from microplanner.pipeline.deps import Deps
from microplanner.pipeline.nodes import boundaries, ingest, insights, plan
from microplanner.pipeline.state import PlanState

NODES = [
    ingest.receive,
    ingest.read_files,
    ingest.map_columns,
    ingest.confirm_mapping,
    ingest.extract,
    boundaries.match_boundaries,
    boundaries.resolve_boundaries,
    plan.build_plan,
    plan.checks,
    plan.gate,
    plan.recalculate,
    insights.compare_sources,
    insights.suggest,
    insights.review,
    insights.export_package,
]


def _has_fatal(state: PlanState) -> bool:
    return any(
        i["severity"] == Severity.FATAL.value and i["status"] == "open" for i in state.get("issues", [])
    )


def after_mapping(state: PlanState) -> str:
    return END if _has_fatal(state) else "extract_records"


def after_gate(state: PlanState) -> str:
    return END if _has_fatal(state) else "recalculate"


def after_review(state: PlanState) -> str:
    return "recalculate" if state.get("needs_recalc") else "export_package"


def build_graph(deps: Deps, checkpointer: BaseCheckpointSaver[Any] | None = None) -> Any:
    g = StateGraph(PlanState)
    for fn in NODES:
        g.add_node(fn.node_name, partial(fn, deps=deps))  # type: ignore[attr-defined]

    g.add_edge(START, "receive")
    g.add_edge("receive", "read_files")
    g.add_edge("read_files", "map_columns")
    g.add_edge("map_columns", "confirm_mapping")
    g.add_conditional_edges("confirm_mapping", after_mapping, ["extract_records", END])
    g.add_edge("extract_records", "match_boundaries")
    g.add_edge("match_boundaries", "resolve_boundaries")
    g.add_edge("resolve_boundaries", "build_plan")
    g.add_edge("build_plan", "run_checks")
    g.add_edge("run_checks", "gate")
    g.add_conditional_edges("gate", after_gate, ["recalculate", END])
    g.add_edge("recalculate", "compare_sources")
    g.add_edge("compare_sources", "suggest")
    g.add_edge("suggest", "review")
    g.add_conditional_edges("review", after_review, ["recalculate", "export_package"])
    g.add_edge("export_package", END)

    return g.compile(checkpointer=checkpointer or InMemorySaver())
