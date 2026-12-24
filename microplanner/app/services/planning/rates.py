"""The rates of a plan: copied from its template and master data, then changed by the user (Ch 9)."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from app.adapters.db.models import PlanAssumption, RateSource
from app.domain.master_data import MasterDataDef
from app.domain.profile import Profile
from app.services.calculation.formulas import lookups_used, variables
from app.services.calculation.numbers import SUM
from app.utils.ids import row_id

NO_CATEGORY = "other"  # templates before version 4 have none


def template_rates(profile: Profile, master: MasterDataDef | None = None) -> list[dict[str, Any]]:
    """The plain rates, and every table cell a formula can read: ``vehicle.motorbike.bales_per_trip``.

    From the template, and from the master data, whose figures and tables replace the template's of the same
    name (Ch 9.10).
    """
    from_master = {f.key for f in master.rates} if master else set()
    rates = [
        {
            "key": a["key"],
            "value": a["value"],
            "unit": a.get("unit"),
            "category": a.get("category", NO_CATEGORY),
            "note": a.get("note"),
            "source": RateSource.TEMPLATE,
        }
        for a in profile.assumptions
        if a["key"] not in from_master
    ]
    if master is not None:
        rates += [{**f.model_dump(), "source": RateSource.MASTER_DATA} for f in master.rates]
    tables = {name: (spec, RateSource.TEMPLATE) for name, spec in profile.lookups.items()}
    if master is not None:
        tables |= {name: (spec, RateSource.MASTER_DATA) for name, spec in master.as_lookups().items()}
    cells = set().union(*(lookups_used(f.expression) for f in profile.formulas))
    for table, column in sorted(cells):
        if table not in tables:
            continue  # missing_figures() says so when the plan is created
        spec, source = tables[table]
        index = spec["columns"].index(column)
        rates += [
            {
                "key": f"{table}.{row}.{column}",
                "value": numbers[index],
                "unit": spec.get("units", {}).get(column),
                "category": spec.get("category", NO_CATEGORY),
                "note": None,
                "source": source,
            }
            for row, numbers in spec["rows"].items()
        ]
    return rates


def missing_figures(profile: Profile, master: MasterDataDef | None) -> list[str]:
    """Rates and tables the template's formulas read, but neither the template nor the master data has."""
    known = {a["key"] for a in profile.assumptions} | ({f.key for f in master.rates} if master else set())
    known |= set(profile.columns) | {f.output for f in profile.formulas}
    tables = set(profile.lookups) | (set(master.tables) if master else set())
    missing = set()
    for formula in profile.formulas:
        missing |= {v for v in variables(formula.expression) if v not in known and not v.startswith(SUM)}
        missing |= {f"table {t}" for t, _ in lookups_used(formula.expression) if t not in tables}
    return sorted(missing)


def add_missing_rates(
    session: Session, microplan_id: str, profile: Profile, master: MasterDataDef | None = None
) -> None:
    """Called when a plan is created, and before each build for plans that are older than the rates."""
    add_rates(session, microplan_id, template_rates(profile, master))


def add_rates(session: Session, microplan_id: str, rates: Iterable[dict[str, Any]]) -> None:
    """The ones the plan already has stay as they are."""
    rows = [
        {
            "id": row_id("pa"),
            "microplan_id": microplan_id,
            "default_value": rate["value"],
            "source": RateSource.TEMPLATE,
            "is_confirmed": False,
            **rate,
        }
        for rate in rates
    ]
    if rows:
        stmt = pg_insert(PlanAssumption).on_conflict_do_nothing(constraint="uq_plan_assumption_one_per_place")
        session.execute(stmt.values(rows))


def rate_rows(session: Session, microplan_id: str) -> list[PlanAssumption]:
    """By category and key, the value of the whole plan before those of single places."""
    stmt = (
        select(PlanAssumption)
        .where(PlanAssumption.microplan_id == microplan_id)
        .order_by(
            PlanAssumption.category,
            PlanAssumption.key,
            PlanAssumption.location_id.is_not(None),
            PlanAssumption.location_id,
        )
    )
    return list(session.scalars(stmt, execution_options={"populate_existing": True}))


def find_rate(
    session: Session, microplan_id: str, key: str, location_id: str | None
) -> PlanAssumption | None:
    """The row for exactly this place; None as ``location_id`` is the row of the whole plan."""
    return session.scalar(
        select(PlanAssumption).where(
            PlanAssumption.microplan_id == microplan_id,
            PlanAssumption.key == key,
            PlanAssumption.location_id.is_not_distinct_from(location_id),
        )
    )


@dataclass(frozen=True, slots=True)
class RateChange:
    """A rate's new value, for the whole plan (``location_id`` None) or for one health area.

    ``value`` None: back to where it came from (the default; for a health area: the plan's value).
    """

    key: str
    location_id: str | None
    value: float | None


class RateBook:
    """The rate that counts at a place: its health area's own one, else the plan's."""

    def __init__(self, rows: Iterable[PlanAssumption]) -> None:
        self._of_plan: dict[str, float] = {}
        self._of_area: dict[str, dict[str, float]] = defaultdict(dict)
        for row in rows:
            self._set(row.key, row.location_id, row.value)
        self._merge()

    def with_changes(self, changes: Iterable[RateChange]) -> RateBook:
        """A copy with other values, to try them out: nothing is stored.

        As in :func:`~app.services.planning.commands.set_assumption`, a health area's own rate stays when the
        plan's changes, and None for a health area drops its own. None for the whole plan: the caller passes
        the default instead, which this book does not know.
        """
        book = RateBook(())
        book._of_plan = dict(self._of_plan)
        book._of_area.update((area, dict(own)) for area, own in self._of_area.items())
        for change in changes:
            if change.value is not None:
                book._set(change.key, change.location_id, change.value)
            elif change.location_id is not None:
                book._of_area[change.location_id].pop(change.key, None)
        book._merge()
        return book

    def _set(self, key: str, location_id: str | None, value: float) -> None:
        if location_id is None:
            self._of_plan[key] = value
        else:
            self._of_area[location_id][key] = value

    def _merge(self) -> None:
        self._merged = {area: self._of_plan | own for area, own in self._of_area.items()}

    @classmethod
    def load(cls, session: Session, microplan_id: str) -> RateBook:
        return cls(rate_rows(session, microplan_id))

    def at(self, area_id: str | None) -> dict[str, float]:
        """``area_id``: the parent of a village or site. Do not change the result."""
        return self._merged.get(area_id, self._of_plan) if area_id else self._of_plan
