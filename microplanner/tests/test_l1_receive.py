"""L1 service: receiving a file saves its rows and its bytes together, or neither. The API adds HTTP."""

from __future__ import annotations

from pathlib import Path

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import SheetRow, UploadedFile
from app.adapters.db.session import transaction
from app.adapters.hcm.boundary import StaticBoundarySource
from app.adapters.storage import LocalFileStore
from app.core.config import get_settings
from app.core.errors import NotFoundError
from app.domain.actor import Actor
from app.services.master_data import sync_definitions
from app.services.microplans.commands import create_microplan
from app.services.templates.sync import active_templates
from app.services.upload.queries import get_file, list_rows
from app.services.upload.receive import receive_file
from tests.conftest import FIXTURES

USER = Actor.user("u_91c2")
MESSY = (FIXTURES / "messy_microplan.csv").read_bytes()


@pytest.fixture
def plan_id(session_factory: sessionmaker[Session], boundaries: StaticBoundarySource) -> str:
    with transaction(session_factory) as db:
        sync_definitions(db, get_settings())
        return create_microplan(
            db,
            name="LLIN 2026 – Test District",
            campaign_template_id=active_templates(db)[0].id,
            boundary_code="TST_DIST",
            tenant_id="kb",
            actor=USER,
            boundaries=boundaries,
        ).id


def _receive(db: Session, store: LocalFileStore, plan_id: str) -> UploadedFile:
    return receive_file(
        db, store, get_settings(), plan_id, original_name="messy_microplan.csv", data=MESSY, actor=USER
    )


def test_story_file_is_saved_with_its_rows_and_bytes(
    session_factory: sessionmaker[Session], file_store: LocalFileStore, plan_id: str, tmp_path: Path
) -> None:
    with transaction(session_factory) as db:
        view = get_file(db, plan_id, _receive(db, file_store, plan_id).id)
        [sheet] = view.sheets
        assert (sheet.sheet_name, sheet.total_rows, sheet.total_columns) == ("messy_microplan", 11, 8)
        rows = list_rows(db, sheet.id, limit=100)
        assert len(rows) == 11
        assert rows[4].raw_cells == {"C": "Kalgoa 2", "D": "831", "F": "2"}
        assert view.file.storage_path is not None
        assert (tmp_path / view.file.storage_path).read_bytes() == MESSY


def test_failed_transaction_keeps_neither_rows_nor_bytes(
    session_factory: sessionmaker[Session], file_store: LocalFileStore, plan_id: str, tmp_path: Path
) -> None:
    with pytest.raises(RuntimeError, match="later step"), transaction(session_factory) as db:
        path = _receive(db, file_store, plan_id).storage_path
        assert path is not None and (tmp_path / path).exists()
        raise RuntimeError("a later step failed")
    assert [p for p in tmp_path.rglob("*") if p.is_file()] == []
    with session_factory() as db:
        assert db.scalar(select(func.count()).select_from(SheetRow)) == 0


def test_unknown_plan_is_refused(db: Session, file_store: LocalFileStore) -> None:
    with pytest.raises(NotFoundError):
        _receive(db, file_store, "mp_missing")


def test_storage_keys_stay_inside_the_folder(file_store: LocalFileStore) -> None:
    with pytest.raises(ValueError, match="inside the storage folder"):
        file_store.save("../outside.csv", b"x")
    file_store.save("uploads/a.csv", b"x")
    with pytest.raises(FileExistsError):
        file_store.save("uploads/a.csv", b"y")
