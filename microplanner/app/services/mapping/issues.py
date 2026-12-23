"""The checks of L2 and the issues they raise (docs/database.md, Ch 11.2)."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from itertools import combinations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    FileSheet,
    IssueSeverity,
    IssueType,
    RowStatus,
    SheetRow,
    SheetStatus,
    UploadedFile,
    ValueMapping,
)
from app.domain.profile import Profile
from app.services.issues.commands import NewIssue, sync_issues
from app.services.mapping.clean_rows import CleanRow
from app.utils.text import norm

NO_ROWS = "no_rows_kept"
UNREADABLE_NUMBER = "unreadable_number"
VALUE_NO_CODE = "value_no_code"
REPEATED = "repeated_settlements"
SHEET_RULES = (NO_ROWS, UNREADABLE_NUMBER)
PLAN_RULES = (VALUE_NO_CODE, REPEATED)

SHOWN = 5  # examples in a message
KEPT_IN_EVIDENCE = 100


def _some(items: list[str]) -> str:
    return ", ".join(items[:SHOWN]) + (", ..." if len(items) > SHOWN else "")


def _name(session: Session, sheet: FileSheet) -> str:
    file = session.get_one(UploadedFile, sheet.uploaded_file_id)
    return f'{file.original_name}, sheet "{sheet.sheet_name}"'


def check_sheet(session: Session, sheet: FileSheet, rows: list[CleanRow], profile: Profile) -> None:
    """After moment B: no villages at all, or numbers nobody can read."""
    found = []
    name = _name(session, sheet)
    if not any(row.kept for row in rows):
        found.append(
            NewIssue(
                type=IssueType.PROBLEM,
                severity=IssueSeverity.BLOCKING,
                rule=NO_ROWS,
                message=f"{name}: no village row could be used. Check the mapping, or ignore this sheet.",
                dedupe_key=f"{NO_ROWS}:{sheet.id}",
                evidence={"file_sheet_id": sheet.id, "rows_skipped": len(rows)},
            )
        )
    cells: dict[str, list[str]] = defaultdict(list)
    for row in rows:
        for field, cell in row.unreadable.items():
            cells[field].append(cell)
    for field, where in cells.items():
        effect = (
            "These rows are left out."
            if field in profile.required_columns
            else "The rows are used without this number."
        )
        found.append(
            NewIssue(
                type=IssueType.PROBLEM,
                severity=IssueSeverity.WARNING,
                rule=UNREADABLE_NUMBER,
                message=(
                    f"{name}: {len(where)} {field} cell(s) can't be read as a number ({_some(where)}). "
                    f"{effect} Correct them in the file and upload it as a replacement."
                ),
                dedupe_key=f"{UNREADABLE_NUMBER}:{sheet.id}:{field}",
                field=field,
                evidence={
                    "file_sheet_id": sheet.id,
                    "cell_count": len(where),
                    "cells": where[:KEPT_IN_EVIDENCE],
                },
            )
        )
    sync_issues(session, sheet.microplan_id, found, rules=SHEET_RULES, about={"file_sheet_id": sheet.id})


def close_sheet_issues(session: Session, sheet: FileSheet, note: str = "The sheet is not in use") -> None:
    sync_issues(
        session,
        sheet.microplan_id,
        [],
        rules=SHEET_RULES,
        about={"file_sheet_id": sheet.id},
        note=note,
    )


def check_plan(
    session: Session, microplan_id: str, sheets: Iterable[FileSheet], values: list[ValueMapping]
) -> None:
    """Checks that span sheets: values without a code, and the same villages in two sheets."""
    found = [_value_without_code(v) for v in values if v.is_confirmed and v.code is None and v.row_count]
    found += _repeated_settlements(session, [s for s in sheets if s.status is SheetStatus.USED])
    sync_issues(session, microplan_id, found, rules=PLAN_RULES)


def _value_without_code(value: ValueMapping) -> NewIssue:
    return NewIssue(
        type=IssueType.PROBLEM,
        severity=IssueSeverity.WARNING,
        rule=VALUE_NO_CODE,
        message=(
            f'{value.row_count} village row(s) use "{value.raw_value}", which is not one of the known '
            f"{value.field} codes. Choose a code, or add one to the template."
        ),
        dedupe_key=f"{VALUE_NO_CODE}:{value.field}:{value.raw_value}",
        field=value.field,
        evidence={"value_mapping_id": value.id, "row_count": value.row_count},
    )


def _repeated_settlements(session: Session, sheets: list[FileSheet]) -> list[NewIssue]:
    """The same village in two sheets would count its people twice."""
    if len(sheets) < 2:
        return []
    health_area = SheetRow.clean_values["health_area"].astext
    settlement = SheetRow.clean_values["settlement"].astext
    stmt = select(SheetRow.file_sheet_id, health_area, settlement).where(
        SheetRow.file_sheet_id.in_([s.id for s in sheets]), SheetRow.status == RowStatus.KEPT
    )
    places: dict[str, dict[tuple[str, str], str]] = defaultdict(dict)
    for sheet_id, area, village in session.execute(stmt):
        places[sheet_id][norm(area), norm(village)] = village
    found = []
    for one, other in combinations(sheets, 2):
        shared = [places[one.id][key] for key in places[one.id].keys() & places[other.id].keys()]
        if not shared:
            continue
        shared.sort()
        found.append(
            NewIssue(
                type=IssueType.PROBLEM,
                severity=IssueSeverity.WARNING,
                rule=REPEATED,
                message=(
                    f"{len(shared)} village(s) are in two sheets, so their people count twice: "
                    f"{_name(session, one)} and {_name(session, other)} ({_some(shared)}). "
                    "Ignore one of the two sheets."
                ),
                dedupe_key=f"{REPEATED}:{one.id}:{other.id}",
                evidence={
                    "file_sheet_ids": [one.id, other.id],
                    "settlement_count": len(shared),
                    "settlements": shared[:KEPT_IN_EVIDENCE],
                },
            )
        )
    return found
