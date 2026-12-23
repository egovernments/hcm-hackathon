"""Load and save the numbers of a plan in bulk (a plan can have 100,000 of them)."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Collection, Iterable, Sequence
from copy import copy
from dataclasses import dataclass, field, fields
from itertools import batched
from typing import Any

from sqlalchemy import (
    CollectionAggregate,
    ColumnElement,
    Numeric,
    Text,
    any_,
    case,
    cast,
    delete,
    func,
    literal,
    or_,
    select,
)
from sqlalchemy.dialects.postgresql import ARRAY, Insert
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import InstrumentedAttribute, Session
from sqlalchemy.sql.selectable import TableValuedAlias
from sqlalchemy.types import TypeEngine

from app.adapters.db.models import Location, LocationLevel, LocationValue
from app.services.calculation.numbers import PlanValue, Values, calculate, clear_calculated, sums_for
from app.services.planning.fields import PlanFields
from app.services.planning.rates import RateBook

BATCH = 2000
_COLUMNS = [f.name for f in fields(PlanValue)]


def one_of(ids: Iterable[str]) -> CollectionAggregate[Any]:
    """``column == one_of(ids)``: one parameter, however many ids (IN has one for each, 65,535 at most)."""
    return any_(literal(list(ids), ARRAY(Text)))


def as_table(**columns: tuple[TypeEngine[Any], Sequence[Any]]) -> TableValuedAlias:
    """Values as a table of the query: one parameter per column, however many rows."""
    arrays = [literal(values, ARRAY(type_)) for type_, values in columns.values()]
    return func.unnest(*arrays).table_valued(*columns).render_derived()


def write_rows(session: Session, stmt: Insert, rows: Iterable[dict[str, Any]]) -> None:
    """On the connection, not the session: the ORM sends a new INSERT for each other set of empty columns."""
    connection = session.connection()
    for batch in batched(rows, BATCH):
        connection.execute(stmt, list(batch))


def as_number(value: ColumnElement[Any] | InstrumentedAttribute[Any]) -> ColumnElement[Any]:
    """A slot in SQL, empty for texts. The CASE: the database may cast before it filters by field."""
    return case((func.jsonb_typeof(value) == "number", cast(value, Numeric(asdecimal=False))))


@dataclass(frozen=True, slots=True)
class Change:
    location_id: str
    field: str
    before: Any
    after: Any

    def as_json(self) -> dict[str, Any]:
        return {"location": self.location_id, "field": self.field, "before": self.before, "after": self.after}


@dataclass
class Numbers:
    """Sites with all the villages they serve, and the values of both."""

    sites: dict[str, str | None] = field(default_factory=dict)  # site -> its health area
    villages: dict[str, dict[str, str | None]] = field(default_factory=dict)  # site -> village -> area
    values: dict[str, Values] = field(default_factory=dict)  # place -> field -> value

    def add_site(self, site_id: str, area_id: str | None) -> None:
        self.sites[site_id] = area_id
        self.villages.setdefault(site_id, {})
        self.values.setdefault(site_id, {})

    def add_village(self, village_id: str, area_id: str | None, site_id: str) -> None:
        self.villages.setdefault(site_id, {})[village_id] = area_id
        self.values.setdefault(village_id, {})

    def move_village(self, village_id: str, old_site: str, new_site: str) -> None:
        self.villages[new_site][village_id] = self.villages[old_site].pop(village_id)

    def remove_village(self, village_id: str, site_id: str) -> None:
        del self.villages[site_id][village_id], self.values[village_id]

    def calculate(self, plan_fields: PlanFields, rates: RateBook) -> None:
        """Villages first: the numbers of a site are made from those of its villages."""
        of_village = plan_fields.formulas(LocationLevel.SETTLEMENT)
        of_site = plan_fields.formulas(LocationLevel.SITE)
        for site_id, area_id in self.sites.items():
            villages = self.villages[site_id]
            if not villages:
                clear_calculated(self.values[site_id], of_site)
                continue
            for village_id, village_area in villages.items():
                calculate(self.values[village_id], of_village, rates.at(village_area), plan_fields.unit)
            sums = sums_for(of_site, (self.values[v] for v in villages))
            calculate(self.values[site_id], of_site, rates.at(area_id), plan_fields.unit, sums)

    def snapshot(self) -> dict[str, Values]:
        return {place: {name: copy(v) for name, v in values.items()} for place, values in self.values.items()}


def load_numbers(session: Session, microplan_id: str, site_ids: Collection[str] | None = None) -> Numbers:
    """``site_ids``: only these sites and their villages. None: the whole plan."""
    places = select(Location.id, Location.level, Location.parent_id, Location.served_by_id).where(
        Location.microplan_id == microplan_id,
        Location.level.in_([LocationLevel.SITE, LocationLevel.SETTLEMENT]),
    )
    if site_ids is not None:
        places = places.where(or_(Location.id == one_of(site_ids), Location.served_by_id == one_of(site_ids)))
    numbers = Numbers()
    for id_, level, parent_id, served_by_id in session.execute(places):
        if level is LocationLevel.SITE:
            numbers.add_site(id_, parent_id)
        elif served_by_id is not None:  # always, for a village
            numbers.add_village(id_, parent_id, served_by_id)
    numbers.values |= load_values(session, microplan_id, None if site_ids is None else numbers.values)
    return numbers


def load_values(
    session: Session, microplan_id: str, location_ids: Collection[str] | None = None
) -> dict[str, Values]:
    stmt = select(LocationValue.location_id, *(getattr(LocationValue, c) for c in _COLUMNS)).where(
        LocationValue.microplan_id == microplan_id
    )
    if location_ids is not None:
        stmt = stmt.where(LocationValue.location_id == one_of(location_ids))
    found: dict[str, Values] = defaultdict(dict)
    for location_id, *columns in session.execute(stmt):
        value = PlanValue(*columns)
        value.flags = set(value.flags)
        found[location_id][value.field] = value
    return found


def save_changes(
    session: Session, microplan_id: str, before: dict[str, Values], after: dict[str, Values]
) -> list[Change]:
    """Write only what is different. Returns the final values that changed."""
    write, gone, changes = [], [], []
    for location_id in before.keys() | after.keys():
        old, new = before.get(location_id, {}), after.get(location_id, {})
        for name in old.keys() | new.keys():
            was, now = old.get(name), new.get(name)
            if was == now:
                continue
            if now is None:
                gone.append(f"{location_id}:{name}")
            else:
                write.append(as_row(microplan_id, location_id, now))
            finals = was.final_value if was else None, now.final_value if now else None
            if finals[0] != finals[1]:
                changes.append(Change(location_id, name, *finals))
    if gone:
        stmt = delete(LocationValue).where(LocationValue.id == one_of(gone))
        session.execute(stmt.execution_options(synchronize_session=False))
    _write(session, write)
    return sorted(changes, key=lambda c: (c.location_id, c.field))


def as_row(microplan_id: str, location_id: str, value: PlanValue) -> dict[str, Any]:
    row = {name: getattr(value, name) for name in _COLUMNS}
    return row | {
        "id": f"{location_id}:{value.field}",
        "microplan_id": microplan_id,
        "location_id": location_id,
        "flags": sorted(value.flags),
    }


def _write(session: Session, rows: Iterable[dict[str, Any]]) -> None:
    insert = pg_insert(LocationValue)
    updated = {c: insert.excluded[c] for c in _COLUMNS if c != "field"}
    stmt = insert.on_conflict_do_update(index_elements=[LocationValue.id], set_=updated)
    write_rows(session, stmt, rows)
