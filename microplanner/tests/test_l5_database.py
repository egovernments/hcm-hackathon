"""L5 tables: the database itself refuses rows that contradict each other (docs/database.md, Ch 7 and 13)."""

from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    CampaignTemplate,
    FileSheet,
    FileStatus,
    FileType,
    IntegrityCheck,
    Location,
    LocationLevel,
    MicroplanOutput,
    OutputFormat,
    RowStatus,
    SheetRow,
    UploadedFile,
)
from app.adapters.hcm.boundary import StaticBoundarySource
from tests.api import create_plan


@pytest.fixture
def plan(db: Session, llin_template: CampaignTemplate, boundaries: StaticBoundarySource) -> str:
    plan_id = create_plan(db, boundaries, "kb")
    file = UploadedFile(
        id="uf", microplan_id=plan_id, original_name="a.csv", file_type=FileType.CSV, size_bytes=1,
        sha256="0", storage_path="a", status=FileStatus.OPENED, uploaded_by="u1",
    )  # fmt: skip
    sheet = FileSheet(
        id="fs", microplan_id=plan_id, uploaded_file_id="uf", sheet_name="a", sheet_index=0, total_rows=1,
        total_columns=1,
    )  # fmt: skip
    row = SheetRow(
        id="row", microplan_id=plan_id, file_sheet_id="fs", row_number=1, raw_cells={"A": "V"},
        status=RowStatus.PENDING,
    )  # fmt: skip
    site = Location(id="site", microplan_id=plan_id, level=LocationLevel.SITE, name="S")
    for new in (file, sheet, row, site):
        db.add(new)
        db.flush()
    return plan_id


@pytest.mark.parametrize(
    ("change", "constraint"),
    [
        ({"added_by": "u1", "sheet_row_id": "row"}, "added_or_from_file"),
        ({"level": LocationLevel.SITE, "served_by_id": None, "moved_by": "u1"}, "only_villages_move"),
    ],
)
def test_who_added_or_moved_a_place(db: Session, plan: str, change: dict[str, Any], constraint: str) -> None:
    village = {"level": LocationLevel.SETTLEMENT, "name": "V", "served_by_id": "site"}
    db.add(Location(id="v1", microplan_id=plan, **village, added_by="u1", moved_by="u1"))
    db.add(Location(id="v2", microplan_id=plan, **village, sheet_row_id="row", moved_by="u1"))
    db.flush()  # both of these are fine
    db.add(Location(id="v3", microplan_id=plan, **village | change))
    with pytest.raises(IntegrityError, match=constraint):
        db.flush()


def _check(plan: str, **change: Any) -> IntegrityCheck:
    values = {"run": 1, "check_name": "row_accounting", "is_hard": True, "passed": True, "change_log_seq": 1}
    return IntegrityCheck(microplan_id=plan, **values | change)


def _output(plan: str, **change: Any) -> MicroplanOutput:
    values = {
        "version": 1, "format": OutputFormat.XLSX, "integrity_run": 1, "change_log_seq": 1,
        "quality_score": 0.94, "file_path": "a", "sha256": "0", "created_by": "u1",
    }  # fmt: skip
    return MicroplanOutput(microplan_id=plan, **values | change)


def test_one_result_per_check_and_run(db: Session, plan: str) -> None:
    db.add_all([_check(plan), _check(plan, run=2), _check(plan, check_name="coverage")])
    db.flush()
    db.add(_check(plan))
    with pytest.raises(IntegrityError, match="uq_integrity_check"):
        db.flush()


def test_one_file_per_version_and_format(db: Session, plan: str) -> None:
    db.add_all([_output(plan), _output(plan, version=2), _output(plan, format=OutputFormat.PACKAGE_JSON)])
    db.flush()
    db.add(_output(plan))
    with pytest.raises(IntegrityError, match="uq_microplan_output"):
        db.flush()


def test_they_go_with_the_plan(db: Session, plan: str) -> None:
    db.add_all([_check(plan), _output(plan)])
    db.flush()
    db.execute(text("DELETE FROM location"))
    db.execute(text("DELETE FROM microplan WHERE id = :id").bindparams(id=plan))
    for table in (IntegrityCheck, MicroplanOutput):
        assert db.scalar(select(func.count()).select_from(table)) == 0
