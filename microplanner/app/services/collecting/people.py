"""Who answers for which health area, from an Excel file (docs/database.md, Ch 14.4).

Only the health area and the name are read; the file is not kept (D8).
"""

from __future__ import annotations

from collections.abc import Collection as Many
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import BoundaryMatchStatus, CollectionArea
from app.adapters.file_readers import RawSheet, ReadLimits, UnreadableFileError, read_bytes
from app.adapters.file_readers.base import is_blank
from app.adapters.hcm.boundary import BoundaryNode
from app.core.config import Settings
from app.core.errors import InvalidInputError
from app.domain.actor import Actor
from app.services.boundary_matching.names import HEALTH_AREA, Pool, match_name
from app.services.collecting.collection import Person, lock_collection, set_person
from app.services.export.workbook import to_bytes, write_only_book, write_sheet
from app.services.history.change_log import record
from app.services.upload.limits import check_size
from app.utils.text import words

HEADER = ["Health area", "Code", "Person"]
HEADER_ROWS = 10  # the header is near the top
_COLUMNS = {
    "area": {"health area", "area", "health centre", "health center", "phc"},
    "code": {"code", "health area code", "hcm code"},
    "person": {"person", "name of person", "person name", "responsible", "responsible person", "name"},
}


@dataclass(frozen=True)
class Imported:
    assigned: int
    problems: list[str]  # rows that were not used, and why


def people_workbook(areas: Many[CollectionArea]) -> bytes:
    """The list to fill in, and to upload again."""
    book = write_only_book()
    rows = [[a.boundary_name, a.boundary_code, a.person_name] for a in areas]
    write_sheet(book, "People", [HEADER, *rows])
    return to_bytes(book)


def people_from_file(
    session: Session, settings: Settings, microplan_id: str, actor: Actor, *, file_name: str, data: bytes
) -> Imported:
    """Rows without a person change nothing."""
    check_size(data, settings)
    try:
        sheets = read_bytes("", file_name, data, ReadLimits.from_settings(settings))
    except UnreadableFileError as exc:
        raise InvalidInputError(str(exc)) from exc
    collection = lock_collection(session, microplan_id)
    areas = {
        a.boundary_code: a
        for a in session.scalars(select(CollectionArea).where(CollectionArea.collection_id == collection.id))
    }
    pool = Pool(
        (BoundaryNode(code=a.boundary_code, name=a.boundary_name, level=HEALTH_AREA) for a in areas.values()),
        HEALTH_AREA,
    )
    problems: list[str] = []
    seen: set[str] = set()
    for number, row in _rows(sheets):
        code = _find(row, pool, auto=settings.boundary_auto_match)
        if code is None:
            problems.append(f"Row {number}: this health area is not in the plan")
        elif code in seen:
            problems.append(f"Row {number}: {areas[code].boundary_name} is in the file twice")
        else:
            try:
                set_person(areas[code], Person(str(row["person"])))
                seen.add(code)
            except InvalidInputError as exc:
                problems.append(f"Row {number}: {exc}")
    session.flush()
    record(
        session,
        microplan_id,
        actor,
        "assign_people",
        target_table="collection",
        target_id=collection.id,
        after=f"{len(seen)} people",
        payload={"boundary_codes": sorted(seen), "rows_not_used": len(problems)},
    )
    return Imported(len(seen), problems)


def _rows(sheets: list[RawSheet]) -> list[tuple[int, dict[str, Any]]]:
    """The rows with a person, of the first sheet that has the columns."""
    for sheet in sheets:
        for index, header in enumerate(sheet.rows[:HEADER_ROWS]):
            at = _columns(header)
            if "person" not in at or not at.keys() & {"area", "code"}:
                continue
            found = []
            for number, row in enumerate(sheet.rows[index + 1 :], start=index + 2):
                cells = {column: row[i] if i < len(row) else None for column, i in at.items()}
                if not is_blank(cells["person"]):
                    found.append((number, cells))
            return found
    raise InvalidInputError(f"the file needs a row with these headers: {', '.join(HEADER)}")


def _columns(header: list[Any]) -> dict[str, int]:
    at: dict[str, int] = {}
    for index, cell in enumerate(header):
        for column, spellings in _COLUMNS.items():
            if words(cell) in spellings:
                at.setdefault(column, index)
    return at


def _find(row: dict[str, Any], pool: Pool, *, auto: float) -> str | None:
    code = str(row.get("code") or "").strip()
    if code in pool.nodes:
        return code
    if is_blank(row.get("area")):
        return None
    found = match_name(str(row["area"]), pool, auto=auto, suggest=auto)
    return found.candidates[0].node.code if found.status is BoundaryMatchStatus.MATCHED else None
