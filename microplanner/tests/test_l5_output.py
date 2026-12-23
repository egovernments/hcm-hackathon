"""The files of a final plan: the package, the Excel file, and their download (Ch 13.3)."""

from __future__ import annotations

import hashlib
import io
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import IssueSeverity
from app.adapters.hcm.boundary import StaticBoundarySource
from app.adapters.storage import LocalFileStore
from app.core.config import get_settings
from app.domain.package import MicroplanPackage
from tests.api import ME, create_plan
from tests.plans import Plan
from tests.workbooks import Rows

USER = ME["X-User-Id"]


@pytest.fixture
def plan(client: TestClient, plan_id: str, session_factory: sessionmaker[Session]) -> Plan:
    """The story, final: Kalgoa 1 counted again, and the missing village added by a decision."""
    story = Plan(client, plan_id).story()
    story.build()
    story.override("Kalgoa 1", "population", 1040, "Golden set is more recent")
    fix = {
        "command": "add_settlement",
        "name": "Tikem Sud",
        "health_area_id": story.place("HA Beta")["id"],
        "served_by_id": story.place("Site Beta 1")["id"],
        "population": 470,
        "boundary_code": "TST_B_V3",
    }
    story.decide(story.suggest(session_factory, "missing_from_file", fix, IssueSeverity.BLOCKING), "accepted")
    assert story.failed() == []
    return story


def _facts(package: dict[str, Any], entity: str) -> dict[str, Any]:
    facts = [f for section in package["results"].values() for f in section if f["entity"] == entity]
    return {f["measure"]: f["value"] for f in facts}


def _tables(data: bytes) -> dict[str, list[list[Any]]]:
    book = load_workbook(io.BytesIO(data))
    return {s.title: [list(row) for row in s.iter_rows(values_only=True)] for s in book}


# ---------------------------------------------------------------- the package
def test_package_of_the_story(plan: Plan) -> None:
    package = plan.package()
    MicroplanPackage.model_validate(package)  # the file can be read again
    header = package["header"]
    assert (header["package_version"], header["plan_version"], header["finalised_by"]) == (
        "2.1",
        1,
        USER,
    )
    assert header["scope"]["boundary_code"] == "TST_DIST"
    assert {n["measure"]: n["value"] for n in header["headline"]} == {
        "target.population": 4891, "commodity.llin.nets": 2446, "workforce.distributor": 4,
        "logistics.trips": 26,
    }  # fmt: skip
    assert _facts(package, plan.plan_id) == {
        "target.population": 4891, "target.households": 978, "commodity.llin.nets": 2446,
        "commodity.llin.bales": 50, "workforce.distribution_team": 2, "workforce.distributor": 4,
        "logistics.trips": 26,
    }  # fmt: skip
    assert set(package["results"]) == {"targets", "commodities", "workforce", "logistics"}


def test_numbers_without_rollup_add_up_to_the_totals(plan: Plan) -> None:
    package = plan.package()
    for facts in package["results"].values():
        for measure in {f["measure"] for f in facts if f["entity"] == plan.plan_id}:
            [total] = [f["value"] for f in facts if (f["entity"], f["measure"]) == (plan.plan_id, measure)]
            single = [f["value"] for f in facts if f["measure"] == measure and not f["rollup"]]
            assert sum(single) == total, measure


def test_package_says_where_a_number_comes_from(plan: Plan) -> None:
    package = plan.package()
    kalgoa, dembe = plan.place("Kalgoa 1")["id"], plan.place("Dembe")["id"]
    [people] = [f for f in package["results"]["targets"] if f["entity"] == kalgoa and f["source"]]
    assert (people["value"], people["origin"], people["file_value"]) == (1040, "user", 900)
    assert people["reason"] == "Golden set is more recent"
    cell = package["lineage"]["cells"][people["source"]]
    assert (cell["cell"], cell["text"]) == ("D4", "900")
    source = package["lineage"]["sources"][cell["source"]]
    assert (source["file"], source["sheet"]) == ("messy_microplan.csv", "messy_microplan")
    # An empty cell that got the value from above: the proof is the cell above.
    copied = package["lineage"]["cells"][f"{dembe}:residence_type"]
    assert (copied["cell"], copied["text"]) == ("E4", "Urban")


