"""Load outside data into a plan, and take it out again (docs/database.md, Ch 10.2)."""

from __future__ import annotations

from sqlalchemy import Double, Integer, Text, func, insert, literal, select, update
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    Location,
    Microplan,
    MicroplanStatus,
    PointSource,
    ReferenceDataset,
    ReferencePoint,
    ReferenceSource,
)
from app.adapters.file_readers import ReadLimits
from app.adapters.geo import PopulationGrid, RoofSource
from app.adapters.hcm.boundary import BoundaryNode, BoundarySource
from app.core.config import Settings
from app.core.errors import ConflictError, InvalidInputError, NotFoundError
from app.domain.actor import Actor
from app.services.boundary_matching.area import Area
from app.services.buildings.load import refresh_buildings
from app.services.history.change_log import record
from app.services.mapping.sheets import plan_profile
from app.services.microplans.commands import get_microplan, lock_microplan
from app.services.outside_data.compare import Outside, find_dataset, refresh_values
from app.services.outside_data.households import Households, read_households
from app.services.planning.area_types import update_area_types
from app.services.planning.fields import PlanFields
from app.services.planning.issues import check_numbers
from app.services.planning.rates import RateBook
from app.services.planning.store import as_table
from app.services.upload.limits import check_size
from app.utils.ids import row_id, sha256_bytes

OLDEST_YEAR, NEWEST_YEAR = 2000, 2100


def collect(
    session: Session,
    microplan_id: str,
    boundaries: BoundarySource,
    grid: PopulationGrid | None,
    roofs: RoofSource | None = None,
) -> Outside:
    """What a build compares the plan with. Call it before the plan is locked: HCM can be slow."""
    if find_dataset(session, microplan_id, ReferenceSource.GOLDEN_SET) is None:
        return Outside(None, grid, roofs)
    plan = get_microplan(session, microplan_id)
    if plan.level_map is None:  # the places are not matched yet, so the build will refuse anyway
        return Outside(None, grid, roofs)
    return Outside(Area(boundaries.descendants(plan.boundary_code), plan.level_map), grid, roofs)


def load_golden_set(
    session: Session,
    settings: Settings,
    microplan_id: str,
    actor: Actor,
    *,
    file_name: str,
    data: bytes,
    label: str,
    data_year: int,
    boundaries: BoundarySource,
    grid: PopulationGrid | None = None,
    roofs: RoofSource | None = None,
) -> ReferenceDataset:
    """The households of the last campaign. Replaces the ones loaded before.

    During the review the plan is compared at once, otherwise with the next build.
    """
    label = check_label(label, data_year)
    check_size(data, settings)
    seen = get_microplan(session, microplan_id)
    nodes = boundaries.descendants(seen.boundary_code)  # HCM can be slow, so not while the plan is locked
    limits = ReadLimits(
        max_unzipped_bytes=settings.max_unzipped_bytes,
        max_sheets=1,
        max_rows=settings.max_household_rows + 1,  # and the header
        max_columns=settings.max_sheet_columns,
    )
    households = read_households(file_name, data, {n.code for n in nodes}, limits)
    return save_golden_set(
        session,
        microplan_id,
        actor,
        households,
        label=label,
        data_year=data_year,
        sha256=sha256_bytes(data),
        nodes=nodes,
        grid=grid,
        roofs=roofs,
    )


def save_golden_set(
    session: Session,
    microplan_id: str,
    actor: Actor,
    households: Households,
    *,
    label: str,
    data_year: int,
    sha256: str,
    nodes: list[BoundaryNode],
    grid: PopulationGrid | None = None,
    roofs: RoofSource | None = None,
) -> ReferenceDataset:
    """``nodes``: HCM's boundaries in the area of the plan."""
    plan = lock_for_data(session, microplan_id)
    old = find_dataset(session, plan.id, ReferenceSource.GOLDEN_SET)
    if old is not None:
        _remove(session, old)
    dataset = _save(session, plan, households, label=label, year=data_year, sha256=sha256, by=actor)
    record(
        session,
        plan.id,
        actor,
        "load_reference_data",
        target_table="reference_dataset",
        target_id=dataset.id,
        before=old.label if old else None,
        after=label,
        payload={
            "source": dataset.source.value,
            "data_year": data_year,
            "households": dataset.record_count,
            "skipped": households.skipped,
            "sha256": dataset.sha256,
        },
    )
    area = Area(nodes, plan.level_map) if plan.level_map else None
    _compare_again(session, plan, Outside(area, grid, roofs))
    return dataset


