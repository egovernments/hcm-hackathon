"""The rates of a plan: copied from its template, then changed by the user (docs/database.md, Ch 9)."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from typing import Any

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from app.adapters.db.models import PlanAssumption, RateSource
from app.domain.profile import Profile
from app.services.calculation.formulas import lookups_used
from app.utils.ids import row_id

NO_CATEGORY = "other"  # templates before version 4 have none


def template_rates(profile: Profile) -> list[dict[str, Any]]:
    """The plain rates, and every table cell a formula can read: ``vehicle.motorbike.bales_per_trip``."""
    rates = [
        {
            "key": a["key"],
            "value": a["value"],
            "unit": a.get("unit"),
            "category": a.get("category", NO_CATEGORY),
            "note": a.get("note"),
        }
        for a in profile.assumptions
    ]
    cells = set().union(*(lookups_used(f.expression) for f in profile.formulas))
    for table, column in sorted(cells):
        spec = profile.lookups[table]
        rates += [
            {
                "key": f"{table}.{row}.{column}",
                "value": profile.lookup(table, row, column),
                "unit": spec.get("units", {}).get(column),
                "category": spec.get("category", NO_CATEGORY),
                "note": None,
            }
            for row in spec["rows"]
        ]
    return rates


def add_missing_rates(session: Session, microplan_id: str, profile: Profile) -> None:
    """Called when a plan is created, and before each build for plans that are older than the rates."""
    add_rates(session, microplan_id, template_rates(profile))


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


class RateBook:
    """The rate that counts at a place: its health area's own one, else the plan's."""

    def __init__(self, rows: Iterable[PlanAssumption]) -> None:
        self._of_plan: dict[str, float] = {}
        self._of_area: dict[str, dict[str, float]] = defaultdict(dict)
        for row in rows:
            if row.location_id is None:
                self._of_plan[row.key] = row.value
            else:
                self._of_area[row.location_id][row.key] = row.value
        self._merged = {area: self._of_plan | own for area, own in self._of_area.items()}

    @classmethod
    def load(cls, session: Session, microplan_id: str) -> RateBook:
        return cls(rate_rows(session, microplan_id))

    def at(self, area_id: str | None) -> dict[str, float]:
        """``area_id``: the parent of a village or site. Do not change the result."""
        return self._merged.get(area_id, self._of_plan) if area_id else self._of_plan
