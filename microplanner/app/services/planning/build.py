"""Build the plan from the confirmed rows and the matched places (docs/database.md, Ch 7 and 8).

Can run again after the mapping, the files or the places changed: places keep their ids, and what the user
set stays. All of it is one transaction, so nobody ever sees half a plan.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Mapping
from copy import copy
from typing import Any

from sqlalchemy import Text, case, delete, func, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    BoundaryMatch,
    Location,
    LocationLevel,
    Microplan,
    MicroplanStatus,
    PlanAssumption,
    PointSource,
    RowStatus,
    SheetRow,
    SheetStatus,
)
from app.core.errors import ConflictError
from app.domain.actor import Actor
from app.services.boundary_matching.names import HEALTH_AREA
from app.services.boundary_matching.queries import matches_in_use, places_view
from app.services.buildings.load import refresh_buildings
from app.services.buildings.switch import switch_on_by_itself
from app.services.calculation.numbers import Values, new_value
from app.services.history.change_log import record
from app.services.integrity.source import load_source
from app.services.integrity.subtotals import report_subtotals
from app.services.mapping.sheets import active_sheets, columns_by_sheet, fields_by_letter, plan_profile
from app.services.master_data import plan_master_data
from app.services.microplans.commands import change_status, lock_microplan
from app.services.outside_data.compare import Outside, refresh_values
from app.services.planning.area_types import update_area_types
from app.services.planning.fields import PlanFields
from app.services.planning.issues import check_numbers, check_tree, report_lost_changes, report_lost_numbers
from app.services.planning.queries import BUILD, plan_view
from app.services.planning.rates import RateBook, add_missing_rates, rate_rows
from app.services.planning.store import Numbers, as_table, load_values, one_of, save_changes, write_rows
from app.services.planning.tree import FileCell, FileRow, Match, MatchKey, Place, Tree, build_tree


def build_plan(session: Session, microplan_id: str, actor: Actor, *, outside: Outside | None = None) -> None:
    """``outside``: what to compare the plan with, from :func:`.outside_data.commands.collect`."""
    plan = lock_microplan(session, microplan_id)
    if plan.status is MicroplanStatus.ISSUE_REVIEW:
        raise ConflictError("the plan is built; reopen it to build it again")
    if plan.status is not MicroplanStatus.MAPPING_REVIEW:
        raise ConflictError(f"the plan can only be built during mapping_review; it is {plan.status.value}")
    if not places_view(session, plan, limit=1).ready:
        raise ConflictError("confirm the mapping and decide every place first")
    change_status(session, plan.id, MicroplanStatus.ENGINE_RUNNING, actor)

    fields = PlanFields(plan_profile(session, plan))
    add_missing_rates(session, plan.id, fields.profile, plan_master_data(session, plan))
    outside = outside or Outside()
    switch_on_by_itself(session, plan, outside.roofs)  # before the rates are read: it brings its own
    known, before = _known_places(session, plan.id), load_values(session, plan.id)
    tree = build_tree(
        _file_rows(session, plan.id),
        _matches(session, plan.id),
        fields,
        root=_root(plan),
        known=known,
    )
    gone = [p for p in known if p.id not in tree.places]
    # What was set for a place the user added is reported with that place.
    lost = _lost_numbers(session, plan.id, [p for p in gone if not p.added_by], before)

    _save_places(session, plan.id, tree)
    numbers = _facts(tree, before, fields)
    rates = RateBook.load(session, plan.id)
    numbers.calculate(fields, rates)
    kept = {place_id: values for place_id, values in before.items() if place_id in tree.places}
    save_changes(session, plan.id, kept, numbers.values)
    _delete_places(session, gone)
    built = record(
        session,
        plan.id,
        Actor.system(),
        BUILD,
        target_table="location",
        after=f"{len(tree.places)} places, {sum(len(v) for v in numbers.values.values())} values",
        payload={
            "places": dict(Counter(p.level.value for p in tree.places.values())),
            "totals": {total.field: total.value for total in plan_view(session, plan).totals},
            "places_removed": len(gone),
            "user_numbers_lost": len(lost),
            "user_changes_lost": len(tree.lost_places) + len(tree.lost_moves),
            "requested_by": actor.id,
        },
    )
    check_tree(session, plan.id, tree)
    report_subtotals(session, plan.id, load_source(session, plan.id))
    refresh_values(session, plan, outside)
    refresh_buildings(session, plan, outside.roofs)
    update_area_types(session, plan, fields, grid=outside.grid, after_seq=built.seq)
    check_numbers(session, plan.id, fields, rates)
    report_lost_numbers(session, plan.id, lost)
    report_lost_changes(session, plan.id, _lost_changes(tree, known, before))
    change_status(session, plan.id, MicroplanStatus.ISSUE_REVIEW, Actor.system())


# ---------------------------------------------------------------- read
_AXES = (func.ST_Y, func.ST_X)  # latitude, longitude


def _root(plan: Microplan) -> tuple[LocationLevel, str, str]:
    """A plan can be about one health area only; then that is the top of the tree."""
    is_area = (plan.level_map or {}).get(HEALTH_AREA) == plan.boundary_type
    level = LocationLevel.HEALTH_AREA if is_area else LocationLevel.DISTRICT
    return level, plan.boundary_name, plan.boundary_code


def _file_rows(session: Session, microplan_id: str) -> list[FileRow]:
    """The kept rows in the order of the files: upload, tab, row."""
    sheets = [s.id for s in active_sheets(session, microplan_id) if s.status is SheetStatus.USED]
    columns = columns_by_sheet(session, sheets)
    letters = {
        sheet: {field: letter for letter, field in fields_by_letter(columns[sheet]).items()}
        for sheet in sheets
    }
    stmt = (
        select(SheetRow.file_sheet_id, SheetRow.id, SheetRow.clean_values, SheetRow.filled_down)
        .where(SheetRow.file_sheet_id.in_(sheets), SheetRow.status == RowStatus.KEPT)
        .order_by(SheetRow.row_number)
    )
    rows: dict[str, list[FileRow]] = {sheet: [] for sheet in sheets}
    for sheet, row_id, values, filled_down in session.execute(stmt):
        rows[sheet].append(FileRow(row_id, sheet, letters[sheet], values or {}, filled_down or {}))
    return [row for sheet in sheets for row in rows[sheet]]


def _matches(session: Session, microplan_id: str) -> dict[MatchKey, Match]:
    found: list[BoundaryMatch] = list(session.scalars(matches_in_use(microplan_id)))
    return {(m.level, m.parent_match_id, m.name_in_file): Match(m.id, m.boundary_code) for m in found}


def _known_places(session: Session, microplan_id: str) -> list[Place]:
    """In file order, so that two villages with one name stay apart as well as possible."""
    stmt = (
        select(
            Location.id,
            Location.level,
            Location.name,
            Location.parent_id,
            Location.served_by_id,
            Location.boundary_code,
            Location.boundary_match_id,
            Location.sheet_row_id,
            Location.added_by,
            Location.moved_by,
            Location.point_source,
            Location.located_in_id,
            Location.is_temporary,
            # A position from the golden set is not of the file or the user: it is looked up again.
            *(
                case((Location.point_source != PointSource.GOLDEN_SET, axis(Location.point)))
                for axis in _AXES
            ),
        )
        .outerjoin(SheetRow, Location.sheet_row_id == SheetRow.id)
        .where(Location.microplan_id == microplan_id)
        .order_by(SheetRow.file_sheet_id, SheetRow.row_number, Location.id)
    )
    return [
        Place(
            *row[:8],
            added_by=row[8],
            moved_by=row[9],
            point_source=row[10],
            located_in_id=row[11],
            is_temporary=row[12],
            point=None if row[13] is None else (row[13], row[14]),
        )
        for row in session.execute(stmt)
    ]


# ---------------------------------------------------------------- the numbers
def _facts(tree: Tree, before: Mapping[str, Values], fields: PlanFields) -> Numbers:
    """What the files say, on top of what the user set earlier."""
    numbers = Numbers()
    for place in tree.places.values():
        if place.level is LocationLevel.SITE:
            numbers.add_site(place.id, place.parent_id)
        elif place.served_by_id is not None:
            numbers.add_village(place.id, place.parent_id, place.served_by_id)
        else:
            continue
        values = numbers.values[place.id]
        # Copies: ``before`` is compared with the result to find out what to write.
        values |= {
            n: copy(v)
            for n, v in before.get(place.id, {}).items()
            if v.user_value is not None or v.updated_by
        }
        set_facts(values, tree.cells.get(place.id, {}), place.level, fields)
    return numbers


def set_facts(
    values: Values, cells: Mapping[str, FileCell], level: LocationLevel, fields: PlanFields
) -> None:
    """The values of a place that are not calculated: from its cells, else the defaults of the template."""
    calculated = {f.output for f in fields.formulas(level)}
    for name, column in fields.from_file(level).items():
        cell = cells.get(name)
        if cell is None and name not in values and column.default is None:
            continue
        value = new_value(values, name, fields.unit(name))
        if cell is not None:
            value.set_file(cell.value, cell.row_id, cell.column, cell.copied_from, has_code=cell.has_code)
        else:
            value.set_file(None, None, None, None, has_code=True)
        if name in calculated:
            continue  # its formula decides
        if value.formula is not None:
            continue  # found from outside data (the area type): :mod:`.area_types` decides it again
        usable = cell is not None and cell.has_code
        value.set_computed(None if usable else column.default, None)
        if value.final_value is None:
            del values[name]


def _lost_numbers(
    session: Session, microplan_id: str, gone: list[Place], before: Mapping[str, Values]
) -> list[dict[str, Any]]:
    names = {p.id: p.name for p in gone}
    lost = [
        {
            "location_id": place.id,
            "place": place.name,
            "field": v.field,
            "value": v.final_value,
            "reason": v.user_reason,
        }
        for place in gone
        for v in before.get(place.id, {}).values()
        if v.updated_by
    ]
    rates: list[PlanAssumption] = rate_rows(session, microplan_id) if gone else []
    lost += [
        {
            "location_id": r.location_id,
            "place": names[r.location_id],
            "field": r.key,
            "value": r.value,
            "reason": r.note,
        }
        for r in rates
        if r.location_id in names
    ]
    return lost


def _lost_changes(tree: Tree, known: list[Place], before: Mapping[str, Values]) -> list[dict[str, Any]]:
    names: dict[str | None, str] = {}
    names.update((p.id, p.name) for p in known)
    added = [
        {
            "change": "added",
            "level": p.level.value,
            "place": p.name,
            "health_area": names.get(p.parent_id),
            "site": names.get(p.served_by_id),
            "values": {v.field: v.final_value for v in before.get(p.id, {}).values() if v.updated_by},
        }
        for p in tree.lost_places
    ]
    moved = [
        {"change": "moved", "location_id": p.id, "place": p.name, "site": names.get(p.served_by_id)}
        for p in tree.lost_moves
    ]
    return added + moved


# ---------------------------------------------------------------- write
_LEVELS = (LocationLevel.DISTRICT, LocationLevel.HEALTH_AREA, LocationLevel.SITE, LocationLevel.SETTLEMENT)


def _save_places(session: Session, microplan_id: str, tree: Tree) -> None:
    insert = pg_insert(Location)
    stmt = insert.on_conflict_do_update(
        index_elements=[Location.id],
        set_={
            c: insert.excluded[c]
            for c in (
                "name",
                "parent_id",
                "served_by_id",
                "boundary_code",
                "boundary_match_id",
                "sheet_row_id",
                "point",
                "point_source",
                "added_by",
                "moved_by",
                "is_temporary",
            )
        },
    )
    order = {level: n for n, level in enumerate(_LEVELS)}
    # The root first, also when it is a health area itself.
    places = sorted(tree.places.values(), key=lambda p: (p.parent_id is not None, order[p.level]))
    write_rows(session, stmt, (_place_row(microplan_id, p) for p in places))
    # Now the villages exist. Also for sites whose village is gone, before that one is deleted.
    sites = [p for p in tree.places.values() if p.level is LocationLevel.SITE]
    stands = as_table(
        site=(Text(), [p.id for p in sites]), village=(Text(), [p.located_in_id for p in sites])
    )
    session.execute(
        update(Location)
        .where(Location.id == stands.c.site)
        .values(located_in_id=stands.c.village)
        .execution_options(synchronize_session=False)
    )


def _place_row(microplan_id: str, place: Place) -> dict[str, Any]:
    return {
        "id": place.id,
        "microplan_id": microplan_id,
        "level": place.level,
        "name": place.name,
        "parent_id": place.parent_id,
        "served_by_id": place.served_by_id,
        "boundary_code": place.boundary_code,
        "boundary_match_id": place.boundary_match_id,
        "sheet_row_id": place.sheet_row_id,
        "point": f"SRID=4326;POINT({place.point[1]} {place.point[0]})" if place.point else None,
        "point_source": place.point_source if place.point else None,
        "added_by": place.added_by,
        "moved_by": place.moved_by,
        "is_temporary": place.is_temporary,
    }


def _delete_places(session: Session, gone: list[Place]) -> None:
    """One statement, because places point to each other."""
    if gone:
        stmt = delete(Location).where(Location.id == one_of(p.id for p in gone))
        session.execute(stmt.execution_options(synchronize_session=False))