def test_package_geography(plan: Plan) -> None:
    geography = plan.package()["geography"]
    sites = {s["name"]: s for s in geography["sites"]}
    names = {v["id"]: v["name"] for v in geography["settlements"]}
    assert {names[v] for v in sites["Site Alpha 1"]["serves"]} == {"Kalgoa 1", "Kalgoa 2", "Dembe"}
    assert sites["Site Alpha 1"]["attributes"]["transport_mode"]["value"] == "motorbike"
    added = {v["name"]: (v["added_by"], v["boundary_code"]) for v in geography["settlements"]}
    assert added["Tikem Sud"] == (USER, "TST_B_V3")
    assert added["New Settlement"] == (None, None)


def test_package_quality(plan: Plan) -> None:
    quality = plan.package()["quality"]
    assert quality["integrity_run"] == plan.checks()["coverage"]["run"]
    assert quality["coverage"]["villages"] == 7
    assert len(quality["checks"]) == 9
    [missing] = [i for i in quality["issues"] if i["rule"] == "missing_from_file"]
    assert (missing["status"], missing["decided_by"]) == ("accepted", USER)
    assert quality["score"] == 1


def test_score_counts_the_places_an_open_warning_names(client: TestClient, plan_id: str) -> None:
    """The same village twice: one warning for both, about 2 of the 4 villages and sites."""
    plan = Plan(client, plan_id)
    rows: Rows = [["HA Alpha", "Site A", name, 100] for name in ("Kalgoa 1", "Kalgoa 1", "Dembe")]
    plan.villages(rows)
    plan.build()
    assert plan.finalise()["outputs"][0]["quality_score"] == 0.5
    assert ["Open warnings", 1] in [r[:2] for r in _tables(plan.download("xlsx").content)["Summary"]]
    plan.reopen_review()
    plan.decide(plan.issues("duplicate_settlement")[0], "accepted")
    assert plan.finalise()["outputs"][0]["quality_score"] == 1


def test_no_personal_data_in_the_files(plan: Plan) -> None:
    """The file names a contact person in H4. That column is not used, so it stays out."""
    assert b"Test Person" not in plan.download("package_json").content
    tables = _tables(plan.download("xlsx").content)
    assert "Test Person" not in str(tables)


# ---------------------------------------------------------------- the Excel file
def test_workbook_of_the_story(plan: Plan) -> None:
    tables = _tables(plan.download("xlsx").content)
    assert list(tables) == ["Summary", "Sites", "Villages", "Rates", "Issues", "Checks", "Outside data"]
    total = tables["Summary"][-1]
    assert total[:5] == ["Total", 4891, 978, 2446, 50]
    header, *villages = tables["Villages"]
    by_name = {row[2]: dict(zip(header, row, strict=True)) for row in villages}
    assert len(villages) == 7
    assert by_name["Kalgoa 1"]["Population"] == 1040
    assert by_name["Kalgoa 1"]["Notes"] == "Population set by the user (file: 900): Golden set is more recent"
    assert by_name["Tikem Sud"]["Notes"] == "Added by the user"
    assert by_name["Tikem Sud"]["HCM code"] == "TST_B_V3"
    assert by_name["Dembe"]["Distance to site km"] == 5
    header, *sites = tables["Sites"]
    assert [dict(zip(header, row, strict=True))["Bales"] for row in sites] == [25, 25]
    assert ["row_accounting", "yes", "yes", 11, "kept 6, skipped 5"] in tables["Checks"]


