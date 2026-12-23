"""Write and read the change history of a plan (docs/database.md, Ch 12).

Rule: every command calls :func:`record` exactly once, inside the same transaction as its change. So a
change without a history row cannot exist, and a failed command leaves neither.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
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
    entry = {
        "target_id": target_id,
        "field": field,
        "before": before,
        "after": after,
        "issue_id": issue_id,
        "reason": reason,
        "payload": payload or {},
    }
    [row] = record_many(session, microplan_id, actor, command, target_table=target_table, entries=[entry])
    return row


def record_many(
    session: Session,
    microplan_id: str,
    actor: Actor,
    command: str,
    *,
    target_table: str,
    entries: Iterable[Mapping[str, Any]],
) -> list[ChangeLog]:
    """One row for each entry (its columns by name), for one command that changes many things."""
    # Lock the plan row, so two commands on the same plan can never get the same seq.
    session.execute(select(Microplan.id).where(Microplan.id == microplan_id).with_for_update())
    last_seq = session.scalar(
        select(func.coalesce(func.max(ChangeLog.seq), 0)).where(ChangeLog.microplan_id == microplan_id)
    )
    rows = [
        ChangeLog(
            microplan_id=microplan_id,
            seq=seq,
            actor_type=actor.type,
            actor_id=actor.id,
            command=command,
            target_table=target_table,
            **entry,
        )
        for seq, entry in enumerate(entries, start=(last_seq or 0) + 1)
    ]
    session.add_all(rows)
    session.flush()
    return rows


def history(session: Session, microplan_id: str) -> list[ChangeLog]:
    """The whole story of a plan, oldest first."""
    stmt = select(ChangeLog).where(ChangeLog.microplan_id == microplan_id).order_by(ChangeLog.seq)
    return list(session.scalars(stmt))
