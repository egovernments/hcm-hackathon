"""L1 over HTTP: upload, sheets and raw rows. Expected values: docs/database.md, Chapters 2, 3 and 12."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, event, func, select
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import (
    FileSheet,
    Microplan,
    MicroplanStatus,
    SheetRow,
    UploadedFile,
)
from app.adapters.hcm.boundary import StaticBoundarySource
from app.core.config import get_settings
from app.services.mapping.personal_data import looks_like_contact
from app.utils.ids import sha256_bytes
from tests.api import ME, create_plan, post_file, set_status, upload
from tests.conftest import FIXTURES
from tests.workbooks import ha_beta_2025, xlsx

MESSY = (FIXTURES / "messy_microplan.csv").read_bytes()
TWO_ROWS = b"Village,Population\nKalgoa 1,900\n"


def _files(client: TestClient, plan_id: str) -> dict[str, dict[str, Any]]:
    return {f["id"]: f for f in client.get(f"/microplans/{plan_id}/files").json()}


def _plan_status(client: TestClient, plan_id: str) -> str:
    return str(client.get(f"/microplans/{plan_id}").json()["status"])


def _stored(root: Path) -> list[Path]:
    return [p for p in root.rglob("*") if p.is_file()]


# ---------------------------------------------------------------- F1: the messy CSV
def test_story_file_sheet_and_rows(client: TestClient, plan_id: str) -> None:
    file = upload(client, plan_id, "messy_microplan.csv", MESSY)
    assert (file["original_name"], file["file_type"], file["status"]) == (
        "messy_microplan.csv",
        "csv",
        "opened",
    )
    assert (file["size_bytes"], file["sha256"]) == (len(MESSY), sha256_bytes(MESSY))
    assert (file["uploaded_by"], file["duplicate_of_file_id"]) == ("u_91c2", None)
    assert "storage_path" not in file

    [sheet] = file["sheets"]
    assert (sheet["sheet_name"], sheet["sheet_index"]) == ("messy_microplan", 0)
    assert (sheet["total_rows"], sheet["total_columns"], sheet["status"]) == (11, 8, "pending")
    assert sheet["header_row_number"] is sheet["rows_kept"] is sheet["rows_skipped"] is None  # L2

    body = client.get(f"/microplans/{plan_id}/sheets/{sheet['id']}/rows").json()
    rows = {r["row_number"]: r for r in body["rows"]}
    assert (list(rows), body["next_after"]) == (list(range(1, 12)), None)
    assert {r["status"] for r in rows.values()} == {"pending"}
    assert rows[1]["raw_cells"] == {"A": "Microplan district TEST (synthetic data)"}
    assert rows[2]["raw_cells"] == rows[11]["raw_cells"] == {}
    assert rows[4]["raw_cells"] == {
        "A": "HA Alpha",
        "B": "Site Alpha 1",
        "C": "Kalgoa 1",
        "D": "900",  # cell D4: every later number for Kalgoa 1 points back here
        "E": "Urban",
        "F": "0",
        "G": "Motorbike",
    }  # H4 is a name below "Contact Person": stored, but not shown before the mapping (D8)
    assert rows[5]["id"] == f"{sheet['id']}:5"
    assert rows[5]["raw_cells"] == {"C": "Kalgoa 2", "D": "831", "F": "2"}
    assert rows[7]["raw_cells"] == {"B": "Total Site Alpha 1", "D": "2331"}


def test_upload_is_logged_and_moves_the_plan(client: TestClient, plan_id: str) -> None:
    assert _plan_status(client, plan_id) == "draft"
    file = upload(client, plan_id, "messy_microplan.csv", MESSY)
    assert _plan_status(client, plan_id) == "mapping_review"

    log = client.get(f"/microplans/{plan_id}/change-log").json()
    assert [(e["seq"], e["command"]) for e in log] == [
        (1, "create_microplan"),
        (2, "receive_files"),
        (3, "change_status"),
    ]
    assert (log[1]["target_table"], log[1]["target_id"]) == ("uploaded_file", file["id"])
    assert (log[1]["after"], log[1]["actor_id"]) == ("messy_microplan.csv", "u_91c2")
    assert log[1]["payload"]["sheets"] == [{"sheet_name": "messy_microplan", "total_rows": 11}]
    assert (log[2]["before"], log[2]["after"]) == ("draft", "mapping_review")

    upload(client, plan_id, "second.csv", TWO_ROWS)  # already in mapping_review: no second move
    commands = [e["command"] for e in client.get(f"/microplans/{plan_id}/change-log").json()]
    assert commands[3:] == ["receive_files"]


def test_stored_bytes_match_the_fingerprint(
    client: TestClient, plan_id: str, session_factory: sessionmaker[Session], tmp_path: Path
) -> None:
    file = upload(client, plan_id, "messy_microplan.csv", MESSY)
    with session_factory() as db:
        path = db.get_one(UploadedFile, file["id"]).storage_path
    assert path == f"uploads/{plan_id}/{file['id']}.csv"
    assert sha256_bytes((tmp_path / path).read_bytes()) == file["sha256"]


def test_rows_come_in_pages(client: TestClient, plan_id: str) -> None:
    sheet = upload(client, plan_id, "messy_microplan.csv", MESSY)["sheets"][0]
    url = f"/microplans/{plan_id}/sheets/{sheet['id']}/rows"
    seen: list[int] = []
    after: int | None = 0
    while after is not None:
        page = client.get(url, params={"after": after, "limit": 4}).json()
        seen += [r["row_number"] for r in page["rows"]]
        after = page["next_after"]
    assert seen == list(range(1, 12))
    assert client.get(url, params={"limit": 501}).status_code == 422
    assert client.get(url, params={"after": 11}).json()["rows"] == []


# ---------------------------------------------------------------- personal data before the mapping (D8)
def _shown(client: TestClient, plan_id: str, sheet_id: str, **page: int) -> dict[int, dict[str, Any]]:
    body = client.get(f"/microplans/{plan_id}/sheets/{sheet_id}/rows", params=page).json()
    return {r["row_number"]: r["raw_cells"] for r in body["rows"]}


def test_personal_cells_are_not_shown_before_the_mapping(client: TestClient, plan_id: str) -> None:
    lines = [
        "Plan 2026,,,",
        "Village,Population,Name of the site manager,Remarks",
        "Kalgoa 1,900,Test Person,+00 000 000-0001",
        "Kalgoa 2,831,Other Person,someone@example.org",
        *["Kalgoa 3,470,Third Person,by road"] * 40,
    ]
    sheet_id = upload(client, plan_id, "plan.csv", "\n".join(lines).encode())["sheets"][0]["id"]
    rows = _shown(client, plan_id, sheet_id)
    assert rows[2]["C"] == "Name of the site manager"  # the header stays: the user sees what is hidden
    assert rows[3] == {"A": "Kalgoa 1", "B": "900"}
    assert rows[4] == {"A": "Kalgoa 2", "B": "831"}
    last = _shown(client, plan_id, sheet_id, after=40)  # the header is not on this page
    assert set(last) == {41, 42, 43, 44}
    assert all(cells == {"A": "Kalgoa 3", "B": "470", "D": "by road"} for cells in last.values())


def test_a_sheet_without_a_header_stays_hidden_after_the_mapping(client: TestClient, plan_id: str) -> None:
    data = b"Phone numbers,x\n0000000001,1\nContact person,y\nTest Person,2\n"
    sheet = upload(client, plan_id, "list.csv", data)["sheets"][0]
    assert client.post(f"/microplans/{plan_id}/mapping", headers=ME).status_code == 200
    [sheet] = client.get(f"/microplans/{plan_id}/files").json()[0]["sheets"]
    assert (sheet["status"], sheet["header_row_number"]) == ("ignored", None)
    text = str(_shown(client, plan_id, sheet["id"]))
    assert "Test Person" not in text and "0000000001" not in text


@pytest.mark.parametrize("value", ["+00 000 000 001", "(000) 000-0001", 9000000001, 9000000001.0, "a@b.org"])
def test_contacts_are_recognised_in_any_column(value: Any) -> None:
    assert looks_like_contact(value)


@pytest.mark.parametrize(
    "value", ["24.9876543210", 83.123456789, 1200, "12 500", "2026-12-23", "Kalgoa 1", ""]
)
def test_numbers_places_and_dates_are_not_contacts(value: Any) -> None:
    assert not looks_like_contact(value)


# ---------------------------------------------------------------- F2: files that cannot be used
@pytest.mark.parametrize(
    ("name", "data", "file_type", "reason"),
    [
        ("photo_of_register.jpg", b"\xff\xd8\xff\xe0", None, "Only .csv, .tsv, .txt and .xlsx are supported"),
        ("renamed_photo.xlsx", b"\xff\xd8\xff\xe0", "xlsx", "damaged or password-protected"),
        ("nothing.csv", b"", "csv", "The file is empty"),
        ("blank.csv", b",,\n , \n", "csv", "The file is empty"),
    ],
)
def test_failed_file_is_recorded_with_the_reason(
    client: TestClient, plan_id: str, tmp_path: Path, name: str, data: bytes, file_type: str, reason: str
) -> None:
    file = upload(client, plan_id, name, data)
    assert (file["status"], file["file_type"], file["sheets"]) == ("failed", file_type, [])
    assert reason in file["error_message"]
    assert _files(client, plan_id)[file["id"]]["error_message"] == file["error_message"]
    assert _plan_status(client, plan_id) == "draft"  # nothing to map yet
    assert _stored(tmp_path) == []  # D8: the bytes of a failed file are not kept


def test_too_large_file_is_413_and_not_recorded(
    client: TestClient, plan_id: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "max_upload_bytes", len(MESSY))
    assert post_file(client, plan_id, "fits.csv", MESSY).status_code == 201
    assert post_file(client, plan_id, "too_large.csv", MESSY + b"\n").status_code == 413
    assert [f["original_name"] for f in _files(client, plan_id).values()] == ["fits.csv"]


def test_oversized_request_is_refused(client: TestClient, plan_id: str) -> None:
    def chunks() -> Iterator[bytes]:  # sent without a Content-Length
        for _ in range(12):
            yield b"x" * (1024 * 1024)

    headers = {**ME, "Content-Type": "multipart/form-data; boundary=b"}
    assert client.post(f"/microplans/{plan_id}/files", content=chunks(), headers=headers).status_code == 413
    too_long = {**headers, "Content-Length": str(50 * 1024 * 1024)}
    assert client.post(f"/microplans/{plan_id}/files", content=b"x", headers=too_long).status_code == 413


@pytest.mark.parametrize(
    ("sent", "saved"),
    [
        ("../../etc/plan.csv", "plan.csv"),
        ("C:\\Users\\me\\plan.csv", "plan.csv"),
        ("x" * 400 + ".csv", "x" * 251 + ".csv"),
    ],
)
def test_file_name_is_cleaned(
    client: TestClient, plan_id: str, tmp_path: Path, sent: str, saved: str
) -> None:
    file = upload(client, plan_id, sent, TWO_ROWS)
    assert (file["original_name"], file["status"]) == (saved, "opened")
    assert _stored(tmp_path) == [tmp_path / "uploads" / plan_id / f"{file['id']}.csv"]


# ---------------------------------------------------------------- duplicates, F7 -> F8
def test_same_bytes_twice_is_a_warning_not_an_error(client: TestClient, plan_id: str) -> None:
    first = upload(client, plan_id, "messy_microplan.csv", MESSY)
    second = upload(client, plan_id, "copy.csv", MESSY)
    assert (second["status"], second["duplicate_of_file_id"]) == ("opened", first["id"])
    listed = _files(client, plan_id)
    assert list(listed) == [first["id"], second["id"]]
    assert listed[first["id"]]["duplicate_of_file_id"] is None
    assert listed[second["id"]]["duplicate_of_file_id"] == first["id"]


def test_two_tabs_and_a_corrected_version(client: TestClient, plan_id: str) -> None:
    old = upload(client, plan_id, "ha_beta_2025.xlsx", ha_beta_2025())
    assert [
        (s["sheet_name"], s["sheet_index"], s["total_rows"], s["total_columns"]) for s in old["sheets"]
    ] == [("Villages", 0, 42, 9), ("Notes", 1, 6, 1)]

    # A failed correction must not retire the file that works.
    failed = upload(client, plan_id, "fixed.jpg", b"\xff\xd8", replaces_file_id=old["id"])
    assert failed["status"] == "failed"
    assert _files(client, plan_id)[old["id"]]["replaced_by_file_id"] is None

    new = upload(client, plan_id, "ha_beta_2025_fixed.xlsx", ha_beta_2025(), replaces_file_id=old["id"])
    assert new["replaces_file_id"] == old["id"]
    listed = _files(client, plan_id)
    assert listed[old["id"]]["replaced_by_file_id"] == new["id"]  # kept for history, no longer used
    assert len(listed[old["id"]]["sheets"]) == 2

    again = post_file(client, plan_id, "again.csv", TWO_ROWS, replaces_file_id=old["id"])
    assert again.status_code == 409
    assert new["id"] in again.json()["detail"]
    assert post_file(client, plan_id, "x.csv", TWO_ROWS, replaces_file_id=failed["id"]).status_code == 422
    assert post_file(client, plan_id, "x.csv", TWO_ROWS, replaces_file_id="uf_missing").status_code == 404


# ---------------------------------------------------------------- when files are accepted
@pytest.mark.parametrize("closed", [MicroplanStatus.ENGINE_RUNNING, MicroplanStatus.FINAL])
def test_no_uploads_while_running_or_final(
    client: TestClient,
    plan_id: str,
    session_factory: sessionmaker[Session],
    tmp_path: Path,
    closed: MicroplanStatus,
) -> None:
    set_status(session_factory, plan_id, closed)
    assert post_file(client, plan_id, "messy_microplan.csv", MESSY).status_code == 409
    # An unusable file would not change the status, but it must not be added to a closed plan either.
    assert post_file(client, plan_id, "photo.jpg", b"\xff\xd8").status_code == 409
    assert (_files(client, plan_id), _stored(tmp_path)) == ({}, [])


def test_upload_during_issue_review_goes_back_to_mapping(
    client: TestClient, plan_id: str, session_factory: sessionmaker[Session]
) -> None:
    set_status(session_factory, plan_id, MicroplanStatus.ISSUE_REVIEW)
    upload(client, plan_id, "messy_microplan.csv", MESSY)
    assert _plan_status(client, plan_id) == "mapping_review"


def test_files_of_other_plans_are_hidden(
    client: TestClient,
    plan_id: str,
    session_factory: sessionmaker[Session],
    boundaries: StaticBoundarySource,
) -> None:
    with session_factory() as db:
        other_tenant = create_plan(db, boundaries, "other_tenant")
        other_plan = create_plan(db, boundaries, get_settings().hcm_tenant_id)
    assert post_file(client, other_tenant, "messy_microplan.csv", MESSY).status_code == 404
    assert client.get(f"/microplans/{other_tenant}/files").status_code == 404

    file = upload(client, plan_id, "messy_microplan.csv", MESSY)
    sheet_id = file["sheets"][0]["id"]
    assert client.get(f"/microplans/{other_plan}/sheets/{sheet_id}/rows").status_code == 404
    assert post_file(client, other_plan, "x.csv", TWO_ROWS, replaces_file_id=file["id"]).status_code == 404


def test_upload_needs_a_user_id(client: TestClient, plan_id: str) -> None:
    response = client.post(f"/microplans/{plan_id}/files", files={"file": ("a.csv", TWO_ROWS)})
    assert response.status_code == 422


# ---------------------------------------------------------------- formulas without a saved result
def test_formula_without_result_raises_a_warning_until_replaced(client: TestClient, plan_id: str) -> None:
    broken = xlsx({"Villages": [["Village", "Pop"], ["Kalgoa 1", "=450*2"], ["Kalgoa 2", 831]]})
    old = upload(client, plan_id, "formulas.xlsx", broken)
    [issue] = client.get(f"/microplans/{plan_id}/issues").json()
    assert (issue["rule"], issue["type"], issue["severity"]) == (
        "formula_without_value",
        "problem",
        "warning",
    )
    assert issue["message"].startswith("formulas.xlsx: 1 formula cell(s)")
    [sheet] = issue["evidence"]["sheets"]
    assert (sheet["sheet_name"], sheet["cells"]) == ("Villages", ["B2"])

    fixed = xlsx({"Villages": [["Village", "Pop"], ["Kalgoa 1", 900], ["Kalgoa 2", 831]]})
    upload(client, plan_id, "fixed.xlsx", fixed, replaces_file_id=old["id"])
    [closed] = client.get(f"/microplans/{plan_id}/issues").json()
    assert (closed["status"], closed["decided_by"]) == ("accepted", "engine")
    assert closed["decision_note"] == "The file was replaced by fixed.xlsx"


def test_formulas_in_many_sheets_are_one_warning(client: TestClient, plan_id: str) -> None:
    """Saving the file again solves all of them, so the user gets one line, the worst sheets first."""
    tabs = {f"Tab {n}": [["Pop"], *[["=1+1"]] * n] for n in range(1, 8)}
    old = upload(client, plan_id, "form.xlsx", xlsx({"Villages": [["Pop"], [900]], **tabs}))
    [issue] = client.get(f"/microplans/{plan_id}/issues").json()
    assert "form.xlsx: 28 formula cell(s)" in issue["message"]
    assert '"Tab 7" (7), "Tab 6" (6), "Tab 5" (5), "Tab 4" (4), "Tab 3" (3), and 2 more.' in issue["message"]
    assert issue["evidence"]["cell_count"] == 28
    assert [s["sheet_name"] for s in issue["evidence"]["sheets"]] == [f"Tab {n}" for n in range(7, 0, -1)]

    still_broken = upload(client, plan_id, "again.xlsx", xlsx(tabs), replaces_file_id=old["id"])
    found = client.get(f"/microplans/{plan_id}/issues").json()
    assert {i["evidence"]["uploaded_file_id"]: i["status"] for i in found} == {
        old["id"]: "accepted",
        still_broken["id"]: "open",
    }


def test_unicode_text_from_excel_is_stored_like_a_csv(client: TestClient, plan_id: str) -> None:
    data = "Village\tPopulation\r\nDembé\t600\r\n".encode("utf-16")
    file = upload(client, plan_id, "plan.txt", data)
    assert (file["status"], file["file_type"]) == ("opened", "csv")
    rows = client.get(f"/microplans/{plan_id}/sheets/{file['sheets'][0]['id']}/rows").json()["rows"]
    assert rows[1]["raw_cells"] == {"A": "Dembé", "B": "600"}


# ---------------------------------------------------------------- nothing half-saved
def test_failed_commit_answers_500_and_leaves_no_file(
    client: TestClient, plan_id: str, session_factory: sessionmaker[Session], tmp_path: Path
) -> None:
    """The answer must come after the commit: 201 means saved."""

    def refuse(_: Session) -> None:
        assert len(_stored(tmp_path)) == 1  # the bytes were already written
        raise RuntimeError("database went away")

    quiet = TestClient(client.app, raise_server_exceptions=False)  # no startup: the app is running
    event.listen(session_factory, "before_commit", refuse)
    try:
        assert post_file(quiet, plan_id, "messy_microplan.csv", MESSY).status_code == 500
    finally:
        event.remove(session_factory, "before_commit", refuse)
    assert _stored(tmp_path) == []
    assert _files(client, plan_id) == {}
    assert _plan_status(client, plan_id) == "draft"


# ---------------------------------------------------------------- database rules
def test_deleting_a_plan_deletes_its_files_sheets_and_rows(
    client: TestClient, plan_id: str, db: Session
) -> None:
    old = upload(client, plan_id, "messy_microplan.csv", MESSY)
    upload(client, plan_id, "fixed.csv", TWO_ROWS, replaces_file_id=old["id"])
    db.execute(delete(Microplan).where(Microplan.id == plan_id))
    for table in (UploadedFile, FileSheet, SheetRow):
        assert db.scalar(select(func.count()).select_from(table)) == 0