def test_a_name_is_never_a_formula(client: TestClient, plan_id: str) -> None:
    plan = Plan(client, plan_id)
    plan.villages([["HA Alpha", "Site A", "Kalgoa 1", 900]])
    plan.build()
    plan.add_village("=HYPERLINK(1)", "HA Alpha", "Site A", 5)
    assert plan.failed() == []
    book = load_workbook(io.BytesIO(plan.download("xlsx").content))
    [cell] = [c for c in book["Villages"]["C"] if c.value == "=HYPERLINK(1)"]
    assert cell.data_type == "s"


# ---------------------------------------------------------------- versions and downloads
def test_download(plan: Plan) -> None:
    outputs = plan.client.get(f"{plan.url}/outputs").json()
    assert [(o["version"], o["format"]) for o in outputs] == [(1, "package_json"), (1, "xlsx")]
    for output, name, kind in zip(outputs, ["json", "xlsx"], ["json", "spreadsheetml"], strict=True):
        response = plan.client.get(f"{plan.url}/outputs/{output['id']}/file")
        assert hashlib.sha256(response.content).hexdigest() == output["sha256"]
        disposition = f'attachment; filename="microplan-{plan.plan_id}-v1.{name}"'
        assert response.headers["content-disposition"] == disposition
        assert kind in response.headers["content-type"]
        assert response.headers["x-content-type-options"] == "nosniff"


def test_a_second_version_leaves_the_first_alone(plan: Plan) -> None:
    first = plan.download("package_json").content
    plan.reopen_review()
    plan.override("Kalgoa 1", "population", 1000)
    assert plan.failed() == []
    assert plan.package(2)["header"]["headline"][0]["value"] == 4851
    assert plan.package(2)["header"]["plan_version"] == 2
    assert plan.download("package_json", 1).content == first


def test_a_blocked_plan_has_no_files(
    client: TestClient, plan_id: str, session_factory: sessionmaker[Session], tmp_path: Path
) -> None:
    plan = Plan(client, plan_id).story()
    plan.build()
    plan.suggest(session_factory, "missing_from_file", {"command": "none"}, IssueSeverity.BLOCKING)
    result = plan.finalise()
    assert (result["status"], result["outputs"]) == ("issue_review", [])
    assert client.get(f"{plan.url}/outputs").json() == []
    assert client.get(f"{plan.url}/outputs/out_x/file").status_code == 404
    assert list(tmp_path.glob("outputs/*")) == []


def test_a_changed_file_is_not_handed_out(plan: Plan, tmp_path: Path) -> None:
    [path] = tmp_path.glob("outputs/*/v1/*.json")
    path.write_bytes(path.read_bytes().replace(b"4891", b"4892"))
    assert plan.download("package_json").status_code == 409
    path.unlink()
    assert plan.download("package_json").status_code == 404
    assert plan.download("xlsx").status_code == 200


def test_files_of_another_plan(
    plan: Plan, client: TestClient, boundaries: StaticBoundarySource, db: Session
) -> None:
    other = create_plan(db, boundaries, get_settings().hcm_tenant_id)
    [output, _] = client.get(f"{plan.url}/outputs").json()
    assert client.get(f"/microplans/{other}/outputs/{output['id']}/file").status_code == 404


def test_not_final_if_a_file_cannot_be_stored(
    client: TestClient, plan_id: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    plan = Plan(client, plan_id).story()
    plan.build()
    save = LocalFileStore.save

    def full_disk(self: LocalFileStore, key: str, data: bytes) -> None:
        if key.endswith(".xlsx"):
            raise OSError("disk full")
        save(self, key, data)

    with monkeypatch.context() as patch:
        patch.setattr(LocalFileStore, "save", full_disk)
        with pytest.raises(OSError, match="disk full"):
            client.post(f"{plan.url}/finalise", headers=ME)
    assert client.get(plan.url).json()["status"] == "issue_review"
    assert plan.checks() == {}
    assert list(tmp_path.glob("outputs/*/*/*")) == []
    assert plan.failed() == []
