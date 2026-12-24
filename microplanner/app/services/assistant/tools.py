"""What the assistant can look up and work out. Our code reads and calculates; nothing here writes.

Each tool gets the plan in a short transaction of its own and returns plain data. It sees places and their
sums, never households, staff, contacts or the cells of a file.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.adapters.db.models import IssueStatus, ReferenceSource
from app.adapters.llm import ToolSpec
from app.core.errors import ConflictError, InvalidInputError, NotFoundError
from app.services.assistant.calculate import Calculate, calculate
from app.services.assistant.changes import TryChanges, try_changes
from app.services.assistant.desk import PLACES, ROWS, Desk, alike
from app.services.issues.commands import list_issues
from app.services.outside_data.dashboard import dashboard_view
from app.services.outside_data.queries import list_comparisons
from app.services.planning.queries import list_places, list_rates, plan_view
from app.services.planning.try_out import currency_of

SOURCES = {
    ReferenceSource.GOLDEN_SET: "last_campaign",
    ReferenceSource.WORLDPOP: "worldpop",
    ReferenceSource.BUILDINGS: "buildings",
}


class _Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class NoInput(_Input):
    pass


class PlanNumbers(_Input):
    sort_by: str = Field("population", description="field of the totals; the area with the most comes first")


class FindPlace(_Input):
    name: str = Field(min_length=1, max_length=200)


def plan_numbers(desk: Desk, asked: PlanNumbers) -> dict[str, Any]:
    view = plan_view(desk.session, desk.plan)
    fields = [t.field for t in view.totals]
    if fields and asked.sort_by not in fields:
        raise InvalidInputError(f"sort_by must be one of {', '.join(fields)}")
    areas = sorted(view.areas, key=lambda a: (-a.values.get(asked.sort_by, 0), a.name))
    return {
        "area_of_the_plan": desk.plan.boundary_name,
        "status": desk.plan.status.value,
        "money_is_in": currency_of(desk.session, desk.plan),
        "number_of_places": view.places,
        "totals": [
            {"field": t.field, "label": t.label, "unit": t.unit, "value": t.value} for t in view.totals
        ],
        "health_areas": [{"name": a.name, **a.values} for a in areas[:ROWS]],
        "all_health_areas": len(areas),
    }


def population_gaps(desk: Desk, _: NoInput) -> dict[str, Any]:
    board = dashboard_view(desk.session, desk.plan)

    def row(area: Any) -> dict[str, Any]:
        sources = {
            "last_campaign": area.registered,
            "worldpop": area.worldpop,
            "buildings": area.building_people,
        }
        return {
            "name": area.name,
            "people_in_the_plan": area.people,
            "largest_gap": area.largest_gap
            and {"source": area.largest_gap.source, "percent": area.largest_gap.percent},
            **{k: {"people": s.value, "gap_percent": s.gap_percent} for k, s in sources.items() if s},
            "villages_missing_in_the_plan": area.villages_missing,
            "people_in_missing_villages": area.people_missing,
        }

    return {
        "sources_loaded": board.sources,
        "a_gap_needs_a_look_above_percent": board.gap_limit_percent,
        "whole_plan": row(board.total),
        "where_to_add_a_missing_village": "the page Review",
        "health_areas_largest_gap_first": [row(a) for a in board.areas[:ROWS]],
        "all_health_areas": len(board.areas),
    }


def open_questions(desk: Desk, _: NoInput) -> dict[str, Any]:
    still_open = [i for i in list_issues(desk.session, desk.plan.id) if i.status is IssueStatus.OPEN]
    return {
        "open": len(still_open),
        "must_be_decided_before_the_end": sum(i.severity.value == "blocking" for i in still_open),
        "most_important_first": [
            {"importance": i.severity.value, "question": i.message} for i in still_open[:ROWS]
        ],
        "where_to_answer": "the page Review",
    }


def find_place(desk: Desk, asked: FindPlace) -> dict[str, Any]:
    places = list_places(desk.session, desk.plan.id, limit=PLACES)
    outside = [
        row
        for row in list_comparisons(desk.session, desk.plan.id, limit=len(SOURCES) * PLACES)
        if row.source in SOURCES and row.field == "population"
    ]
    questions = [i for i in list_issues(desk.session, desk.plan.id) if i.status is IssueStatus.OPEN]
    not_in_plan = {row.boundary_name: row for row in outside if row.location_id is None}

    def others(location_id: str) -> dict[str, Any]:
        return {
            SOURCES[row.source]: {"people": row.value, "gap_percent": row.gap_percent}
            for row in outside
            if row.location_id == location_id
        }

    return {
        "found": [
            {
                "name": p.place.name,
                "kind": p.place.level.value,
                "in": p.parent_name,
                "gets_nets_at": p.site_name,
                "numbers": {
                    v.field: v.final_value for v in p.values if isinstance(v.final_value, int | float)
                },
                "people_in_other_sources": others(p.place.id),
                "open_questions": [i.message for i in questions if i.location_id == p.place.id],
            }
            for p in (places[n] for n in alike(asked.name, [p.place.name for p in places]))
        ],
        "known_to_other_sources_but_not_in_the_plan": [
            {"name": name, SOURCES[not_in_plan[name].source]: not_in_plan[name].value}
            for name in (list(not_in_plan)[n] for n in alike(asked.name, list(not_in_plan)))
        ],
    }


def standard_figures(desk: Desk, _: NoInput) -> dict[str, Any]:
    return {
        "figures": [
            {
                "key": r.rate.key,
                "value": round(float(r.rate.value), 4),
                "unit": r.rate.unit,
                "health_area": r.location_name or "whole plan",
            }
            for r in list_rates(desk.session, desk.plan.id)
        ]
    }


@dataclass(frozen=True)
class Tool:
    description: str  # for the AI
    label: str  # for the user: what was looked at
    input: type[BaseModel]
    run: Callable[[Desk, Any], dict[str, Any]]


TOOLS: dict[str, Tool] = {
    "plan_numbers": Tool(
        "The totals of the plan (people, nets, bales, teams, trips, cost) and the same for each health area.",
        "the numbers of the plan",
        PlanNumbers,
        plan_numbers,
    ),
    "population_gaps": Tool(
        "Per health area: how far the plan's people are from the last campaign, WorldPop and the buildings, "
        "the largest gap first, and villages that are missing in the plan.",
        "the comparison with other sources",
        NoInput,
        population_gaps,
    ),
    "open_questions": Tool(
        "What the planner still has to decide or check.", "the open questions", NoInput, open_questions
    ),
    "find_place": Tool(
        "One village, site or health area by its name, with its numbers. Also finds names that are "
        "spelled a bit differently.",
        "a place",
        FindPlace,
        find_place,
    ),
    "standard_figures": Tool(
        "The figures the plan is calculated with, for example people per net, nets per bale, days, what "
        "a vehicle carries or costs. Needed before try_changes, for the keys.",
        "the standard figures",
        NoInput,
        standard_figures,
    ),
    "try_changes": Tool(
        "Work out the plan with other standard figures or a buffer of nets. Saves nothing. Everything the "
        "planner wants together goes into one call. Call it once for each alternative they compare.",
        "what a change would do",
        TryChanges,
        try_changes,
    ),
    "calculate": Tool(
        "Add, subtract, multiply, divide or compare numbers of the plan, for example an average or a cost "
        "per person.",
        "a calculation with them",
        Calculate,
        calculate,
    ),
}
SPECS = [ToolSpec(name, t.description, t.input.model_json_schema()) for name, t in TOOLS.items()]


@dataclass
class Looked:
    """The results of one question, in the order they were asked for."""

    results: list[Any] = field(default_factory=list)
    labels: list[str] = field(default_factory=list)

    def add(self, name: str, result: Any) -> None:
        self.results.append(result)
        if TOOLS[name].label not in self.labels:
            self.labels.append(TOOLS[name].label)


def use(desk: Desk, name: str, given: Any) -> tuple[bool, dict[str, Any]]:
    """Whether it worked, and the result or what is wrong, for the AI to try something else."""
    tool = TOOLS.get(name)
    if tool is None:
        return False, {"error": f"there is no tool {name!r}"}
    try:
        return True, tool.run(desk, tool.input.model_validate(given))
    except ValidationError as exc:
        problem = "; ".join(f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors())
        desk.limits.append(problem)
        return False, {"error": problem}
    except (NotFoundError, ConflictError, InvalidInputError) as exc:
        return False, {"error": str(exc)}
