"""The sheets of a plan while they are being mapped: which ones count, their rows, and what is still open.

"Active" sheets belong to a file that is in use: it could be opened and was not replaced. Only these may
feed the plan; later layers read them through :func:`active_sheets` too.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from collections.abc import Collection, Iterable, Mapping
from itertools import batched

from sqlalchemy import select, update
from sqlalchemy.orm import Session, aliased

from app.adapters.db.models import (
    NOT_A_FIELD,
    CampaignTemplate,
    ColumnMapping,
    DataSource,
    FileSheet,
    FileStatus,
    Microplan,
    MicroplanStatus,
    RowStatus,
    SheetRow,
    SheetStatus,
    UploadedFile,
    ValueMapping,
)
from app.core.errors import ConflictError
from app.domain.profile import Profile
from app.services.mapping.clean_rows import CleanRow, CodeOf, clean_rows
from app.services.mapping.issues import check_plan, check_sheet, close_sheet_issues
from app.services.mapping.matching import GridRow, missing_required
from app.services.microplans.commands import lock_microplan
from app.services.templates.sync import get_template, template_profile
from app.services.upload.queries import get_sheet

ValueKey = tuple[str, str]  # (category field, value as in value_mapping.raw_value)
UPDATE_BATCH = 2000


# ---------------------------------------------------------------- plan and sheets
def plan_profile(session: Session, plan: Microplan) -> Profile:
    """The template version the plan was created with, not the newest one."""
    template: CampaignTemplate = get_template(session, plan.campaign_template_id)
    return template_profile(template)


def lock_for_mapping(session: Session, microplan_id: str) -> Microplan:
    plan = lock_microplan(session, microplan_id)
    check_mapping_open(plan)
    return plan


def check_mapping_open(plan: Microplan) -> None:
    if plan.data_source is DataSource.COLLECT:
        raise ConflictError("the data of this plan comes from its form, so there is nothing to map")
    if plan.status is not MicroplanStatus.MAPPING_REVIEW:
        raise ConflictError(f"the mapping and the places cannot change while the plan is {plan.status.value}")


def active_sheets(session: Session, microplan_id: str) -> list[FileSheet]:
    """In upload order, then tab order."""
    newer = aliased(UploadedFile)
    replaced = select(newer.id).where(
        newer.replaces_file_id == UploadedFile.id, newer.status == FileStatus.OPENED
    )
    stmt = (
        select(FileSheet)
        .join(UploadedFile, FileSheet.uploaded_file_id == UploadedFile.id)
        .where(
            FileSheet.microplan_id == microplan_id,
            UploadedFile.status == FileStatus.OPENED,
            ~replaced.exists(),
        )
        .order_by(UploadedFile.created_at, UploadedFile.id, FileSheet.sheet_index)
    )
    return list(session.scalars(stmt))


def mapping_ready(sheets: Collection[FileSheet]) -> bool:
    """At least one sheet is in use and none is waiting for the user."""
    statuses = {s.status for s in sheets}
    return SheetStatus.USED in statuses and SheetStatus.PENDING not in statuses


def get_active_sheet(session: Session, microplan_id: str, sheet_id: str) -> FileSheet:
    sheet = get_sheet(session, microplan_id, sheet_id)
    if sheet.id not in {s.id for s in active_sheets(session, microplan_id)}:
        raise ConflictError("this sheet belongs to a file that was replaced; use the new file")
    return sheet


def columns_by_sheet(session: Session, sheet_ids: Collection[str]) -> dict[str, list[ColumnMapping]]:
    """In sheet order: A, B ... Z, AA."""
    result: dict[str, list[ColumnMapping]] = defaultdict(list)
    for column in session.scalars(select(ColumnMapping).where(ColumnMapping.file_sheet_id.in_(sheet_ids))):
        result[column.file_sheet_id].append(column)
    for columns in result.values():
        columns.sort(key=lambda c: (len(c.column_letter), c.column_letter))
    return result


def fields_by_letter(columns: Iterable[ColumnMapping]) -> dict[str, str]:
    """Only the columns that feed a template field."""
    return {c.column_letter: c.field for c in columns if c.field not in NOT_A_FIELD}


def load_rows(session: Session, sheet_id: str) -> list[GridRow]:
    stmt = (
        select(SheetRow.row_number, SheetRow.raw_cells)
        .where(SheetRow.file_sheet_id == sheet_id)
        .order_by(SheetRow.row_number)
    )
    return [GridRow(number, cells) for number, cells in session.execute(stmt)]


# ---------------------------------------------------------------- clean rows (moment B)
def value_rows(session: Session, microplan_id: str) -> dict[ValueKey, ValueMapping]:
    stmt = select(ValueMapping).where(ValueMapping.microplan_id == microplan_id)
    return {(v.field, v.raw_value): v for v in session.scalars(stmt)}


def codes_from(values: Mapping[ValueKey, ValueMapping]) -> CodeOf:
    def code_of(field: str, raw_value: str) -> str | None:
        value = values.get((field, raw_value))
        return value.code if value else None

    return code_of


def compute_rows(
    session: Session,
    sheet: FileSheet,
    columns: Iterable[ColumnMapping],
    profile: Profile,
    values: Mapping[ValueKey, ValueMapping],
) -> list[CleanRow]:
    if sheet.header_row_number is None:
        return []
    rows = load_rows(session, sheet.id)
    return clean_rows(rows, sheet.header_row_number, fields_by_letter(columns), profile, codes_from(values))


def usage_of(rows: Iterable[CleanRow]) -> Counter[ValueKey]:
    """How many kept rows use each category value, filled-down ones included."""
    return Counter(item for row in rows if row.kept for item in row.categories.items())


def save_clean_rows(session: Session, sheet: FileSheet, rows: list[CleanRow], profile: Profile) -> None:
    """Moment B: the sheet is in use from now on."""
    changes = [
        {
            "id": f"{sheet.id}:{row.number}",
            "status": row.status,
            "skip_reason": row.skip_reason,
            "clean_values": row.values if row.kept else None,
            "filled_down": row.filled_down or None,
        }
        for row in rows
    ]
    for batch in batched(changes, UPDATE_BATCH):
        session.execute(update(SheetRow), list(batch))
    sheet.status = SheetStatus.USED
    sheet.ignore_reason = None
    sheet.rows_kept = sum(row.kept for row in rows)
    sheet.rows_skipped = len(rows) - sheet.rows_kept
    session.flush()
    check_sheet(session, sheet, rows, profile)


def reset_sheet(session: Session, sheet: FileSheet, status: SheetStatus, reason: str | None = None) -> None:
    """Take a sheet out of use: back to ``pending`` or ``ignored``. Its raw rows and mapping stay."""
    if sheet.status is SheetStatus.USED:
        session.execute(
            update(SheetRow)
            .where(SheetRow.file_sheet_id == sheet.id)
            .values(status=RowStatus.PENDING, skip_reason=None, clean_values=None, filled_down=None)
            .execution_options(synchronize_session=False)
        )
        close_sheet_issues(session, sheet)
    sheet.status = status
    sheet.ignore_reason = reason
    sheet.rows_kept = sheet.rows_skipped = None
    session.flush()


# ---------------------------------------------------------------- what is still open
def refresh_plan(session: Session, plan: Microplan, profile: Profile) -> dict[str, Counter[ValueKey]]:
    """Recount the values over all sheets that are not ignored, and redo the checks that span sheets.

    Returns the values each sheet uses.
    """
    values = value_rows(session, plan.id)
    sheets = active_sheets(session, plan.id)
    columns = columns_by_sheet(session, [s.id for s in sheets])
    usage = {
        sheet.id: usage_of(compute_rows(session, sheet, columns[sheet.id], profile, values))
        for sheet in sheets
        if sheet.status is not SheetStatus.IGNORED and sheet.id in columns
    }
    total: Counter[ValueKey] = sum(usage.values(), Counter())
    for key, value in values.items():
        value.row_count = total[key]
    session.flush()
    check_plan(session, plan.id, sheets, list(values.values()))
    return usage


def open_points(
    sheet: FileSheet,
    columns: list[ColumnMapping],
    profile: Profile,
    used_values: Iterable[ValueKey],
    values: Mapping[ValueKey, ValueMapping],
) -> list[str]:
    """What the user still has to do before this sheet can be confirmed (Ch 4.7)."""
    if not columns:
        return ["The sheet has not been mapped yet"]
    points = [f"No column for {f}" for f in missing_required((c.field for c in columns), profile)]
    points += [
        f'Column {c.column_letter} ("{c.header_text or ""}" -> {c.field}) is not confirmed'
        for c in columns
        if not c.is_confirmed and c.field != "unmapped"
    ]
    for field, raw_value in sorted(used_values):
        value = values.get((field, raw_value))
        if value is None:
            points.append(f'{field} "{raw_value}" has not been mapped yet; run the mapping again')
        elif not value.is_confirmed:
            points.append(f'{field} "{raw_value}" is not confirmed')
    return points
