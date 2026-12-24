"""The area type of every village, from how built-up it is (docs/database.md, Ch 9.10; L9 phase B).

A village's ``residence_type`` decides how many households a team covers in a day (``area_norm``). The file
may say it; here it is also worked out from the **density**: buildings per km² of the village, in its outline
or else in a circle of ``MP_VILLAGE_RADIUS_KM`` around its position. Without buildings, WorldPop's people per
km² divided by the rate ``people_per_building`` stand in for them. The master data's table ``area_class`` says
from which density on a village counts as urban, rural dense or rural sparse.

The type found goes into the **computed** slot with how it was found as its formula, so it wins over the file
unless the user decided (Ch 8.3). Without a density the slot keeps what :func:`.build.set_facts` puts there:
the template's default, flagged as assumed, when the file has no usable type. Buildings can't tell a camp:
a file that says camp keeps it.
"""

from __future__ import annotations

import json
from collections.abc import Collection, Iterable
from dataclasses import dataclass
from typing import Any

from sqlalchemy import and_, func, select, text
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    IssueSeverity,
    IssueType,
    Location,
    LocationLevel,
    LocationValue,
    Microplan,
    ReferenceSource,
)
from app.adapters.geo import PopulationGrid
from app.core.config import get_settings
from app.domain.actor import Actor
from app.domain.master_data import FigureTable
from app.services.boundary_matching.names import SETTLEMENT
from app.services.buildings.load import PEOPLE_PER_BUILDING
from app.services.calculation.numbers import NO_CODE, TEMPLATE_DEFAULT, PlanValue, new_value
from app.services.history.change_log import record
from app.services.issues.commands import NewIssue
from app.services.issues.wording import finding_key, some
from app.services.master_data import plan_master_data
from app.services.outside_data.compare import find_dataset
from app.services.planning.fields import PlanFields
from app.services.planning.queries import plan_totals
from app.services.planning.rates import RateBook
from app.services.planning.store import Change, load_numbers, save_changes

AREA_TYPE = "residence_type"
AREA_CLASS, MIN_DENSITY = "area_class", "min_buildings_per_km2"
SAME_AS = {"rural": "rural_dense"}  # an older word that files still use (Ch 9.10)
WORLDPOP = "WorldPop"  # in the formula of a type that WorldPop gave
ASSUMED = "area_type_assumed"
DIFFERS = "area_type_differs"
RULES = (ASSUMED, DIFFERS)
KEPT_IN_EVIDENCE = 100
LOGGED = 100


@dataclass(frozen=True)
class Found:
    """The area type a density gives, and how it was found (the value's formula)."""

    kind: str
    formula: str


# ---------------------------------------------------------------- the density
def classify(buildings_per_km2: float, classes: FigureTable) -> str | None:
    """The class with the highest minimum that the density reaches. None: it reaches none."""
    reached = [
        (minimum, name)
        for name in classes.rows
        if (minimum := classes.value(name, MIN_DENSITY)) is not None and minimum <= buildings_per_km2
    ]
    return max(reached)[1] if reached else None


def _number(density: float) -> str:
    """Whole numbers, but a sparse place is not "0 per km²"."""
    return f"{density:,.0f}" if density >= 10 else f"{density:.1f}"


def density_of(formula: str) -> str:
    """``density 38 buildings/km² (...)`` -> ``38 buildings/km²``: for messages."""
    return formula.removeprefix("density ").split(" (")[0]


