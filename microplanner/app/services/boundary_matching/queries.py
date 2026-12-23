"""The places the files name, and what the matching screen shows (docs/database.md, Ch 6)."""

from __future__ import annotations

from collections import Counter
from collections.abc import Collection
from dataclasses import dataclass

from sqlalchemy import Select, and_, func, select
from sqlalchemy.orm import Session, aliased

from app.adapters.db.models import (
    BoundaryMatch,
    BoundaryMatchStatus,
    FileSheet,
    Microplan,
    RowStatus,
    SheetRow,
    SheetStatus,
)
from app.services.boundary_matching.names import HEALTH_AREA, SETTLEMENT
from app.services.mapping.sheets import active_sheets, mapping_ready

TO_DECIDE = (BoundaryMatchStatus.SUGGESTED, BoundaryMatchStatus.UNMATCHED)
Place = tuple[str | None, str]  # (health area, village), as written in the files; None: no health area


@dataclass(frozen=True)
class PlaceView:
    match: BoundaryMatch
    parent_name: str | None  # the health area, as written in the file


@dataclass(frozen=True)
class PlacesView:
    ready: bool  # every place of the files is decided
    needs_matching: bool  # the files changed after the last matching (or it never ran)
    level_map: dict[str, str] | None
    counts: dict[str, int]  # by status
    total: int  # places that fit the filter, on all pages
    places: list[PlaceView]


def villages_in_files(session: Session, sheets: Collection[FileSheet]) -> Counter[Place]:
    """Every village of the sheets in use, with its number of kept rows."""
    health_area = SheetRow.clean_values[HEALTH_AREA].astext
    settlement = SheetRow.clean_values[SETTLEMENT].astext
    stmt = (
        select(health_area, settlement, func.count())
        .where(
            SheetRow.file_sheet_id.in_([s.id for s in sheets if s.status is SheetStatus.USED]),
            SheetRow.status == RowStatus.KEPT,
        )
        .group_by(health_area, settlement)
    )
    return Counter({(area, village): n for area, village, n in session.execute(stmt)})


def matches_in_use(microplan_id: str) -> Select[BoundaryMatch]:
    return select(BoundaryMatch).where(
        BoundaryMatch.microplan_id == microplan_id, BoundaryMatch.row_count > 0
    )


def _matched_villages(session: Session, microplan_id: str) -> Counter[Place]:
    parent = aliased(BoundaryMatch)
    stmt = (
        select(parent.name_in_file, BoundaryMatch.name_in_file, BoundaryMatch.row_count)
        .outerjoin(parent, BoundaryMatch.parent_match_id == parent.id)
        .where(
            BoundaryMatch.microplan_id == microplan_id,
            BoundaryMatch.level == SETTLEMENT,
            BoundaryMatch.row_count > 0,
        )
    )
    return Counter({(area, village): n for area, village, n in session.execute(stmt)})


def places_view(
    session: Session, plan: Microplan, *, to_decide_only: bool = False, offset: int = 0, limit: int
) -> PlacesView:
    """Open ones first, and health areas before villages: deciding one often solves its villages."""
    sheets = active_sheets(session, plan.id)
    needs_matching = villages_in_files(session, sheets) != _matched_villages(session, plan.id)
    in_use = matches_in_use(plan.id).subquery()
    by_status = session.execute(select(in_use.c.status, func.count()).group_by(in_use.c.status))
    counts = {BoundaryMatchStatus(status).value: n for status, n in by_status}
    to_decide = sum(counts.get(s.value, 0) for s in TO_DECIDE)

    parent = aliased(BoundaryMatch)
    is_open = BoundaryMatch.status.in_(TO_DECIDE)
    stmt = (
        select(BoundaryMatch, parent.name_in_file)
        .outerjoin(parent, BoundaryMatch.parent_match_id == parent.id)
        .where(and_(BoundaryMatch.microplan_id == plan.id, BoundaryMatch.row_count > 0))
        .order_by(
            is_open.desc(),
            BoundaryMatch.level != HEALTH_AREA,
            parent.name_in_file,
            BoundaryMatch.name_in_file,
            BoundaryMatch.id,
        )
        .offset(offset)
        .limit(limit)
    )
    if to_decide_only:
        stmt = stmt.where(is_open)
    return PlacesView(
        ready=mapping_ready(sheets) and bool(counts) and not needs_matching and not to_decide,
        needs_matching=needs_matching,
        level_map=plan.level_map,
        counts=counts,
        total=to_decide if to_decide_only else sum(counts.values()),
        places=[PlaceView(match, name) for match, name in session.execute(stmt)],
    )
