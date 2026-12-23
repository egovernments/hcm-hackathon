"""What the mapping screen shows (docs/database.md, Ch 4 and 5)."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from sqlalchemy.orm import Session

from app.adapters.db.models import (
    NOT_A_FIELD,
    ColumnMapping,
    FileSheet,
    Microplan,
    SheetRow,
    SheetStatus,
    ValueMapping,
)
from app.core.config import Settings
from app.domain.profile import ColumnDef
from app.services.mapping.matching import HEADER_SCAN_ROWS, GridRow, missing_required
from app.services.mapping.personal_data import without_personal_cells
from app.services.mapping.sheets import (
    active_sheets,
    columns_by_sheet,
    compute_rows,
    mapping_ready,
    open_points,
    plan_profile,
    usage_of,
    value_rows,
)
from app.services.upload.queries import list_rows


@dataclass(frozen=True)
class SheetMappingView:
    sheet: FileSheet
    columns: list[ColumnMapping]
    missing_required: list[str]
    # Fields that several columns seem to mean, by letter: the user picks one.
    competing_columns: dict[str, list[str]]
    open_points: list[str]  # what to do before the sheet can be confirmed


@dataclass(frozen=True)
class MappingView:
    ready: bool  # at least one sheet in use, and none waiting
    sheets: list[SheetMappingView]
    values: list[ValueMapping]
    fields: dict[str, ColumnDef]  # what a column can be mapped to, with the codes of category fields


def mapping_view(session: Session, plan: Microplan, *, auto_accept: float) -> MappingView:
    """Sheets of replaced files are left out."""
    profile = plan_profile(session, plan)
    values = value_rows(session, plan.id)
    sheets = active_sheets(session, plan.id)
    columns = columns_by_sheet(session, [s.id for s in sheets])
    views = []
    for sheet in sheets:
        own = columns[sheet.id]
        points: list[str] = []
        if sheet.status is SheetStatus.PENDING:
            used = usage_of(compute_rows(session, sheet, own, profile, values))
            points = open_points(sheet, own, profile, used, values)
        views.append(
            SheetMappingView(
                sheet=sheet,
                columns=own,
                missing_required=missing_required((c.field for c in own), profile) if own else [],
                competing_columns=_competing(own, auto_accept),
                open_points=points,
            )
        )
    return MappingView(
        ready=mapping_ready(sheets),
        sheets=views,
        values=sorted(
            (v for v in values.values() if v.row_count), key=lambda v: (v.field, -v.row_count, v.raw_value)
        ),
        fields={key: column for key, column in profile.columns.items() if column.type != "drop"},
    )


def _competing(columns: list[ColumnMapping], auto_accept: float) -> dict[str, list[str]]:
    claims: dict[str, set[str]] = defaultdict(set)
    for c in columns:
        sure = c.rule_field if (c.rule_score or 0) >= auto_accept else None
        for f in {c.field, c.ai_field, sure} - {None, *NOT_A_FIELD}:
            assert f is not None
            claims[f].add(c.column_letter)
    return {f: sorted(x, key=lambda s: (len(s), s)) for f, x in sorted(claims.items()) if len(x) > 1}


def shown_cells(
    session: Session, settings: Settings, plan: Microplan, sheet: FileSheet, rows: Sequence[SheetRow]
) -> dict[str, dict[str, Any]]:
    """Row id -> the cells that may be shown. The mapping has removed the personal ones; before it, and
    when it found no header, they are still stored and are left out here."""
    if sheet.header_row_number is not None:
        return {r.id: r.raw_cells for r in rows}
    shown = without_personal_cells(
        [GridRow(r.row_number, r.raw_cells) for r in list_rows(session, sheet.id, limit=HEADER_SCAN_ROWS)],
        [GridRow(r.row_number, r.raw_cells) for r in rows],
        plan_profile(session, plan),
        auto_accept=settings.column_auto_accept,
    )
    return {r.id: dict(grid.cells) for r, grid in zip(rows, shown, strict=True)}