# Every village with an outline or a position: the area it covers and the buildings in it. An outline of
# the village (or of parts of it) before a circle around its position. Buildings of a neighbour count too:
# the density is about the place, not about who it belongs to.
_VILLAGES = text("""
WITH outlines AS (
    SELECT s.path ->> :village_type AS code, ST_Union(s.shape) AS shape
    FROM boundary_shape s JOIN reference_dataset d ON d.id = s.reference_dataset_id
    WHERE d.microplan_id = :plan AND s.path ->> :village_type IS NOT NULL
    GROUP BY 1
), areas AS (
    SELECT l.id, l.parent_id, o.shape IS NOT NULL AS has_outline, ST_Y(l.point) AS latitude,
           ST_X(l.point) AS longitude,
           coalesce(o.shape, ST_Buffer(l.point::geography, :radius)::geometry) AS shape
    FROM location l LEFT JOIN outlines o ON o.code = l.boundary_code
    WHERE l.microplan_id = :plan AND l.level = :level AND (o.shape IS NOT NULL OR l.point IS NOT NULL)
)
SELECT a.id, a.parent_id, a.has_outline, a.latitude, a.longitude,
       CASE WHEN a.has_outline THEN ST_AsGeoJSON(a.shape, 6) END,
       ST_Area(a.shape::geography) / 1e6,
       (SELECT count(*) FROM building b
        WHERE b.reference_dataset_id = :dataset AND ST_Covers(a.shape, b.point))
FROM areas a
ORDER BY a.id
""")


@dataclass(frozen=True)
class _Village:
    id: str
    area_id: str | None
    has_outline: bool
    point: tuple[float, float] | None
    outline: dict[str, Any] | None
    km2: float
    buildings: int

    @property
    def where(self) -> str:
        return "in its outline" if self.has_outline else f"within {get_settings().village_radius_km:g} km"


def find_area_types(
    session: Session, plan: Microplan, classes: FigureTable, rates: RateBook, grid: PopulationGrid | None
) -> dict[str, Found]:
    """By village. Buildings first; WorldPop for villages without any. A village with neither is left out."""
    dataset = find_dataset(session, plan.id, ReferenceSource.BUILDINGS)
    villages = _villages(session, plan, dataset.id if dataset else None)
    found: dict[str, Found] = {}
    if dataset is not None:
        source = f"{dataset.label} {dataset.data_year}"
        for v in villages:
            if v.buildings and v.km2 > 0:
                density = v.buildings / v.km2
                formula = f"density {_number(density)} buildings/km² ({source}, {v.where})"
                if kind := classify(density, classes):
                    found[v.id] = Found(kind, formula)
    if grid is not None:
        found |= _from_worldpop([v for v in villages if v.id not in found], classes, rates, grid)
    return found


def _villages(session: Session, plan: Microplan, dataset_id: str | None) -> list[_Village]:
    values = {
        "plan": plan.id,
        "village_type": (plan.level_map or {}).get(SETTLEMENT, ""),
        "radius": get_settings().village_radius_km * 1000,
        "level": LocationLevel.SETTLEMENT.value,
        "dataset": dataset_id,
    }
    return [
        _Village(
            id_,
            area_id,
            has_outline,
            None if latitude is None else (latitude, longitude),
            json.loads(outline) if outline else None,
            float(km2),
            int(buildings),
        )
        for id_, area_id, has_outline, latitude, longitude, outline, km2, buildings in session.execute(
            _VILLAGES, values
        )
    ]


def _from_worldpop(
    villages: list[_Village], classes: FigureTable, rates: RateBook, grid: PopulationGrid
) -> dict[str, Found]:
    """People per km² as buildings per km², with the plan's people per building."""
    circles = [v for v in villages if v.outline is None and v.point is not None]
    outlined = [v for v in villages if v.outline is not None]
    radius = get_settings().village_radius_km
    near = grid.people_near(
        [v.point for v in circles if v.point], radius, [v.outline for v in outlined if v.outline]
    )
    found = {}
    for village, people in zip([*circles, *outlined], near, strict=True):
        if people.people <= 0 or village.km2 <= 0:
            continue
        per_building = rates.at(village.area_id).get(PEOPLE_PER_BUILDING, get_settings().people_per_building)
        per_km2 = people.people / village.km2
        density = per_km2 / per_building
        formula = (
            f"density {_number(density)} buildings/km² ({_number(per_km2)} people/km² ÷ {per_building:g} per "
            f"building; {WORLDPOP} {grid.year}, {village.where})"
        )
        if kind := classify(density, classes):
            found[village.id] = Found(kind, formula)
    return found


