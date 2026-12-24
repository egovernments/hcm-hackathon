"""Scenarios: named sets of figures, kept so the planner can compare them and pick one later.

See docs/database.md, Ch 9.12.

A scenario holds only its figures. What they give is worked out again with ``POST /try`` whenever it is opened
or compared, so it can't go stale when the plan changes. Applying one is an ordinary change of rates
(:func:`.try_out.apply_changes`): every figure logged with the reason, one recalculation.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.adapters.db.models import Microplan, Scenario
from app.core.errors import ConflictError, InvalidInputError, NotFoundError
from app.domain.actor import Actor
from app.services.history.change_log import record
from app.services.microplans.commands import lock_microplan
from app.services.planning.commands import check_rate_changes, lock_for_review
from app.services.planning.rates import RateChange
from app.services.planning.story import TotalChange
from app.services.planning.try_out import apply_changes

MAX_SCENARIOS = 10  # per plan: enough to compare, few enough to read


def list_scenarios(session: Session, microplan_id: str) -> list[Scenario]:
    stmt = (
        select(Scenario)
        .where(Scenario.microplan_id == microplan_id)
        .order_by(Scenario.created_at, Scenario.name)
    )
    return list(session.scalars(stmt))


def save_scenario(
    session: Session, microplan_id: str, actor: Actor, *, name: str, changes: Sequence[RateChange]
) -> Scenario:
    """A new scenario, or new figures for the one of this name (it is then no longer applied)."""
    plan = lock_for_review(session, microplan_id)
    clean = " ".join(name.split())
    if not clean:
        raise InvalidInputError("a scenario needs a name")
    if not changes:
        raise InvalidInputError("a scenario needs at least one figure")
    check_rate_changes(session, plan.id, changes)
    figures = [as_json(c) for c in changes]
    row = session.scalar(select(Scenario).where(Scenario.microplan_id == plan.id, Scenario.name == clean))
    before = None if row is None else row.changes
    if row is None:
        if _count(session, plan.id) >= MAX_SCENARIOS:
            raise ConflictError(f"a plan keeps at most {MAX_SCENARIOS} scenarios: delete one first")
        row = Scenario(microplan_id=plan.id, name=clean, changes=figures, created_by=actor.id)
        session.add(row)
    else:
        row.changes, row.applied_by, row.applied_at = figures, None, None
    session.flush()
    record(
        session,
        plan.id,
        actor,
        "save_scenario",
        target_table="scenario",
        target_id=row.id,
        field="changes",
        before=before,
        after=figures,
        payload={"name": clean},
    )
    return row


def delete_scenario(session: Session, microplan_id: str, actor: Actor, scenario_id: str) -> None:
    """Also of a final plan: it changes nothing in the plan."""
    plan = lock_microplan(session, microplan_id)
    row = get_scenario(session, plan.id, scenario_id)
    record(
        session,
        plan.id,
        actor,
        "delete_scenario",
        target_table="scenario",
        target_id=row.id,
        before=row.changes,
        payload={"name": row.name},
    )
    session.delete(row)
    session.flush()


def apply_scenario(
    session: Session, plan: Microplan, actor: Actor, scenario_id: str, *, reason: str
) -> list[TotalChange]:
    """Its figures become the plan's, with the reason. The totals before and after, as `/try` gave them."""
    row = get_scenario(session, plan.id, scenario_id)
    totals = apply_changes(session, plan, actor, [as_change(c) for c in row.changes], reason=reason)
    row.applied_by, row.applied_at = actor.id, datetime.now(UTC)
    session.flush()
    record(
        session,
        plan.id,
        actor,
        "apply_scenario",
        target_table="scenario",
        target_id=row.id,
        reason=reason,
        payload={"name": row.name},
    )
    return totals


def get_scenario(session: Session, microplan_id: str, scenario_id: str) -> Scenario:
    row = session.get(Scenario, scenario_id)
    if row is None or row.microplan_id != microplan_id:
        raise NotFoundError(f"scenario {scenario_id!r} not found")
    return row


def as_json(change: RateChange) -> dict[str, Any]:
    return {"key": change.key, "location_id": change.location_id, "value": change.value}


def as_change(figure: dict[str, Any]) -> RateChange:
    return RateChange(figure["key"], figure.get("location_id"), figure.get("value"))


def _count(session: Session, microplan_id: str) -> int:
    return session.scalar(select(func.count()).where(Scenario.microplan_id == microplan_id)) or 0