def remove_golden_set(
    session: Session,
    microplan_id: str,
    actor: Actor,
    *,
    grid: PopulationGrid | None = None,
    roofs: RoofSource | None = None,
) -> None:
    """The issues it raised close by themselves; what a user accepted stays."""
    plan = lock_for_data(session, microplan_id)
    old = find_dataset(session, plan.id, ReferenceSource.GOLDEN_SET)
    if old is None:
        raise NotFoundError("no golden set is loaded for this plan")
    _remove(session, old)
    record(
        session,
        plan.id,
        actor,
        "remove_reference_data",
        target_table="reference_dataset",
        target_id=old.id,
        before=old.label,
    )
    _compare_again(session, plan, Outside(None, grid, roofs))


def check_label(label: str, data_year: int) -> str:
    """What the user calls the data, and the year it is about. Both stand in the issues and the package."""
    label = " ".join(label.split())
    if not label:
        raise InvalidInputError("say in a few words what this data is")
    if not OLDEST_YEAR <= data_year <= NEWEST_YEAR:
        raise InvalidInputError(f"the year must be between {OLDEST_YEAR} and {NEWEST_YEAR}")
    return label


def lock_for_data(session: Session, microplan_id: str) -> Microplan:
    """Outside data can change until the plan is final."""
    plan = lock_microplan(session, microplan_id)
    if plan.status in (MicroplanStatus.ENGINE_RUNNING, MicroplanStatus.FINAL):
        raise ConflictError(f"outside data can't be changed while the plan is {plan.status.value}")
    return plan


def _save(
    session: Session,
    plan: Microplan,
    households: Households,
    *,
    label: str,
    year: int,
    sha256: str,
    by: Actor,
) -> ReferenceDataset:
    dataset = ReferenceDataset(
        id=row_id("ds"),
        microplan_id=plan.id,
        source=ReferenceSource.GOLDEN_SET,
        label=label,
        data_year=year,
        record_count=len(households.used),
        skipped=households.skipped,
        sha256=sha256,
        loaded_by=by.id,
    )
    session.add(dataset)
    session.flush()
    used = households.used
    rows = as_table(
        code=(Text(), [h.boundary_code for h in used]),
        people=(Integer(), [h.people for h in used]),
        latitude=(Double(), [h.point and h.point[0] for h in used]),
        longitude=(Double(), [h.point and h.point[1] for h in used]),
    )
    point = func.ST_SetSRID(func.ST_MakePoint(rows.c.longitude, rows.c.latitude), 4326)  # empty stays empty
    session.execute(
        insert(ReferencePoint).from_select(
            ["reference_dataset_id", "boundary_code", "people", "point"],
            select(literal(dataset.id), rows.c.code, rows.c.people, point),
        )
    )
    return dataset


def _remove(session: Session, dataset: ReferenceDataset) -> None:
    """With its households, its values and the positions that villages have from it."""
    session.delete(dataset)
    session.flush()
    stmt = (
        update(Location)
        .where(Location.microplan_id == dataset.microplan_id, Location.point_source == PointSource.GOLDEN_SET)
        .values(point=None, point_source=None)
    )
    session.execute(stmt.execution_options(synchronize_session=False))


def _compare_again(session: Session, plan: Microplan, outside: Outside) -> None:
    if plan.status is not MicroplanStatus.ISSUE_REVIEW:
        return
    refresh_values(session, plan, outside)
    look_at_buildings_again(session, plan, outside.roofs, outside.grid)


def look_at_buildings_again(
    session: Session, plan: Microplan, roofs: RoofSource | None, grid: PopulationGrid | None = None
) -> None:
    """The area or the outlines changed. During the review only; a build does it anyway.

    The area types follow the buildings (``grid``: WorldPop, for villages without buildings).
    """
    if plan.status is MicroplanStatus.ISSUE_REVIEW:
        refresh_buildings(session, plan, roofs)
        fields = PlanFields(plan_profile(session, plan))
        update_area_types(session, plan, fields, grid=grid)
        check_numbers(session, plan.id, fields, RateBook.load(session, plan.id))