# ---------------------------------------------------------------- into the numbers
def put_area_type(value: PlanValue, found: Found | None, *, default: Any, classes: Collection[str]) -> None:
    """The density's type in the computed slot; without one, what :func:`.build.set_facts` puts there."""
    usable = value.file_value is not None and NO_CODE not in value.flags
    is_camp = usable and same(value.file_value) not in classes  # buildings can't tell a camp
    if found is not None and not is_camp:
        value.set_computed(found.kind, found.formula)
    else:
        value.set_computed(None if usable else default, None)


def same(kind: Any) -> Any:
    return SAME_AS.get(kind, kind)


def update_area_types(
    session: Session,
    plan: Microplan,
    fields: PlanFields,
    *,
    grid: PopulationGrid | None = None,
    after_seq: int | None = None,
) -> list[Change]:
    """Work out the area types again, and every number that depends on them. Logged as a recalculation.

    ``grid``: WorldPop, at hand when the plan is built or outside data is loaded. Without it, a type that
    WorldPop gave earlier stays. ``after_seq``: the history row of the change that caused this, if any.
    """
    column = fields.from_file(LocationLevel.SETTLEMENT).get(AREA_TYPE)
    if column is None:  # a template without area types
        return []
    master = plan_master_data(session, plan)
    classes = master.tables.get(AREA_CLASS) if master else None
    has_worldpop = ReferenceSource.WORLDPOP in plan.reference_sources
    rates = RateBook.load(session, plan.id)
    numbers = load_numbers(session, plan.id)
    before = numbers.snapshot()
    found = {}
    if classes is not None:
        found = find_area_types(session, plan, classes, rates, grid if has_worldpop else None)
    for village_id in (v for villages in numbers.villages.values() for v in villages):
        values = numbers.values[village_id]
        value = new_value(values, AREA_TYPE, fields.unit(AREA_TYPE))
        earlier = _kept(value) if grid is None and has_worldpop else None
        put_area_type(
            value,
            found.get(village_id, earlier),
            default=column.default,
            classes=set(classes.rows) if classes else set(),
        )
        if value.final_value is None:
            del values[AREA_TYPE]
    numbers.calculate(fields, rates)
    changes = save_changes(session, plan.id, before, numbers.values)
    _log(session, plan, changes, after_seq)
    return changes


def _kept(value: PlanValue) -> Found | None:
    """A type WorldPop gave, while WorldPop is not at hand."""
    if value.formula and WORLDPOP in value.formula and isinstance(value.computed_value, str):
        return Found(value.computed_value, value.formula)
    return None


def _log(session: Session, plan: Microplan, changes: list[Change], after_seq: int | None) -> None:
    """Like every recalculation (``commands.log_recalculated``)."""
    if not changes:
        return
    types = sum(c.field == AREA_TYPE for c in changes)
    record(
        session,
        plan.id,
        Actor.system(),
        "recalculate",
        target_table="location_value",
        after=f"{len(changes)} numbers changed",
        reason=f"area type of {types} village(s) worked out again from the density" if types else None,
        payload={
            "after_seq": after_seq,
            "changed_count": len(changes),
            "changed": [c.as_json() for c in changes[:LOGGED]],
            "totals": plan_totals(session, plan),
        },
    )


# ---------------------------------------------------------------- issues
@dataclass(frozen=True)
class _Row:
    id: str
    name: str
    added_by: str | None
    file_value: Any
    computed_value: Any
    formula: str | None
    flags: Collection[str]
    updated_by: str | None

    @property
    def has_file_type(self) -> bool:
        return self.file_value is not None and NO_CODE not in self.flags


