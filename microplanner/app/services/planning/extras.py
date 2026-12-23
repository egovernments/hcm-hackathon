"""What the user keeps of the files besides the numbers of the plan, such as "Storage" (Ch 4.3).

It is read from the rows of the files each time: it feeds no formula, no check and no total.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Collection
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import EXTRA_INFO, ColumnMapping, Location, SheetRow
from app.services.mapping.personal_data import looks_like_contact

Extras = dict[str, Any]  # the user's name of the column -> what the cell says


def extras_of(
    session: Session, microplan_id: str, location_ids: Collection[str] | None = None
) -> dict[str, Extras]:
    """By village, in the order of the columns. ``location_ids``: only these places.

    A phone number or an e-mail address in such a column stays out (D8).
    """
    stmt = (
        select(Location.id, ColumnMapping.extra_label, SheetRow.raw_cells[ColumnMapping.column_letter])
        .join(SheetRow, Location.sheet_row_id == SheetRow.id)
        .join(ColumnMapping, ColumnMapping.file_sheet_id == SheetRow.file_sheet_id)
        .where(
            Location.microplan_id == microplan_id,
            ColumnMapping.field == EXTRA_INFO,
            SheetRow.raw_cells.has_key(ColumnMapping.column_letter),
        )
        .order_by(ColumnMapping.file_sheet_id, ColumnMapping.id)
    )
    if location_ids is not None:
        stmt = stmt.where(Location.id.in_(location_ids))
    extras: dict[str, Extras] = defaultdict(dict)
    for location_id, label, value in session.execute(stmt):
        if label and not looks_like_contact(value):
            extras[location_id][label] = value
    return extras
