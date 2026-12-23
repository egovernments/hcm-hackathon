"""Columns the plan does not use, kept under a name of the user (Ch 4.3): shown, and used nowhere."""

from __future__ import annotations

import io
from typing import Any

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook

from tests.api import change_log, upload
from tests.plans import HEADER, Plan
from tests.screen import Screen
from tests.workbooks import xlsx

A, B = "HA Alpha", "HA Beta"
ROWS = [
    [A, "Site A", "Kalgoa 1", 900, "School", "Good network", "Contact A"],
    [A, "Site A", "Kalgoa 2", 831, None, "+000 555 010 010", "Contact B"],
    [B, "Site B", "Mouroum", 600, "Clinic", "No network", "Contact C"],
]
STORAGE, NETWORK, CONTACT = "E", "F", "G"


@pytest.fixture
def mapping(client: TestClient, plan_id: str) -> Screen:
    data = xlsx({"Villages": [[*HEADER, "Net store", "Mobile", "Contact person"], *ROWS]})
    upload(client, plan_id, "extras.xlsx", data)
    return Screen(client, plan_id).propose()


@pytest.fixture
def plan(client: TestClient, plan_id: str, mapping: Screen) -> Plan:
    mapping.set_column("Villages", STORAGE, "extra_info", "Storage")
    mapping.set_column("Villages", NETWORK, "extra_info")
    mapping.confirm("Villages")
    plan = Plan(client, plan_id).match()
    plan.build()
    return plan


def test_kept_under_a_name(client: TestClient, plan_id: str, plan: Plan, mapping: Screen) -> None:
    columns = mapping.load().sheet("Villages")["columns"]
    named = {c["column_letter"]: c["extra_label"] for c in columns if c["field"] == "extra_info"}
    assert named == {STORAGE: "Storage", NETWORK: "Mobile"}  # no name given: its header
    entry = next(e for e in change_log(client, plan_id) if e["after"] == "extra_info")
    assert entry["payload"]["extra_label"] == "Storage"


def test_seen_in_the_plan(plan: Plan) -> None:
    assert plan.place("Kalgoa 1")["extras"] == {"Storage": "School", "Mobile": "Good network"}
    assert plan.place("Kalgoa 2")["extras"] == {}  # an empty cell, and a phone number: that stays out (D8)
    assert plan.place("Site A")["extras"] == {}


def test_it_changes_no_number(client: TestClient, plan_id: str, plan: Plan) -> None:
    before = plan.reopen()["totals"]
    screen = Screen(client, plan_id).load()
    for letter in (STORAGE, NETWORK):
        screen.set_column("Villages", letter, "not_needed")
    screen.confirm("Villages")
    plan.match()
    assert plan.build()["totals"] == before
    assert plan.place("Kalgoa 1")["extras"] == {}


def test_in_the_files_of_the_final_plan(plan: Plan) -> None:
    plan.finalise()
    package = plan.package()
    kept = {v["name"]: v["extras"] for v in package["geography"]["settlements"]}
    assert kept["Mouroum"] == {"Storage": "Clinic", "Mobile": "No network"}
    sheet = load_workbook(io.BytesIO(plan.download("xlsx").content))["Villages"]
    header, *rows = sheet.iter_rows(values_only=True)
    assert header[-3:] == ("Storage", "Mobile", "Notes")
    assert {r[2]: r[-3:-1] for r in rows}["Kalgoa 2"] == (None, None)


def test_details_of_people_are_never_kept(mapping: Screen) -> None:
    for letter, label in ((CONTACT, "Remarks"), (CONTACT, None), (STORAGE, "Phone number")):
        refused = mapping.patch_column("Villages", letter, "extra_info", label)
        assert refused.status_code == 422, refused.text
        assert "details of people" in refused.json()["detail"]
    assert mapping.load().columns("Villages")[CONTACT]["field"] == "personal_data"


@pytest.mark.parametrize(
    ("field", "label", "why"),
    [("extra_info", " ", "give this column a name"), ("not_needed", "Storage", "only a column that is")],
)
def test_a_name_belongs_to_extra_information(
    client: TestClient, plan_id: str, field: str, label: str, why: str
) -> None:
    rows: list[list[Any]] = [[*HEADER, None], [A, "Site A", "Kalgoa 1", 900, "School"]]
    upload(client, plan_id, "no_header.xlsx", xlsx({"Villages": rows}))
    screen = Screen(client, plan_id).propose()
    refused = screen.patch_column("Villages", STORAGE, field, label)
    assert refused.status_code == 422, refused.text
    assert why in refused.json()["detail"]


def test_a_new_name_needs_no_new_check(mapping: Screen) -> None:
    mapping.set_column("Villages", STORAGE, "extra_info", "Storage").confirm("Villages")
    mapping.set_column("Villages", STORAGE, "extra_info", "Net  store room")
    sheet = mapping.sheet("Villages")
    assert sheet["status"] == "used"
    assert mapping.columns("Villages")[STORAGE]["extra_label"] == "Net store room"