def area_type_issues(session: Session, microplan_id: str, fields: PlanFields) -> list[NewIssue]:
    """Villages whose type is only assumed, and villages whose file and density disagree."""
    column = fields.from_file(LocationLevel.SETTLEMENT).get(AREA_TYPE)
    if column is None:
        return []
    value = and_(LocationValue.location_id == Location.id, LocationValue.field == AREA_TYPE)
    stmt = (
        select(
            Location.id,
            Location.name,
            Location.added_by,
            LocationValue.file_value,
            LocationValue.computed_value,
            LocationValue.formula,
            func.coalesce(LocationValue.flags, []),
            LocationValue.updated_by,
        )
        .join(LocationValue, value)
        .where(
            Location.microplan_id == microplan_id,
            Location.level == LocationLevel.SETTLEMENT,
            Location.served_by_id.is_not(None),
        )
        .order_by(Location.name, Location.id)
    )
    rows = [_Row(*row) for row in session.execute(stmt)]
    # What a user decided is theirs; a village they added, they can set themselves (like sites).
    open_ = [r for r in rows if r.updated_by is None and r.added_by is None]
    return [*_assumed(open_, column.default), *_differs([r for r in rows if r.updated_by is None])]


def label(kind: Any) -> str:
    return str(kind).replace("_", " ")


def _assumed(rows: list[_Row], default: Any) -> list[NewIssue]:
    assumed = [r for r in rows if TEMPLATE_DEFAULT in r.flags]
    if not assumed:
        return []
    names = [f'{r.name} ("{r.file_value}")' if r.file_value is not None else r.name for r in assumed]
    nobody_has_one = len(assumed) == len(rows)  # how this campaign plans, not a hole in the data
    return [
        NewIssue(
            type=IssueType.INFO if nobody_has_one else IssueType.PROBLEM,
            severity=IssueSeverity.INFO if nobody_has_one else IssueSeverity.WARNING,
            rule=ASSUMED,
            message=(
                f"{len(assumed)} village(s) have no area type that the plan knows, so {label(default)} is "
                f"assumed: {some(names)}. Neither the file nor buildings or WorldPop say it. "
                "Set the right one for each."
            ),
            dedupe_key=finding_key(ASSUMED, (r.id for r in assumed)),
            field=AREA_TYPE,
            evidence={
                "village_count": len(assumed),
                "assumed": default,
                "location_ids": [r.id for r in assumed][:KEPT_IN_EVIDENCE],
            },
        )
    ]


def _differs(rows: Iterable[_Row]) -> list[NewIssue]:
    found = [
        r for r in rows if r.has_file_type and r.formula and same(r.file_value) != same(r.computed_value)
    ]
    if not found:
        return []
    parts = [
        f"{r.name}: the file says {label(r.file_value)}, "
        f"{'WorldPop says' if WORLDPOP in (r.formula or '') else 'the buildings say'} "
        f"{label(r.computed_value)} ({density_of(r.formula or '')})"
        for r in found
    ]
    return [
        NewIssue(
            type=IssueType.PROBLEM,
            severity=IssueSeverity.WARNING,
            rule=DIFFERS,
            message=(
                f"{len(found)} village(s) have another area type in the file than their density shows: "
                f"{some(parts)}. The density's type is used. Accept to keep it, reject to use the file's."
            ),
            dedupe_key=finding_key(DIFFERS, (f"{r.id}:{r.file_value}:{r.computed_value}" for r in found)),
            field=AREA_TYPE,
            evidence={
                "village_count": len(found),
                "villages": [
                    {
                        "location_id": r.id,
                        "name": r.name,
                        "file": r.file_value,
                        "density": r.computed_value,
                        "how": r.formula,
                    }
                    for r in found[:KEPT_IN_EVIDENCE]
                ],
            },
            suggested_fix={
                "command": "choose_values",
                "field": AREA_TYPE,
                "location_ids": [r.id for r in found],
                "slot": "computed",
                "on_reject": "file",
            },
        )
    ]
