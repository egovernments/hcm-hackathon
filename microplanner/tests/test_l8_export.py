"""The campaign file of HCM through the API: preview, fill, and what must never leak (Ch 13.3)."""

from __future__ import annotations

import hashlib
import io
import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy import text
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from tests.api import ME
from tests.hcm_file import HOUSEHOLDS, NETS, PASSWORD, PEOPLE, PERSON, SHEET, VILLAGES, hcm_file
from tests.plans import Plan, final_story
from tests.workbooks import xlsx

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@pytest.fixture
def plan(client: TestClient, plan_id: str, session_factory: sessionmaker[Session]) -> Plan:
    return final_story(client, plan_id, session_factory)


def _post(plan: Plan, action: str, data: bytes, columns: Any = None, name: str = "campaign.xlsx") -> Any:
    form = {} if columns is None else {"columns": json.dumps(columns)}
    url = f"{plan.url}/hcm-export{action}"
    return plan.client.post(url, files={"file": (name, data)}, data=form, headers=ME)


def _preview(plan: Plan, data: bytes, columns: Any = None) -> dict[str, Any]:
    response = _post(plan, "/preview", data, columns)
    assert response.status_code == 200, response.text
    return dict(response.json())


def _targets(data: bytes) -> dict[str, list[Any]]:
    """Code -> households, people, nets."""
    rows = load_workbook(io.BytesIO(data))[SHEET].iter_rows(min_row=3, values_only=True)
    return {row[3]: list(row[4:7]) for row in rows}


# ---------------------------------------------------------------- the story
def test_story(plan: Plan) -> None:
    """Six of the seven villages are in HCM. The seventh is reported, and the total says so."""
    data = hcm_file()
    preview = _preview(plan, data)
    counts = ("version", "villages_in_plan", "villages_in_file", "villages_filled")
    assert [preview[k] for k in counts] == [1, 7, 7, 6]
    columns = {c["key"]: c for c in preview["columns"]}
    assert {k: (c["column"], c["measure"]) for k, c in columns.items()} == {
        HOUSEHOLDS: ("E", "target.households"),
        PEOPLE: ("F", "target.population"),
        NETS: ("G", "commodity.llin.nets"),
    }
    [new] = preview["without_code"]
    assert new["name"] == "New Settlement"
    for column in columns.values():
        assert column["plan_total"] == column["written_total"] + new["numbers"][column["measure"]]
    assert columns[PEOPLE]["plan_total"] == 4891
    assert [(v["name"], v["has_numbers"]) for v in preview["not_in_plan"]] == [("Far Away", False)]
    assert preview["not_in_file"] == preview["added_together"] == preview["refused"] == []

    response = _post(plan, "", data)
    assert response.status_code == 200
    assert response.headers["content-type"] == XLSX
    assert response.headers["content-disposition"] == (
        f'attachment; filename="hcm-targets-{plan.plan_id}-v1.xlsx"'
    )
    targets = _targets(response.content)
    assert targets["TST_A_V1"] == [208, 1040, 520]  # the number of the user, not the file's 900
    assert targets["TST_B_V3"] == [94, 470, 235]
    assert targets["TST_C_V1"] == [None, None, None]  # not ours: never a 0
    for at, column in enumerate(columns.values()):
        assert sum(row[at] or 0 for row in targets.values()) == column["written_total"]


def test_the_numbers_are_those_of_the_package(plan: Plan) -> None:
    package = plan.package()
    codes = {v["id"]: v["boundary_code"] for v in package["geography"]["settlements"]}
    targets = _targets(_post(plan, "", hcm_file()).content)
    for at, measure in enumerate(("target.households", "target.population", "commodity.llin.nets")):
        facts = [f for section in package["results"].values() for f in section if f["measure"] == measure]
        ours = {codes[f["entity"]]: f["value"] for f in facts if codes.get(f["entity"])}
        assert {code: row[at] for code, row in targets.items() if row[at] is not None} == ours


def test_a_file_that_is_filled_already(plan: Plan) -> None:
    old = {HOUSEHOLDS: 5, PEOPLE: 1040}
    data = hcm_file(targets={"TST_A_V1": old, "TST_C_V1": old})
    preview = _preview(plan, data)
    assert [c["replaced"] for c in preview["columns"]] == [1, 0, 0]  # 1040 was there already
    assert [(v["name"], v["has_numbers"]) for v in preview["not_in_plan"]] == [("Far Away", True)]
    targets = _targets(_post(plan, "", data).content)
    assert targets["TST_A_V1"] == [208, 1040, 520]
    assert targets["TST_C_V1"] == [5, 1040, None]


def test_the_user_chooses_the_columns(plan: Plan) -> None:
    columns = {NETS: None, PEOPLE: "commodity.llin.nets"}
    preview = _preview(plan, hcm_file(), columns)
    assert [c["measure"] for c in preview["columns"]] == ["target.households", "commodity.llin.nets", None]
    assert _targets(_post(plan, "", hcm_file(), columns).content)["TST_A_V1"] == [208, 520, None]


def test_columns_of_another_tenant_need_a_choice(plan: Plan) -> None:
    key = f"{HOUSEHOLDS}_POLIO"
    data = hcm_file(columns={key: "Children"})
    response = _post(plan, "/preview", data)
    assert response.status_code == 422
    assert key in response.json()["detail"]
    assert _preview(plan, data, {key: "target.population"})["columns"][0]["written_total"] > 0


