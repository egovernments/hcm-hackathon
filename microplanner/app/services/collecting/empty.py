"""Villages where nobody lives, says the field: the checks of the plan have to know (Ch 14.8)."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import CollectionAnswer, FileSheet, SheetStatus


def said_empty(session: Session, microplan_id: str) -> set[str]:
    """HCM codes of the villages where nobody lives, according to the answers this plan is made of."""
    stmt = (
        select(CollectionAnswer.answers["empty"])
        .join(FileSheet, FileSheet.uploaded_file_id == CollectionAnswer.uploaded_file_id)
        .where(CollectionAnswer.microplan_id == microplan_id, FileSheet.status == SheetStatus.USED)
        .order_by(CollectionAnswer.collection_area_id, CollectionAnswer.round)
    )
    return {code for codes in session.scalars(stmt) for code in codes}
