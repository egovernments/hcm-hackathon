"""Write and read the change history of a plan (docs/database.md, Ch 12).

Rule: every command calls :func:`record` exactly once, inside the same transaction as its change. So a
change without a history row cannot exist, and a failed command leaves neither.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.adapters.db.models import ChangeLog, Microplan
from app.domain.actor import Actor


def record(
    session: Session,
    microplan_id: str,
    actor: Actor,
    command: str,
    *,
    target_table: str,
    target_id: str | None = None,
    field: str | None = None,
    before: Any = None,
    after: Any = None,
    issue_id: str | None = None,
    reason: str | None = None,
    payload: dict[str, Any] | None = None,
) -> ChangeLog:
    """Append one row. ``seq`` is the next number for this plan: 1, 2, 3..."""
    # Lock the plan row, so two commands on the same plan can never get the same seq.
    session.execute(select(Microplan.id).where(Microplan.id == microplan_id).with_for_update())
    next_seq = session.scalar(
        select(func.coalesce(func.max(ChangeLog.seq), 0) + 1).where(ChangeLog.microplan_id == microplan_id)
    )
    row = ChangeLog(
        microplan_id=microplan_id,
        seq=next_seq,
        actor_type=actor.type,
        actor_id=actor.id,
        command=command,
        target_table=target_table,
        target_id=target_id,
        field=field,
        before=before,
        after=after,
        issue_id=issue_id,
        reason=reason,
        payload=payload or {},
    )
    session.add(row)
    session.flush()
    return row


def history(session: Session, microplan_id: str) -> list[ChangeLog]:
    """The whole story of a plan, oldest first."""
    stmt = select(ChangeLog).where(ChangeLog.microplan_id == microplan_id).order_by(ChangeLog.seq)
    return list(session.scalars(stmt))