# ---------------------------------------------------------------- the version
def test_only_a_final_plan(client: TestClient, plan_id: str) -> None:
    plan = Plan(client, plan_id).story()
    plan.build()
    for action in ("", "/preview"):
        response = _post(plan, action, hcm_file())
        assert (response.status_code, "only a final plan" in response.json()["detail"]) == (409, True)


def test_a_new_version_gives_its_own_numbers(plan: Plan) -> None:
    plan.reopen_review()
    assert _post(plan, "", hcm_file()).status_code == 409
    plan.override("Kalgoa 1", "population", 1000)
    assert plan.failed() == []
    response = _post(plan, "", hcm_file())
    assert "-v2.xlsx" in response.headers["content-disposition"]
    assert _targets(response.content)["TST_A_V1"] == [200, 1000, 500]


def test_a_package_that_was_changed_or_is_too_old(plan: Plan, tmp_path: Path, db: Session) -> None:
    [path] = tmp_path.glob("outputs/*/v1/*.json")
    package = json.loads(path.read_bytes())
    del package["quality"]["outside_data"]  # as in version 2.0
    path.write_bytes(json.dumps(package).encode())
    assert "changed after it was made" in _post(plan, "/preview", hcm_file()).json()["detail"]
    sha = hashlib.sha256(path.read_bytes()).hexdigest()
    db.execute(text("UPDATE microplan_output SET sha256 = :sha WHERE format = 'package_json'"), {"sha": sha})
    db.commit()
    response = _post(plan, "/preview", hcm_file())
    assert (response.status_code, "older version" in response.json()["detail"]) == (409, True)


# ---------------------------------------------------------------- the file of the user
def test_nothing_of_the_file_is_kept_or_shown(
    plan: Plan, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    """The file has the passwords of the campaign's users."""
    stored = sorted(tmp_path.rglob("*"))
    before = len(plan.log())
    data = hcm_file()
    preview = _post(plan, "/preview", data)
    assert len(plan.log()) == before  # looking changes nothing
    response = _post(plan, "", data)
    assert response.headers["cache-control"] == "no-store"
    assert load_workbook(io.BytesIO(response.content))["User List"]["D3"].value == PASSWORD  # as it came
    assert sorted(tmp_path.rglob("*")) == stored
    [entry] = plan.log()[before:]
    for shown in (preview.text, json.dumps(entry), caplog.text):
        assert PASSWORD not in shown
        assert PERSON not in shown
    package = next(o for o in plan.client.get(f"{plan.url}/outputs").json() if o["format"] == "package_json")
    assert (entry["command"], entry["actor_id"]) == ("fill_hcm_file", ME["X-User-Id"])
    assert (entry["target_id"], entry["after"]) == (package["id"], "version 1: 6 villages")
    payload = entry["payload"]
    assert payload["file_sha256"] == hashlib.sha256(data).hexdigest()
    assert payload["filled_sha256"] == hashlib.sha256(response.content).hexdigest()
    counts = ("without_code", "not_in_file", "not_in_plan", "refused")
    assert [payload[k] for k in counts] == [1, 0, 1, 0]
    assert payload["columns"][PEOPLE]["in_plan"] == 4891


@pytest.mark.parametrize(
    ("name", "data", "message"),
    [
        ("targets.csv", b"a,b", "is an .xlsx file"),
        ("photo.png", b"x", "is an .xlsx file"),
        ("broken.xlsx", b"PK", "damaged"),
        ("plan.xlsx", xlsx({"Villages": [["Village"], ["Kalgoa 1"]]}), "not the campaign file of HCM"),
        ("twice.xlsx", hcm_file([VILLAGES[0], VILLAGES[0]]), "TST_A_V1 is in the file twice"),
        ("other.xlsx", hcm_file([VILLAGES[-1]]), "another area"),
        (
            "formula.xlsx",
            hcm_file(targets={"TST_A_V1": {HOUSEHOLDS: "=1+1"}}),
            "E3 has a formula. Download it again",
        ),
    ],
)
def test_files_that_cannot_be_filled(plan: Plan, name: str, data: bytes, message: str) -> None:
    before = len(plan.log())
    response = _post(plan, "", data, name=name)
    assert response.status_code == 422
    assert message in response.json()["detail"]
    assert len(plan.log()) == before


def test_too_large(plan: Plan, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "max_upload_bytes", 100)
    assert _post(plan, "/preview", hcm_file()).status_code == 413


@pytest.mark.parametrize("columns", ["not json", '["a"]', '{"a": 1}'])
def test_wrong_form(plan: Plan, columns: str) -> None:
    files = {"file": ("campaign.xlsx", hcm_file())}
    url = f"{plan.url}/hcm-export/preview"
    response = plan.client.post(url, files=files, data={"columns": columns}, headers=ME)
    assert response.status_code == 422
    assert "not json" not in response.text


def test_needs_a_user_and_a_plan_of_this_tenant(plan: Plan) -> None:
    files = {"file": ("campaign.xlsx", hcm_file())}
    assert plan.client.post(f"{plan.url}/hcm-export", files=files).status_code == 422
    assert plan.client.post("/microplans/mp_other/hcm-export", files=files, headers=ME).status_code == 404
