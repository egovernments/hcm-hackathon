"""What the user decides on the mapping screen (docs/database.md, Ch 4.8 and 5.7).

Every command locks the plan, changes the mapping, brings the clean rows and issues back in line with it,
and writes one row of history.
"""

from __future__ import annotations

from datetime import UTC, datetime

from sqlalchemy.orm import Session

from app.adapters.db.models import (
    EXTRA_INFO,
    NOT_A_FIELD,
    PERSONAL_DATA,
    UNMAPPED,
    ColumnMapping,
    MappingMethod,
    SheetStatus,
    ValueMapping,
)
from app.adapters.storage import FileStore
from app.core.config import Settings
from app.core.errors import ConflictError, InvalidInputError, NotFoundError
from app.domain.actor import Actor
from app.domain.profile import Profile
from app.services.history.change_log import record
from app.services.mapping.matching import looks_personal, misfit
from app.services.mapping.personal_data import remove_cells, restore_cells
from app.services.mapping.sheets import (
    columns_by_sheet,
    compute_rows,
    get_active_sheet,
    load_rows,
    lock_for_mapping,
    open_points,
    plan_profile,
    refresh_plan,
    reset_sheet,
    save_clean_rows,
    usage_of,
    value_rows,
)

IGNORED_BY_USER = "Ignored by the user"


def _tick(row: ColumnMapping | ValueMapping, actor: Actor, *, changed: bool) -> None:
    """Agreeing keeps who proposed it (``method``); choosing something else makes it the user's own."""
    if changed:
        row.method = MappingMethod.USER
    row.is_confirmed = True
    row.confirmed_by = actor.id
    row.confirmed_at = datetime.now(UTC)


def set_column(
    session: Session,
    store: FileStore,
    settings: Settings,
    microplan_id: str,
    sheet_id: str,
    *,
    letter: str,
    field: str,
    label: str | None = None,
    actor: Actor,
) -> None:
    """Tick a column (same ``field``) or give it another meaning.

    A field belongs to one column: the column that had it before becomes ``unmapped``. A change takes a
    confirmed sheet out of use until it is confirmed again. The caller then proposes codes for values that
    are new (:func:`app.services.mapping.propose.propose_values`).

    ``label``: the name of a column that is only kept (``extra_info``). Empty: its name so far, or its header.
    """
    plan = lock_for_mapping(session, microplan_id)
    profile = plan_profile(session, plan)
    sheet = get_active_sheet(session, microplan_id, sheet_id)
    columns = {c.column_letter: c for c in columns_by_sheet(session, [sheet.id])[sheet.id]}
    column = columns.get(letter)
    if column is None:
        raise NotFoundError(f"column {letter} of sheet {sheet_id!r} not found")
    _check_field(field, profile)
    label = _extra_label(column, field, label, auto_accept=settings.column_auto_accept)

    before = column.field
    changed = field != before
    released = None
    if changed:
        if before == PERSONAL_DATA:
            restore_cells(session, store, settings, sheet, [letter])
        if profile.columns.get(field) and profile.columns[field].type == "enum":
            assert sheet.header_row_number is not None  # it has columns, so it has a header
            limit = settings.max_category_values
            rows = load_rows(session, sheet.id)
            if why := misfit(
                rows, sheet.header_row_number, letter, field, profile, max_category_values=limit
            ):
                raise InvalidInputError(why)
        if field not in NOT_A_FIELD:
            released = next((c for c in columns.values() if c.field == field), None)
        if released:
            released.field = UNMAPPED
            _tick(released, actor, changed=True)
            session.flush()  # first free the field, then take it: one column per field
    column.field, column.extra_label = field, label
    if changed and field == PERSONAL_DATA:
        remove_cells(session, sheet, [letter])
    _tick(column, actor, changed=changed)
    session.flush()
    if changed and sheet.status is not SheetStatus.PENDING:
        reset_sheet(session, sheet, SheetStatus.PENDING)
    refresh_plan(session, plan, profile)
    record(
        session,
        microplan_id,
        actor,
        "map_column",
        target_table="column_mapping",
        target_id=column.id,
        field="field",
        before=before,
        after=field,
        payload={
            "header_text": column.header_text,
            "released_column": released.column_letter if released else None,
            "extra_label": label,
        },
    )


def _extra_label(column: ColumnMapping, field: str, label: str | None, *, auto_accept: float) -> str | None:
    """Details of people are never kept, whatever the user calls them (D8)."""
    if field != EXTRA_INFO:
        if label is not None:
            raise InvalidInputError(f"only a column that is {EXTRA_INFO!r} has a label")
        return None
    sure = column.rule_field == PERSONAL_DATA and (column.rule_score or 0) >= auto_accept
    name = " ".join((label or column.extra_label or column.header_text or "").split())
    if sure or looks_personal(name):
        raise InvalidInputError("this column looks like details of people, so it cannot be kept in the plan")
    if not name:
        raise InvalidInputError("give this column a name")
    return name


