"""Check a plan against buildings, or stop doing so (docs/database.md, Ch 10.9)."""

from __future__ import annotations

from sqlalchemy.orm import Session

from app.adapters.db.models import Microplan, ReferenceSource
from app.adapters.geo import RoofSource
from app.core.errors import ConflictError
from app.domain.actor import Actor
from app.services.buildings.load import add_building_rates, is_switched_on
from app.services.history.change_log import record
from app.services.outside_data.commands import lock_for_data, look_at_buildings_again


def switch_on(session: Session, microplan_id: str, actor: Actor, roofs: RoofSource | None) -> None:
    """During the review they are read at once, otherwise by the next build. Again = read them again."""
    if roofs is None:
        raise ConflictError("this server has no file with buildings (MP_BUILDINGS_FILE)")
    plan = lock_for_data(session, microplan_id)
    if not is_switched_on(plan):
        _set(session, plan, actor, [*plan.reference_sources, ReferenceSource.BUILDINGS.value])
    add_building_rates(session, plan.id)
    look_at_buildings_again(session, plan, roofs)


def switch_off(session: Session, microplan_id: str, actor: Actor) -> None:
    """The issues they raised close by themselves; what a user accepted, and the rates, stay."""
    plan = lock_for_data(session, microplan_id)
    if not is_switched_on(plan):
        raise ConflictError("this plan is not checked against buildings")
    _set(session, plan, actor, [s for s in plan.reference_sources if s != ReferenceSource.BUILDINGS])
    look_at_buildings_again(session, plan, None)


def _set(session: Session, plan: Microplan, actor: Actor, sources: list[str]) -> None:
    before = list(plan.reference_sources)
    plan.reference_sources = sources
    session.flush()
    record(
        session,
        plan.id,
        actor,
        "set_reference_sources",
        target_table="microplan",
        target_id=plan.id,
        field="reference_sources",
        before=before,
        after=sources,
    )
