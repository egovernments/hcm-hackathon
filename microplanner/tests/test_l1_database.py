"""L1 tables: the database itself refuses rows that contradict each other (docs/database.md, Ch 2)."""

from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.adapters.db.models import CampaignTemplate, FileStatus, FileType, UploadedFile
from app.adapters.hcm.boundary import StaticBoundarySource
from app.domain.actor import Actor
from app.services.microplans.commands import create_microplan


@pytest.fixture
def opened_file(
    db: Session, llin_template: CampaignTemplate, boundaries: StaticBoundarySource
) -> dict[str, Any]:
    plan = create_microplan(
        db,
        name="LLIN 2026 – Test District",
        campaign_template_id=llin_template.id,
        boundary_code="TST_DIST",
        tenant_id="kb",
        actor=Actor.user("u_91c2"),
        boundaries=boundaries,
    )
    return {
        "microplan_id": plan.id,
        "original_name": "messy_microplan.csv",
        "file_type": FileType.CSV,
        "size_bytes": 392,
        "sha256": "58d4",
        "storage_path": "uploads/mp_7f3a/F1.csv",
        "status": FileStatus.OPENED,
        "uploaded_by": "u_91c2",
    }


@pytest.mark.parametrize(
    ("change", "constraint"),
    [
        ({"status": FileStatus.FAILED}, "failed_has_reason"),
        ({"error_message": "but it opened"}, "failed_has_reason"),
        ({"storage_path": None}, "usable_is_stored"),
    ],
)
def test_database_refuses_inconsistent_files(
    db: Session, opened_file: dict[str, Any], change: dict[str, Any], constraint: str
) -> None:
    db.add(UploadedFile(**opened_file))
    db.flush()  # the same row without the change is fine
    db.add(UploadedFile(**{**opened_file, **change}))
    with pytest.raises(IntegrityError, match=constraint):
        db.flush()


def test_a_file_has_at_most_one_corrected_version(db: Session, opened_file: dict[str, Any]) -> None:
    old = UploadedFile(**opened_file)
    db.add(old)
    db.flush()
    correction = {**opened_file, "replaces_file_id": old.id}
    failed = {"status": FileStatus.FAILED, "error_message": "damaged", "storage_path": None}
    db.add_all([UploadedFile(**{**correction, **failed}), UploadedFile(**correction)])
    db.flush()  # failed attempts don't count
    db.add(UploadedFile(**correction))
    with pytest.raises(IntegrityError, match="uq_uploaded_file_replaces_file_id"):
        db.flush()