def _check_field(field: str, profile: Profile) -> None:
    allowed = {key for key, column in profile.columns.items() if column.type != "drop"} | set(NOT_A_FIELD)
    if field not in allowed:
        raise InvalidInputError(f"unknown field {field!r}; choose one of: {', '.join(sorted(allowed))}")


def set_value(session: Session, microplan_id: str, value_id: str, code: str | None, actor: Actor) -> None:
    """Tick a value (same ``code``) or choose another one; None = no allowed code fits. Plan-wide."""
    plan = lock_for_mapping(session, microplan_id)
    profile = plan_profile(session, plan)
    value = session.get(ValueMapping, value_id)
    if value is None or value.microplan_id != microplan_id:
        raise NotFoundError(f"value {value_id!r} not found in microplan {microplan_id!r}")
    allowed = profile.columns[value.field].values
    if code is not None and code not in allowed:
        raise InvalidInputError(f"unknown {value.field} code {code!r}; choose one of: {', '.join(allowed)}")

    before = value.code
    value.code = code
    _tick(value, actor, changed=code != before)
    session.flush()
    usage = refresh_plan(session, plan, profile)
    if code != before:
        using = [sheet_id for sheet_id, used in usage.items() if (value.field, value.raw_value) in used]
        _rebuild(session, microplan_id, using, profile)
    record(
        session,
        microplan_id,
        actor,
        "map_value",
        target_table="value_mapping",
        target_id=value.id,
        field="code",
        before=before,
        after=code,
        payload={"field": value.field, "raw_value": value.raw_value},
    )


def _rebuild(session: Session, microplan_id: str, sheet_ids: list[str], profile: Profile) -> None:
    """Run moment B again for the confirmed sheets among these."""
    values = value_rows(session, microplan_id)
    columns = columns_by_sheet(session, sheet_ids)
    for sheet_id in sheet_ids:
        sheet = get_active_sheet(session, microplan_id, sheet_id)
        if sheet.status is SheetStatus.USED:
            rows = compute_rows(session, sheet, columns[sheet_id], profile, values)
            save_clean_rows(session, sheet, rows, profile)


def confirm_sheet(session: Session, microplan_id: str, sheet_id: str, actor: Actor) -> None:
    """The user has seen the mapping of this sheet: build its clean rows and use it for the plan."""
    plan = lock_for_mapping(session, microplan_id)
    profile = plan_profile(session, plan)
    sheet = get_active_sheet(session, microplan_id, sheet_id)
    if sheet.status is SheetStatus.IGNORED:
        raise ConflictError(f"this sheet is ignored ({sheet.ignore_reason}); map it again to use it")
    columns = columns_by_sheet(session, [sheet.id])[sheet.id]
    values = value_rows(session, microplan_id)
    rows = compute_rows(session, sheet, columns, profile, values)
    used = usage_of(rows)
    if points := open_points(sheet, columns, profile, used, values):
        raise ConflictError("the sheet can't be confirmed yet: " + "; ".join(points))

    for column in columns:
        if not column.is_confirmed:  # "nothing fits", seen and accepted together with the sheet
            _tick(column, actor, changed=False)
    save_clean_rows(session, sheet, rows, profile)
    refresh_plan(session, plan, profile)
    record(
        session,
        microplan_id,
        actor,
        "confirm_mapping",
        target_table="file_sheet",
        target_id=sheet.id,
        after=f"{len(columns)} columns, {len(used)} values",
        payload={"rows_kept": sheet.rows_kept, "rows_skipped": sheet.rows_skipped},
    )


def ignore_sheet(
    session: Session, microplan_id: str, sheet_id: str, actor: Actor, *, reason: str | None = None
) -> None:
    """Leave a sheet out of the plan, e.g. a summary. Mapping it again switches it back on."""
    plan = lock_for_mapping(session, microplan_id)
    sheet = get_active_sheet(session, microplan_id, sheet_id)
    before = sheet.status.value
    clean_reason = " ".join((reason or "").split()) or IGNORED_BY_USER
    reset_sheet(session, sheet, SheetStatus.IGNORED, clean_reason)
    refresh_plan(session, plan, plan_profile(session, plan))
    record(
        session,
        microplan_id,
        actor,
        "ignore_sheet",
        target_table="file_sheet",
        target_id=sheet.id,
        field="status",
        before=before,
        after=SheetStatus.IGNORED.value,
        reason=clean_reason,
    )
