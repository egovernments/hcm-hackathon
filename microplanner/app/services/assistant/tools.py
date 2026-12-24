"""What the assistant can look up and work out. Our code reads and calculates; nothing here writes.

Each tool gets the plan in a short transaction of its own and returns plain data. It sees places and their
sums, never households, staff, contacts or the cells of a file.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from math import floor
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, model_validator
from rapidfuzz import fuzz, process
from sqlalchemy.orm import Session

from app.adapters.db.models import IssueStatus, Location, LocationLevel, Microplan
from app.adapters.llm import ToolSpec
from app.core.errors import ConflictError, InvalidInputError, NotFoundError
from app.services.issues.commands import list_issues
from app.services.outside_data.dashboard import dashboard_view
from app.services.planning.queries import list_places, list_rates, plan_view
from app.services.planning.rates import RateChange
from app.services.planning.story import TotalChange
from app.services.planning.try_out import currency_of, try_rates
from app.utils.text import norm

ROWS = 30  # of a list; the answer says how many there are
PLACES = 5000  # searched by name
ALIKE = 85  # of 100: "Site Alfa" is "Site Alpha"
PEOPLE_PER_NET = "people_per_net"


@dataclass(frozen=True)
class Proposal:
    """A change that was worked out and not stored. The user makes it with ``POST /rates/apply``."""

    what: str
    changes: list[RateChange]
    totals: list[TotalChange]


@dataclass
class Desk:
    """The plan on the table, and the last change that was worked out."""

    session: Session
    plan: Microplan
    proposal: Proposal | None = None


class _Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class NoInput(_Input):
    pass


class PlanNumbers(_Input):
    sort_by: str = Field("population", description="field of the totals; the area with the most comes first")


class FindPlace(_Input):
    name: str = Field(min_length=1, max_length=200)


class _Change(_Input):
    area: str | None = Field(
        None, max_length=200, description="name of one health area; empty: the whole plan"
    )


class TryFigure(_Change):
    key: str = Field(max_length=200, description="key of a figure, as standard_figures gives it")
    value: float | None = Field(None, description="the new value, if the planner said one")
    percent: float | None = Field(None, description="or: this much more (10) or less (-10) than now, in %")

    @model_validator(mode="after")
    def _one_of_them(self) -> TryFigure:
        if (self.value is None) == (self.percent is None):
            raise ValueError("give a value or a percent, not both")
        return self


class TryMoreNets(_Change):
    percent: float = Field(gt=-100, le=1000, description="10 for 10% more nets, -5 for 5% fewer")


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
    names = {n: _plain(p.place.name) for n, p in enumerate(places)}
    hits = process.extract(_plain(asked.name), names, scorer=fuzz.ratio, score_cutoff=ALIKE, limit=5)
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
            }
            for p in (places[index] for _, _, index in hits)
        ]
    }


def standard_figures(desk: Desk, _: NoInput) -> dict[str, Any]:
    return {
        "figures": [
            {
                "key": r.rate.key,
                "value": r.rate.value,
                "unit": r.rate.unit,
                "health_area": r.location_name or "whole plan",
            }
            for r in list_rates(desk.session, desk.plan.id)
        ]
    }


def try_figure(desk: Desk, asked: TryFigure) -> dict[str, Any]:
    area = find_area(desk, asked.area)
    now = _figure(desk, asked.key, area)
    value = asked.value if asked.value is not None else round(now * (1 + (asked.percent or 0) / 100), 4)
    return _propose(desk, area, RateChange(asked.key, _id(area), value), asked.key.replace("_", " "))


def try_more_nets(desk: Desk, asked: TryMoreNets) -> dict[str, Any]:
    """A buffer. The plan has no figure for it, so fewer people share a net."""
    area = find_area(desk, asked.area)
    now = _figure(desk, PEOPLE_PER_NET, area)
    more = f"{abs(asked.percent):g}% {'more' if asked.percent >= 0 else 'fewer'} nets (people per net)"
    # Down to 4 decimals: never fewer nets than asked for, and applied it gives exactly what was tried.
    value = floor(10_000 * now / (1 + asked.percent / 100)) / 10_000
    change = RateChange(PEOPLE_PER_NET, _id(area), value)
    return _propose(desk, area, change, more)


def find_area(desk: Desk, name: str | None) -> Location | None:
    """The health area the user means; None is the whole plan."""
    if name is None or _plain(name) in ("", _plain(desk.plan.boundary_name)):
        return None
    areas = [
        p.place
        for p in list_places(desk.session, desk.plan.id, level=LocationLevel.HEALTH_AREA, limit=PLACES)
    ]
    hits = process.extract(
        _plain(name),
        {n: _plain(a.name) for n, a in enumerate(areas)},
        scorer=fuzz.ratio,
        score_cutoff=ALIKE,
        limit=2,
    )
    if not hits:
        some = ", ".join(a.name for a in areas[:ROWS])
        raise NotFoundError(f"the plan has no health area {name!r}. It has: {some}")
    if len(hits) > 1 and hits[0][1] == hits[1][1]:
        raise InvalidInputError(f"{areas[hits[0][2]].name} or {areas[hits[1][2]].name}?")
    return areas[hits[0][2]]


def _plain(name: str) -> str:
    """Without accents and capitals. A name in another script stays as it is."""
    return norm(name) or name.casefold().strip()


def _figure(desk: Desk, key: str, area: Location | None) -> float:
    of = {
        r.rate.location_id: float(r.rate.value)
        for r in list_rates(desk.session, desk.plan.id)
        if r.rate.key == key
    }
    if None not in of:
        raise NotFoundError(f"the plan has no figure {key!r}; standard_figures lists them")
    return of.get(_id(area), of[None])


def _id(area: Location | None) -> str | None:
    return area.id if area else None


def _propose(desk: Desk, area: Location | None, change: RateChange, label: str) -> dict[str, Any]:
    now = _figure(desk, change.key, area)
    tried = try_rates(desk.session, desk.plan, [change])
    where = area.name if area else "the whole plan"
    desk.proposal = Proposal(
        f"{label[:1].upper()}{label[1:]}, {where}: {now:g} → {change.value:.4g}", [change], tried.totals
    )
    return {
        "saved": False,
        "change": desk.proposal.what,
        "money_is_in": tried.currency,
        "totals_of_the_whole_plan": [
            {
                "label": t.label,
                "unit": t.unit,
                "now": t.before,
                "then": t.after,
                "difference": round(t.after - t.before, 2),
            }
            for t in tried.totals
            if t.after != t.before
        ],
    }


@dataclass(frozen=True)
class Tool:
    description: str  # for the AI
    label: str  # for the user: what was looked at
    input: type[_Input]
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
        "a vehicle carries or costs. Needed before try_figure, for the key.",
        "the standard figures",
        NoInput,
        standard_figures,
    ),
    "try_figure": Tool(
        "Work out the plan with another value of one standard figure. Saves nothing.",
        "what a change would do",
        TryFigure,
        try_figure,
    ),
    "try_more_nets": Tool(
        "Work out the plan with a buffer or reserve: some percent more (or fewer) nets. Saves nothing.",
        "what a change would do",
        TryMoreNets,
        try_more_nets,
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
    except (NotFoundError, ConflictError, InvalidInputError, ValueError) as exc:
        return False, {"error": str(exc)}
