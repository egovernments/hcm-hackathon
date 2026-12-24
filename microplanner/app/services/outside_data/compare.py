"""What outside sources say about the places of a plan (docs/database.md, Ch 10.2).

* Golden set: the people registered in each village, and the middle of their households as its position.
* WorldPop: the people estimated in the outlines of the villages of each health area, and around them.

Worked out when a plan is built and when data is loaded. How far our numbers are off, and what to do about
it, is in :mod:`.checks`, which runs after every change.
"""

from __future__ import annotations

import json
from collections import Counter, defaultdict
from dataclasses import dataclass
from typing import Any

from sqlalchemy import Text, delete, func, or_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session, aliased

from app.adapters.db.models import (
    BoundaryShape,
    Location,
    LocationLevel,
    Microplan,
    PointSource,
    ReferenceDataset,
    ReferencePoint,
    ReferenceSource,
    ReferenceValue,
)
from app.adapters.geo import PopulationGrid, RoofSource
from app.core.config import get_settings
from app.core.errors import ConflictError
from app.domain.actor import Actor
from app.services.boundary_matching.area import Area
from app.services.boundary_matching.names import HEALTH_AREA, SETTLEMENT
from app.services.history.change_log import record
from app.services.outside_data.file_positions import drop_wrong_positions
from app.services.planning.store import as_table, write_rows
from app.utils.ids import row_id

POPULATION = "population"
WORLDPOP_LICENCE = "CC BY 4.0"


@dataclass(frozen=True)
class Outside:
    """What the comparison needs from outside; collected before the plan is locked."""

    area: Area | None = None  # HCM's part of the tree; only needed for a golden set
    grid: PopulationGrid | None = None
    roofs: RoofSource | None = None


@dataclass(frozen=True)
class _Outline:
    code: str
    shape: dict[str, Any]
    is_in_plan: bool
    area_code: str | None


@dataclass(frozen=True)
class _Village:
    """A village with a known position."""

    point: tuple[float, float]
    area_code: str | None  # empty: HCM does not know its health area
    area_name: str


def find_dataset(session: Session, microplan_id: str, source: ReferenceSource) -> ReferenceDataset | None:
    return session.scalar(
        select(ReferenceDataset).where(
            ReferenceDataset.microplan_id == microplan_id, ReferenceDataset.source == source
        )
    )


def refresh_values(session: Session, plan: Microplan, outside: Outside) -> None:
    """Work out all values again. The plan is built and locked."""
    golden = find_dataset(session, plan.id, ReferenceSource.GOLDEN_SET)
    villages: dict[str, _Village] = {}
    counts: dict[str, int] = {}
    if golden is not None:
        if outside.area is None:
            raise ConflictError("outside data was loaded a moment ago; try again")
        rows, not_in_a_village, too_small = _registered(session, golden, outside.area)
        _replace_values(session, golden, rows)
        villages = {
            r["boundary_code"]: _Village(r["at"], r["parent_code"], r["detail"]["health_area"])
            for r in rows
            if r["at"]
        }
        counts = {
            "golden_set_villages": len(rows),
            "households_not_in_a_village": not_in_a_village,
            "villages_too_small_to_show": too_small,
        }

    drop_wrong_positions(session, plan.id)
    old = find_dataset(session, plan.id, ReferenceSource.WORLDPOP)
    if old is not None:
        session.delete(old)
        session.flush()
    if outside.grid is not None and ReferenceSource.WORLDPOP in plan.reference_sources:
        villages |= _others_on_map(session, plan.id, known=villages.keys())
        counts["worldpop_areas"] = _estimate(session, plan, outside.grid, villages)
    if counts:
        record(
            session,
            plan.id,
            Actor.system(),
            "compare_sources",
            target_table="reference_value",
            after=f"{counts.get('golden_set_villages', 0)} villages, {counts.get('worldpop_areas', 0)} areas",
            payload=counts,
        )


# ---------------------------------------------------------------- golden set
def _registered(
    session: Session, golden: ReferenceDataset, area: Area
) -> tuple[list[dict[str, Any]], int, int]:
    """One row per HCM village, also for those the plan does not have.

    And how many households are in none of them, and how many villages have too few households to show.
    """
    of_dataset = ReferencePoint.reference_dataset_id == golden.id
    codes = session.scalars(select(ReferencePoint.boundary_code).where(of_dataset).distinct())
    village_of = {code: node for code in codes if (node := area.lift(code, SETTLEMENT))}
    pairs = as_table(
        code=(Text(), list(village_of)), village=(Text(), [node.code for node in village_of.values()])
    )

    def middle(axis: Any) -> Any:
        # Not the average: one household with a wrong position would pull that away.
        return func.percentile_cont(0.5).within_group(axis(ReferencePoint.point))

    stmt = (
        select(
            pairs.c.village,
            func.count(),
            func.sum(ReferencePoint.people),
            middle(func.ST_Y),
            middle(func.ST_X),
        )
        .join(pairs, pairs.c.code == ReferencePoint.boundary_code)
        .where(of_dataset)
        .group_by(pairs.c.village)
        .order_by(pairs.c.village)
    )
    names = {node.code: node.name for node in village_of.values()}
    least = get_settings().min_households
    rows, counted, too_small = [], 0, 0
    for code, households, people, latitude, longitude in session.execute(stmt):
        counted += households
        if households < least:
            too_small += 1
            continue
        parent = area.lift(code, HEALTH_AREA)
        rows.append(
            {
                "boundary_code": code,
                "boundary_name": names[code],
                "parent_code": parent.code if parent else None,
                "value": people,
                "method": "sum of registered households",
                "detail": {"households": households, "health_area": parent.name if parent else ""},
                "at": None if latitude is None else (latitude, longitude),
            }
        )
    return rows, golden.record_count - counted, too_small


