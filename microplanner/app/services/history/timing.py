"""How long a plan took, read from its history (docs/database.md, Ch 12.4). Nothing is stored for it."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import cast, func, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Session

from app.adapters.db.models import ChangeLog, MicroplanStatus

STARTS = ("receive_files", "set_collection")  # the commands that bring the first numbers, or ask for them


@dataclass(frozen=True)
class Timing:
    started_at: datetime | None
    final_at: datetime | None  # the first time; a later version is another piece of work

    @property
    def minutes(self) -> int | None:
        if self.started_at is None or self.final_at is None:
            return None
        return round((self.final_at - self.started_at).total_seconds() / 60)


def plan_timing(session: Session, microplan_id: str) -> Timing:
    first = select(func.min(ChangeLog.at)).where(ChangeLog.microplan_id == microplan_id)
    return Timing(
        started_at=session.scalar(first.where(ChangeLog.command.in_(STARTS))),
        final_at=session.scalar(
            first.where(
                ChangeLog.command == "change_status",
                ChangeLog.after == cast(MicroplanStatus.FINAL.value, JSONB),
            )
        ),
    )
