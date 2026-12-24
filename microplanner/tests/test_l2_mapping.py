"""L2 over HTTP: propose, correct, confirm. Expected values: docs/database.md, Ch 3-5 and Appendix A."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import (
    MicroplanStatus,
    SheetRow,
    UploadedFile,
)
from app.adapters.hcm.boundary import StaticBoundarySource
from app.adapters.llm.fake import FakeLLM
from app.core.config import get_settings
from tests.ai_answers import STORY_COLUMNS, STORY_VALUES, register
from tests.api import ME, change_log, create_plan, issues, post_file, set_status, upload
from tests.screen import MESSY, VILLAGES, Screen, map_messy
from tests.workbooks import Rows, hunsur, national_form, xlsx


# ---------------------------------------------------------------- the story, with the AI on and off
@pytest.mark.parametrize("ai_on", [True, False])
def test_story_file(screen: Screen, client: TestClient, plan_id: str, fake_llm: FakeLLM, ai_on: bool) -> None:
    if ai_on:
        register(fake_llm, STORY_COLUMNS, STORY_VALUES)
    map_messy(screen, client, plan_id)

    sheet = screen.sheet("messy_microplan")
    assert (sheet["status"], sheet["header_row_number"], sheet["rows_kept"]) == ("pending", 3, None)
    assert (sheet["missing_required"], sheet["open_points"], sheet["competing_columns"]) == ([], [], {})
    columns = screen.columns("messy_microplan")
    assert {c["header_text"]: c["field"] for c in columns.values()} == STORY_COLUMNS
    method = "ai_and_rule" if ai_on else "rule"
    assert {
        (c["method"], c["is_confirmed"], c["confirmed_by"], c["rule_score"]) for c in columns.values()
    } == {(method, True, None, 100.0)}
    assert columns["C"]["ai_reason"] == ("about Village" if ai_on else None)

    values = screen.values()
    assert {raw: (v["code"], v["row_count"], v["method"]) for raw, v in values.items()} == {
        raw: (code, 3, method) for raw, code in STORY_VALUES.items()
    }
    assert (values["motor bike"]["rule_score"], values["motor bike"]["is_confirmed"]) == (94.7, True)
    assert not screen.body["ready"]  # everything is ticked, but nobody has looked at it yet

    screen.confirm("messy_microplan")
    sheet = screen.sheet("messy_microplan")
    assert (sheet["status"], sheet["rows_kept"], sheet["rows_skipped"]) == ("used", 6, 5)
    assert screen.body["ready"]
    rows = screen.rows("messy_microplan")
    assert {n: r["skip_reason"] for n, r in rows.items() if r["status"] == "skipped"} == {
        1: "above_header",
        2: "above_header",
        3: "header",
        7: "subtotal",
        11: "empty",
    }
    assert rows[5]["clean_values"] == {
        "health_area": "HA Alpha",
        "site": "Site Alpha 1",
        "settlement": "Kalgoa 2",
        "population": 831,
        "residence_type": "urban",
        "distance_to_site_km": 2,
        "transport_mode": "motorbike",
    }
    assert rows[5]["filled_down"] == {
        "health_area": "A4",
        "site": "B4",
        "residence_type": "E4",
        "transport_mode": "G4",
    }
    assert (rows[4]["filled_down"], rows[7]["clean_values"]) == (None, None)
    assert issues(client, plan_id) == {}
    assert client.get(f"/microplans/{plan_id}").json()["status"] == "mapping_review"  # until L3 exists


def test_story_history(screen: Screen, client: TestClient, plan_id: str, fake_llm: FakeLLM) -> None:
    """Ch 12.5, seq 3 and 4."""
    register(fake_llm, STORY_COLUMNS, STORY_VALUES)
    map_messy(screen, client, plan_id).confirm("messy_microplan")
    log = [e for e in change_log(client, plan_id) if "map" in e["command"]]
    assert [(e["actor_id"], e["command"], e["target_table"], e["after"]) for e in log] == [
        ("claude", "map_column", "file_sheet", "8 columns"),
        ("claude", "map_value", "value_mapping", "4 values"),
        ("u_91c2", "confirm_mapping", "file_sheet", "8 columns, 4 values"),
    ]
    assert log[0]["payload"]["columns"]["C"] == "settlement"
    assert log[0]["payload"]["requested_by"] == "u_91c2"


# ---------------------------------------------------------------- a harder sheet (Ch 4.6 and 5.6)
HARD = xlsx(
    {
        "Villages": [
            [
                "Health facility",
                "Locality",
                "Pop. 2025 (est.)",
                "Km to post",
                "Vehicle",
                "Setting",
                "Remarks",
            ],
            ["HA Beta", "Mouroum", 1200, 4, "Boat", "Camp", "ok"],
            ["HA Beta", "Tikem Nord", 450, 7, "Bicycle", "Rural", None],
        ],
        "Notes": [["Note 1"]],
    }
)
HARD_COLUMNS = {
    "Health facility": "health_area",
    "Locality": "settlement",
    "Pop. 2025 (est.)": "population",
    "Km to post": "distance_to_site_km",
    "Vehicle": "transport_mode",
    "Setting": "residence_type",
}


def test_harder_sheet_needs_the_user(
    screen: Screen, client: TestClient, plan_id: str, fake_llm: FakeLLM
) -> None:
    register(fake_llm, HARD_COLUMNS, {"boat": "canoe", "camp": "refugee_camp", "rural": "rural"})
    upload(client, plan_id, "ha_beta_2025.xlsx", HARD)
    screen.propose()
    notes = screen.sheet("Notes")
    assert (notes["status"], notes["ignore_reason"], notes["columns"]) == ("ignored", "No header found", [])

    columns = screen.columns("Villages")
    assert (columns["C"]["field"], columns["C"]["method"], columns["C"]["is_confirmed"]) == (
        "population",
        "ai",
        False,
    )
    assert (columns["G"]["field"], columns["G"]["is_confirmed"]) == ("unmapped", True)
    values = screen.values()
    assert [(values[v]["code"], values[v]["is_confirmed"]) for v in ("boat", "bicycle", "camp")] == [
        ("canoe", False),
        (None, False),
        ("refugee_camp", False),
    ]
    refused = screen.post("Villages", "confirm")
    assert refused.status_code == 409
    for point in ("Column C", "Column D", '"boat" is not confirmed', '"bicycle" is not confirmed'):
        assert point in refused.json()["detail"]

    screen.set_column("Villages", "C", "population").set_column("Villages", "D", "distance_to_site_km")
    assert screen.columns("Villages")["C"]["method"] == "ai"  # agreed with, so still Claude's idea
    assert screen.columns("Villages")["C"]["confirmed_by"] == "u_91c2"
    screen.set_value("boat", "canoe").set_value("camp", "nomadic_camp").set_value("bicycle", None)
    assert screen.values()["camp"]["method"] == "user"
    assert screen.sheet("Villages")["open_points"] == []
    screen.confirm("Villages")
    assert screen.body["ready"]
    rows = screen.rows("Villages")
    assert rows[2]["clean_values"]["transport_mode"] == "canoe"
    assert rows[2]["clean_values"]["residence_type"] == "nomadic_camp"
    assert rows[3]["clean_values"]["transport_mode"] == "Bicycle"  # kept as typed

    issue = issues(client, plan_id)["value_no_code"]
    assert (issue["severity"], issue["field"], issue["status"]) == ("warning", "transport_mode", "open")
    assert issue["message"].startswith('"bicycle" stands in 1 row(s).')
    assert "transport_mode" not in issue["message"]  # words for a planner, not for us
    assert issue["evidence"]["raw_value"] == "bicycle"

    # A later decision reaches the confirmed sheet at once.
    screen.set_value("bicycle", "cart")
    assert screen.rows("Villages")[3]["clean_values"]["transport_mode"] == "cart"
    assert screen.sheet("Villages")["status"] == "used"
    assert issues(client, plan_id)["value_no_code"]["status"] == "accepted"
    # The engine closed it, not the user: if the problem comes back, so does the issue.
    screen.set_value("bicycle", None)
    assert issues(client, plan_id)["value_no_code"]["status"] == "open"


def test_appendix_a(screen: Screen, client: TestClient, plan_id: str) -> None:
    """With the AI off: thousands commas, three rows kept, and a summary that is left out."""
    upload(client, plan_id, "mysuru_pulse_polio_2027.xlsx", hunsur())
    screen.propose()
    assert screen.sheet("Summary")["status"] == "ignored"
    for raw in ("two wheeler", "auto", "by walk", "pucca", "kutcha"):
        assert not screen.values()[raw]["is_confirmed"]
    for raw, code in {"two wheeler": "motorbike", "auto": "tricycle", "by walk": None}.items():
        screen.set_value(raw, code)
    screen.set_value("pucca", "paved").set_value("kutcha", "dirt_road").confirm("Hunsur")
    rows = screen.rows("Hunsur")
    assert [rows[n]["clean_values"]["population"] for n in (3, 4, 5)] == [4850, 3200, 900]
    assert rows[4]["filled_down"] == {"health_area": "A3"}
    assert [rows[n]["skip_reason"] for n in (1, 2, 6)] == ["above_header", "header", "subtotal"]


# ---------------------------------------------------------------- a national form with many tabs
FORM_COLUMNS = {
    "HEALTH CENTRE (CS)": "health_area",
    "SITE name": "site",
    "Villages/Neighbourhoods": "settlement",
    "Population": "population",
    "Number of households": "households",
    "Number of nets (LLIN)": "nets",
    "Number of bales of 50": "bales",
    "Distance from site to village (km)": "distance_to_site_km",
    "Means of transporting nets from the health-centre store": "transport_mode",
    "NAME OF HEALTH-CENTRE HEAD": "personal_data",
    "PHONE NUMBER OF HEALTH-CENTRE HEAD": "personal_data",
    "Health area": "health_area",
    "Village": "settlement",
    "Health centre (CS)": "health_area",
    "Villages": "settlement",  # Claude can't know that this one is a count
}


@pytest.mark.parametrize("ai_on", [True, False])
def test_only_the_sheet_with_villages_is_proposed(
    screen: Screen, client: TestClient, plan_id: str, fake_llm: FakeLLM, ai_on: bool
) -> None:
    if ai_on:
        register(fake_llm, FORM_COLUMNS, {"motorbike": "motorbike", "pickup": "pickup"})
    upload(client, plan_id, "form.xlsx", national_form())
    screen.propose()
    assert {s["sheet_name"]: (s["status"], s["ignore_reason"]) for s in screen.body["sheets"]} == {
        "Instructions": ("ignored", "No header found"),
        "Form": ("ignored", "No village rows below the header"),
        "By health centre": ("ignored", "Column C holds numbers, not village names"),
        "Microplan": ("pending", None),
    }
    fields = {c["header_text"]: c["field"] for c in screen.columns("Microplan").values()}
    assert fields["TRANSPORT COST (fuel per km x distance)"] == "unmapped"
    assert fields["TOTAL COST (transport + handling)"] == "unmapped"
    assert fields["Village no."] == "unmapped"
    assert fields["NAME OF HEALTH-CENTRE HEAD"] == "personal_data"
    if ai_on:
        # Claude's right answers used to lose against the code's wrong guess of 100.
        assert fields["Distance from site to village (km)"] == "distance_to_site_km"
        transport = screen.columns("Microplan")["J"]
        assert (transport["field"], transport["method"]) == ("transport_mode", "ai")
        screen.set_column("Microplan", "J", "transport_mode")
    screen.confirm("Microplan")
    rows = screen.rows("Microplan")
    assert screen.sheet("Microplan")["rows_kept"] == 3
    clean = rows[5]["clean_values"]
    assert (clean["households"], clean["nets"], clean["bales"]) == (157, 416, 9)  # as submitted, for L4


def test_personal_cells_are_removed_and_can_come_back(
    screen: Screen,
    client: TestClient,
    plan_id: str,
    session_factory: sessionmaker[Session],
    tmp_path: Path,
) -> None:
    file = upload(client, plan_id, "form.xlsx", national_form())
    screen.propose()
    assert "Test Person" not in json.dumps(screen.rows("Microplan"))
    with session_factory() as db:
        cells = json.dumps(list(db.scalars(select(SheetRow.raw_cells))))
        path = db.get_one(UploadedFile, file["id"]).storage_path
    assert "Test Person" not in cells and "000-1" not in cells
    assert "NAME OF HEALTH-CENTRE HEAD" in cells  # the header stays, to show which column it was

    screen.set_column("Microplan", "M", "not_needed")
    rows = screen.rows("Microplan")
    assert rows[4]["raw_cells"]["M"] == "Test Person" and "N" not in rows[4]["raw_cells"]
    screen.set_column("Microplan", "M", "personal_data")
    assert "M" not in screen.rows("Microplan")[4]["raw_cells"]

    assert path is not None
    (tmp_path / path).unlink()
    gone = screen.patch_column("Microplan", "M", "unmapped")
    assert gone.status_code == 409 and "no longer stored" in gone.json()["detail"]


# ---------------------------------------------------------------- changing the mapping
def test_giving_a_field_to_another_column_releases_the_first(
    screen: Screen, client: TestClient, plan_id: str
) -> None:
    rows: Rows = [["Health Area", "Village", "Population", "Population"], ["HA Alpha", "Kalgoa 1", 900, 950]]
    upload(client, plan_id, "two.xlsx", xlsx({"S": rows}))
    screen.propose()
    assert screen.sheet("S")["competing_columns"] == {"population": ["C", "D"]}
    assert screen.sheet("S")["open_points"] == ['Column C ("Population" -> population) is not confirmed']
    screen.set_column("S", "D", "population")
    columns = screen.columns("S")
    assert [(columns[x]["field"], columns[x]["method"]) for x in "CD"] == [
        ("unmapped", "user"),
        ("population", "user"),
    ]
    screen.confirm("S")
    assert screen.rows("S")[2]["clean_values"]["population"] == 950
    entry = next(e for e in change_log(client, plan_id) if e["target_table"] == "column_mapping")
    assert (entry["before"], entry["after"], entry["payload"]["released_column"]) == (
        "unmapped",
        "population",
        "C",
    )


def test_changing_a_confirmed_sheet_reopens_it(screen: Screen, client: TestClient, plan_id: str) -> None:
    map_messy(screen, client, plan_id).confirm("messy_microplan")
    screen.set_column("messy_microplan", "A", "health_area")  # only a tick: nothing changes
    assert screen.sheet("messy_microplan")["status"] == "used"
    screen.set_column("messy_microplan", "E", "not_needed")
    sheet = screen.sheet("messy_microplan")
    assert (sheet["status"], sheet["rows_kept"], screen.body["ready"]) == ("pending", None, False)
    assert {(r["status"], r["skip_reason"]) for r in screen.rows("messy_microplan").values()} == {
        ("pending", None)
    }
    assert set(screen.values()) == {"motorbike", "motor bike"}  # urban and rural are no longer used
    screen.confirm("messy_microplan")
    assert "residence_type" not in screen.rows("messy_microplan")[4]["clean_values"]


def test_a_newly_mapped_category_brings_its_values(
    screen: Screen, client: TestClient, plan_id: str, fake_llm: FakeLLM
) -> None:
    columns = {"Health Area": "health_area", "Village": "settlement", "Population": "population"}
    register(fake_llm, columns, {"boat": "canoe"})
    rows: Rows = [["Health Area", "Village", "Population", "How"], ["HA Alpha", "Kalgoa 1", 900, "Boat"]]
    upload(client, plan_id, "a.xlsx", xlsx({"S": rows}))
    assert screen.propose().values() == {}
    screen.set_column("S", "D", "transport_mode")
    assert (screen.values()["boat"]["code"], screen.values()["boat"]["method"]) == ("canoe", "ai")
    assert screen.sheet("S")["open_points"] == ['transport_mode "boat" is not confirmed']


def test_one_decision_per_value_for_the_whole_plan(screen: Screen, client: TestClient, plan_id: str) -> None:
    head = ["Health Area", "Village", "Population", "Transport"]
    upload(client, plan_id, "a.xlsx", xlsx({"A": [head, ["HA Alpha", "Kalgoa 1", 900, "Boat"]]}))
    screen.propose().set_value("boat", "canoe")
    upload(client, plan_id, "b.xlsx", xlsx({"B": [head, ["HA Beta", "Mouroum", 1200, " BOAT "]]}))
    screen.propose()
    boat = screen.values()["boat"]
    assert (boat["code"], boat["row_count"], boat["confirmed_by"]) == ("canoe", 2, "u_91c2")
    assert screen.sheet("B")["open_points"] == []


def test_the_user_points_at_the_header_row(screen: Screen, client: TestClient, plan_id: str) -> None:
    rows: Rows = [
        ["Health Area", "Village"],
        ["example", "example"],
        ["Zone", "Place", "People"],
        ["Z1", "P1", 5],
    ]
    upload(client, plan_id, "a.xlsx", xlsx({"S": rows}))
    assert screen.propose().sheet("S")["ignore_reason"] == "No column for population"
    screen.map_again("S", header_row=3)
    sheet = screen.sheet("S")
    assert (sheet["status"], sheet["header_row_number"]) == ("pending", 3)  # asked for, so switched on
    assert sheet["missing_required"] == ["health_area", "settlement", "population"]
    for letter, field in {"A": "health_area", "B": "settlement", "C": "population"}.items():
        screen.set_column("S", letter, field)
    screen.confirm("S")
    assert screen.rows("S")[4]["clean_values"] == {"health_area": "Z1", "settlement": "P1", "population": 5}
    assert screen.post("S", "mapping", {"header_row_number": 99}).status_code == 422
    assert screen.post("S", "mapping", {"header_row_number": 0}).status_code == 422


def test_a_required_field_without_a_column_blocks(screen: Screen, client: TestClient, plan_id: str) -> None:
    upload(client, plan_id, "a.xlsx", xlsx({"S": [["Village", "Population"], ["Kalgoa 1", 900]]}))
    assert screen.propose().sheet("S")["status"] == "pending"  # villages it has, so it is not ignored
    assert screen.sheet("S")["missing_required"] == ["health_area"]
    refused = screen.post("S", "confirm")
    assert refused.status_code == 409 and "No column for health_area" in refused.json()["detail"]


def test_wrong_choices_are_refused(
    screen: Screen, client: TestClient, plan_id: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    map_messy(screen, client, plan_id)
    assert screen.patch_column("messy_microplan", "A", "total_people").status_code == 422
    assert screen.patch_column("messy_microplan", "Z", "site").status_code == 404
    assert screen.patch_column("messy_microplan", "a1", "site").status_code == 422
    assert screen.patch_value("motorbike", "helicopter").status_code == 422
    missing = client.patch(f"{screen.url}/values/{screen.values()['urban']['id']}", json={}, headers=ME)
    assert missing.status_code == 422  # "no code" must be said on purpose
    monkeypatch.setattr(get_settings(), "max_category_values", 2)
    names = screen.patch_column("messy_microplan", "C", "transport_mode")
    assert names.status_code == 422 and "a category has 2 at most" in names.json()["detail"]
    assert screen.load().columns("messy_microplan")["C"]["field"] == "settlement"


# ---------------------------------------------------------------- which sheets count
def test_ignoring_and_switching_back_on(screen: Screen, client: TestClient, plan_id: str) -> None:
    map_messy(screen, client, plan_id).confirm("messy_microplan").ignore("messy_microplan", "Only totals")
    sheet = screen.sheet("messy_microplan")
    assert (sheet["status"], sheet["ignore_reason"], screen.body["ready"]) == (
        "ignored",
        "Only totals",
        False,
    )
    assert screen.values() == {}
    assert screen.post("messy_microplan", "confirm").status_code == 409
    screen.map_again("messy_microplan").confirm("messy_microplan")
    assert screen.sheet("messy_microplan")["rows_kept"] == 6
    ignored = next(e for e in change_log(client, plan_id) if e["command"] == "ignore_sheet")
    assert (ignored["before"], ignored["after"], ignored["reason"]) == ("used", "ignored", "Only totals")


def test_the_same_villages_in_two_sheets_raise_a_warning(
    screen: Screen, client: TestClient, plan_id: str
) -> None:
    accents: Rows = [
        VILLAGES[0],
        ["ha alpha", "Kalgoa-1", 910, "Motorbike"],
        ["HA Beta", "Kalgoa 1", 5, None],
    ]
    upload(client, plan_id, "a.xlsx", xlsx({"One": VILLAGES, "Two": accents}))
    screen.propose().confirm("One")
    assert issues(client, plan_id) == {}
    screen.confirm("Two")
    issue = issues(client, plan_id)["repeated_settlements"]
    assert (issue["severity"], issue["evidence"]["settlement_count"]) == ("warning", 1)
    assert "Kalgoa 1" in issue["message"]
    screen.ignore("One")
    assert issues(client, plan_id)["repeated_settlements"]["status"] == "accepted"


def test_sheets_of_a_replaced_file_leave_the_mapping(
    screen: Screen, client: TestClient, plan_id: str
) -> None:
    bad: Rows = [
        VILLAGES[0],
        ["HA Alpha", "Kalgoa 1", "about 900", "Boat"],
        ["HA Alpha", "Dembe", 600, "Boat"],
    ]
    old = upload(client, plan_id, "old.xlsx", xlsx({"Old": bad}))
    screen.propose().set_value("boat", None).confirm("Old")
    issue = issues(client, plan_id)["unreadable_number"]
    assert (issue["severity"], issue["field"]) == ("warning", "population")
    assert "(C2)" in issue["message"] and "about 900" not in issue["message"]
    old_sheet = screen.sheet("Old")["id"]

    upload(client, plan_id, "new.xlsx", xlsx({"New": VILLAGES}), replaces_file_id=old["id"])
    assert {i["status"] for i in issues(client, plan_id).values()} == {"accepted"}
    screen.propose()
    assert [s["sheet_name"] for s in screen.body["sheets"]] == ["New"]
    assert set(screen.values()) == {"motorbike"}
    url = f"/microplans/{plan_id}/sheets/{old_sheet}/confirm"
    assert client.post(url, headers=ME).status_code == 409


def test_a_sheet_without_any_village_blocks_the_plan(
    screen: Screen, client: TestClient, plan_id: str
) -> None:
    """0 rows must never look like success."""
    rows: Rows = [VILLAGES[0], ["HA Alpha", "Total", 900, None]]
    upload(client, plan_id, "a.xlsx", xlsx({"S": rows}))
    assert screen.propose().sheet("S")["ignore_reason"] == "No village rows below the header"
    screen.map_again("S").confirm("S")  # the user insists
    issue = issues(client, plan_id)["no_rows_kept"]
    assert (issue["severity"], issue["status"]) == ("blocking", "open")
    screen.ignore("S")
    assert issues(client, plan_id)["no_rows_kept"]["status"] == "accepted"
    screen.map_again("S").confirm("S")
    assert issues(client, plan_id)["no_rows_kept"]["status"] == "open"


# ---------------------------------------------------------------- who may do what, when
def test_mapping_is_closed_outside_mapping_review(
    screen: Screen, client: TestClient, plan_id: str, session_factory: sessionmaker[Session]
) -> None:
    assert client.post(f"{screen.url}/mapping", headers=ME).status_code == 409  # still a draft: no files
    map_messy(screen, client, plan_id)
    set_status(session_factory, plan_id, MicroplanStatus.FINAL)
    assert client.post(f"{screen.url}/mapping", headers=ME).status_code == 409
    for action in ("mapping", "confirm", "ignore"):
        assert screen.post("messy_microplan", action).status_code == 409
    assert screen.patch_column("messy_microplan", "A", "site").status_code == 409
    assert screen.patch_value("urban", "rural").status_code == 409
    assert client.get(f"{screen.url}/mapping").status_code == 200  # looking is fine


def test_other_plans_and_tenants_are_hidden(
    screen: Screen,
    client: TestClient,
    plan_id: str,
    session_factory: sessionmaker[Session],
    boundaries: StaticBoundarySource,
) -> None:
    map_messy(screen, client, plan_id)
    with session_factory() as db:
        other = create_plan(db, boundaries, get_settings().hcm_tenant_id)
        foreign = create_plan(db, boundaries, "other_tenant")
    upload(client, other, "a.csv", b"Village,Population\nKalgoa 1,900\n")
    sheet_id, value_id = screen.sheet("messy_microplan")["id"], screen.values()["urban"]["id"]
    for path in (f"sheets/{sheet_id}/mapping", f"sheets/{sheet_id}/confirm", f"sheets/{sheet_id}/ignore"):
        assert client.post(f"/microplans/{other}/{path}", headers=ME).status_code == 404
    patch = client.patch(f"/microplans/{other}/values/{value_id}", json={"code": "rural"}, headers=ME)
    assert patch.status_code == 404
    assert client.get(f"/microplans/{foreign}/mapping").status_code == 404
    assert client.post(f"/microplans/{foreign}/mapping", headers=ME).status_code == 404
    assert post_file(client, foreign, "a.csv", MESSY).status_code == 404