# ---------------------------------------------------------------- WorldPop
def _others_on_map(session: Session, microplan_id: str, known: Any) -> dict[str, _Village]:
    """Villages whose position is in the file or was set by a user."""
    parent = aliased(Location)
    stmt = (
        select(
            func.coalesce(Location.boundary_code, Location.id),
            func.ST_Y(Location.point),
            func.ST_X(Location.point),
            parent.boundary_code,
            parent.name,
        )
        .join(parent, Location.parent_id == parent.id)
        .where(
            Location.microplan_id == microplan_id,
            Location.level == LocationLevel.SETTLEMENT,
            Location.point_source.in_([PointSource.FILE, PointSource.USER]),
        )
        .order_by(Location.id)
    )
    return {
        key: _Village((latitude, longitude), area_code, area_name)
        for key, latitude, longitude, area_code, area_name in session.execute(stmt)
        if key not in known
    }


def _outlines(session: Session, plan: Microplan) -> list[_Outline]:
    """Later ones win a square that both touch: the neighbours', our health areas, our villages."""
    area_type, village_type = ((plan.level_map or {}).get(level, "") for level in (HEALTH_AREA, SETTLEMENT))
    is_in_plan = BoundaryShape.path.is_not(None)
    is_village = func.coalesce(BoundaryShape.path[village_type].astext, "") != ""
    stmt = (
        select(
            BoundaryShape.boundary_code,
            func.ST_AsGeoJSON(BoundaryShape.shape, 6),
            is_in_plan,
            BoundaryShape.path[area_type].astext,
        )
        .join(ReferenceDataset, BoundaryShape.reference_dataset_id == ReferenceDataset.id)
        .where(
            ReferenceDataset.microplan_id == plan.id,
            or_(~is_in_plan, BoundaryShape.path[area_type].astext.is_not(None)),
        )
        .order_by(is_in_plan, is_village, BoundaryShape.boundary_code)
    )
    return [
        _Outline(code, json.loads(shape), ours, area) for code, shape, ours, area in session.execute(stmt)
    ]


def _estimate(session: Session, plan: Microplan, grid: PopulationGrid, villages: dict[str, _Village]) -> int:
    """The people around the villages of each health area, and of the plan. Returns the number of areas."""
    radius = get_settings().worldpop_radius_km
    outlines = _outlines(session, plan)
    # A health area with an outline ends there: around its villages may already be the next district.
    outlined = {o.code for o in outlines}
    places = [v for v in villages.values() if v.area_code not in outlined]
    people: dict[str, float] = defaultdict(float)
    squares: dict[str, int] = defaultdict(int)
    around = Counter(v.area_code for v in villages.values()) | {plan.boundary_code: len(villages)}
    names = {v.area_code: v.area_name for v in villages.values() if v.area_code} | {
        plan.boundary_code: plan.boundary_name
    }
    counted = grid.people_near([v.point for v in places], radius, [o.shape for o in outlines])
    owners: list[_Village | _Outline] = [*places, *outlines]
    for owner, near in zip(owners, counted, strict=True):
        if isinstance(owner, _Outline) and not owner.is_in_plan:
            continue  # the people of a neighbour
        for code in {owner.area_code, plan.boundary_code} - {None}:
            assert code is not None
            people[code] += near.people
            squares[code] += near.squares
    where = f"within {radius:g} km of a village"
    if outlines:
        where = f"in the outline of the health area or its villages, else {where}"
    rows = [
        {
            "boundary_code": code,
            "boundary_name": names[code],
            "parent_code": None,
            "value": round(people[code]),
            "method": f"sum of the squares {where}",
            "detail": {"squares": squares[code], "villages": around[code], "within_km": radius},
            "at": None,
        }
        for code in sorted(people)
        # No squares: the file is about another country. No name: nobody planned or registered there.
        if squares[code] and code in names
    ]
    if not rows:
        return 0
    dataset = ReferenceDataset(
        id=row_id("ds"),
        microplan_id=plan.id,
        source=ReferenceSource.WORLDPOP,
        label="WorldPop",
        data_year=grid.year,
        record_count=squares[plan.boundary_code],
        sha256=grid.sha256,
        licence=WORLDPOP_LICENCE,
        loaded_by=Actor.system().id,
    )
    session.add(dataset)
    session.flush()
    _replace_values(session, dataset, rows)
    return len(rows)


# ---------------------------------------------------------------- write
def _replace_values(session: Session, dataset: ReferenceDataset, rows: list[dict[str, Any]]) -> None:
    session.execute(delete(ReferenceValue).where(ReferenceValue.reference_dataset_id == dataset.id))
    of_dataset = {
        "microplan_id": dataset.microplan_id,
        "reference_dataset_id": dataset.id,
        "field": POPULATION,
    }
    write_rows(
        session,
        pg_insert(ReferenceValue),
        (
            {k: v for k, v in row.items() if k != "at"}
            | of_dataset
            | {"id": row_id("rv"), "point": as_point(row["at"])}
            for row in rows
        ),
    )


def as_point(at: tuple[float, float] | None) -> str | None:
    """Latitude and longitude as the database wants them."""
    return f"SRID=4326;POINT({at[1]} {at[0]})" if at else None
