"""Building the plan through the API: the story of docs/database.md, Ch 7 and 8, rebuilds and checks."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import MicroplanStatus, PlanAssumption
from tests.api import ME, set_status
from tests.places import Places, hcm_tree, use_hcm
from tests.plans import Plan
from tests.screen import Screen, map_messy

SITE_FIELDS = ("population", "households", "nets", "bales", "teams", "agents", "days", "trips")


@pytest.fixture
def plan(client: TestClient, plan_id: str) -> Plan:
    return Plan(client, plan_id)


def test_story(plan: Plan) -> None:
    summary = plan.story().build()
    assert (summary["status"], summary["is_current"]) == ("issue_review", True)
    assert summary["places"] == {"district": 1, "health_area": 2, "site": 2, "settlement": 6}
    totals = {t["field"]: t["value"] for t in summary["totals"]}
    assert totals == {
        "population": 4281, "households": 856, "nets": 2141, "bales": 44,
        "teams": 2, "agents": 4, "trips": 22,
        "transport_cost": 85800, "staff_cost": 216000, "commodity_cost": 2676250, "total_cost": 2978050,
    }  # fmt: skip
    assert [(a["name"], a["values"]["population"]) for a in summary["areas"]] == [
        ("HA Alpha", 2331),
        ("HA Beta", 1950),
    ]

    assert plan.finals("Site Alpha 1", *SITE_FIELDS) == [2331, 466, 1166, 24, 1, 2, 6, 12]  # urban
    assert plan.finals("Site Beta 1", *SITE_FIELDS) == [1950, 390, 975, 20, 1, 2, 6, 10]
    places = plan.places()
    # 48 before L9, and 20 more: the team-days of 6 villages; the team-days, the assumed access and depot
    # distance, and 4 costs of 2 sites
    assert len(places) == 11 and sum(len(p["numbers"]) for p in places) == 48 + 6 + 2 * 7
    assert [p["name"] for p in plan.places(level="site")] == ["Site Alpha 1", "Site Beta 1"]
    beta = plan.place("Site Beta 1")["id"]
    assert [p["name"] for p in plan.places(served_by_id=beta)] == ["Mouroum", "New Settlement", "Tikem Nord"]
    assert [p["name"] for p in plan.places(offset=9)] == ["New Settlement", "Tikem Nord"]
    assert plan.place("New Settlement")["boundary_code"] is None
    assert plan.place("Kalgoa 2")["site_name"] == "Site Alpha 1"


def test_every_number_shows_where_it_came_from(plan: Plan) -> None:
    plan.story().build()
    population = plan.number("Kalgoa 1", "population")
    assert (population["chosen"], population["unit"]) == ("file", "people")
    file, sheet = "messy_microplan.csv", "messy_microplan"
    assert population["source"] == {"file": file, "sheet": sheet, "cell": "D4", "text": "900"}
    households = plan.number("Kalgoa 1", "households")
    assert (households["chosen"], households["source"]) == ("computed", None)
    assert households["formula"] == "round(population / people_per_household)"
    # The file left the cell empty; it counts for the villages below the one that has it.
    copied = plan.number("Dembe", "residence_type")
    assert (copied["final_value"], copied["filled_down_from"], copied["source"]["cell"]) == (
        "urban",
        "E4",
        "E6",
    )
    transport = plan.number("Site Beta 1", "transport_mode")
    assert (transport["final_value"], transport["source"]["text"]) == ("motorbike", "Motor bike")


def test_the_build_is_logged(plan: Plan) -> None:
    plan.story().build()
    *_, started, built, done = plan.log()
    assert (started["actor_id"], started["after"]) == ("u_91c2", "engine_running")
    assert (built["actor_type"], built["command"]) == ("system", "create_plan_from_ingest")
    assert built["after"] == "11 places, 68 values"
    assert (done["actor_type"], done["after"]) == ("system", "issue_review")


def test_a_new_plan_has_the_rates_of_its_template(plan: Plan) -> None:
    rates = plan.rates()
    assert len(rates) == 31  # with those of the master data
    rate = rates["people_per_household", None]
    assert (rate["value"], rate["default_value"], rate["source"], rate["is_confirmed"]) == (
        5,
        5,
        "template",
        False,
    )


def test_when_a_plan_can_be_built(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    assert plan.post_build().status_code == 409  # no file yet
    empty = plan.client.get(f"{plan.url}/plan").json()
    assert (empty["is_current"], empty["places"], empty["areas"]) == (False, {}, [])
    assert plan.client.post(f"{plan.url}/plan/reopen", headers=ME).status_code == 409
    plan.story().build()
    response = plan.post_build()
    assert response.status_code == 409 and "reopen" in response.text
    set_status(session_factory, plan.plan_id, MicroplanStatus.FINAL)
    assert plan.post_build().status_code == 409
    assert plan.client.post(f"{plan.url}/plan/reopen", headers=ME).status_code == 409


def test_every_place_must_be_decided_first(plan: Plan) -> None:
    screen = map_messy(Screen(plan.client, plan.plan_id), plan.client, plan.plan_id)
    assert plan.post_build().status_code == 409  # the sheet is not confirmed
    screen.confirm("messy_microplan")
    assert plan.post_build().status_code == 409  # not matched yet
    Places(plan.client, plan.plan_id).match()
    response = plan.post_build()  # New Settlement is open
    assert response.status_code == 409 and "decide every place" in response.text
    assert plan.client.get(plan.url).json()["status"] == "mapping_review"


# ---------------------------------------------------------------- build again
def test_a_rebuild_keeps_what_the_user_set(plan: Plan) -> None:
    plan.story().build()
    plan.override("Kalgoa 1", "population", 1040, "Counted in March")
    plan.override("Site Beta 1", "transport_mode", "tricycle")
    plan.rate("nets_per_bale", 40)
    plan.rate("people_per_household", 6, area="HA Beta")
    before = plan.places()
    assert plan.reopen()["is_current"] is False
    assert plan.places() == before  # still to be seen
    plan.build()
    assert plan.places() == before  # the same ids, numbers and flags
    number = plan.number("Kalgoa 1", "population")
    assert (number["user_reason"], number["updated_by"]) == ("Counted in March", "u_91c2")
    assert plan.rates()["people_per_household", "HA Beta"]["value"] == 6


def test_a_corrected_file(plan: Plan) -> None:
    """Kalgoa 1 has another number now, Kalgoa 2 is gone, Dembe is new. The upload reopens the plan."""
    old = plan.villages([["HA Alpha", "S1", "Kalgoa 1", 900], ["HA Alpha", "S1", "Kalgoa 2", 800]])
    plan.build()
    plan.override("Kalgoa 1", "population", 1040)
    plan.override("Kalgoa 2", "population", 850, "Checked by phone")
    kalgoa = plan.place("Kalgoa 1")["id"]
    rows = [["HA Alpha", "S1", "Kalgoa 1", 950], ["HA Alpha", "S1", "Dembe", 600], ["HA Beta", "S2", "X", 5]]
    plan.villages(rows, replaces_file_id=old)
    assert plan.client.get(plan.url).json()["status"] == "mapping_review"
    summary = plan.build()
    assert summary["places"] == {"district": 1, "health_area": 2, "site": 2, "settlement": 3}

    place = plan.place("Kalgoa 1")
    number = place["numbers"]["population"]
    assert place["id"] == kalgoa
    assert (number["file_value"], number["final_value"], number["flags"]) == (950, 1040, ["stale_user_value"])
    assert plan.finals("S1", "population") == [1640]
    [lost] = plan.issues("user_numbers_lost")
    assert (lost["severity"], lost["status"]) == ("warning", "open")
    assert "Kalgoa 2: population = 850" in lost["message"]
    assert lost["evidence"]["values"][0]["reason"] == "Checked by phone"


def test_the_rate_of_a_health_area_that_is_gone(plan: Plan) -> None:
    old = plan.villages([["HA Alpha", "S1", "V1", 900], ["HA Beta", "S2", "V2", 800]])
    plan.build()
    plan.rate("nets_per_bale", 40, area="HA Beta", note="Other supplier")
    plan.villages([["HA Alpha", "S1", "V1", 900]], replaces_file_id=old)
    plan.build()
    [lost] = plan.issues("user_numbers_lost")
    assert "HA Beta: nets_per_bale = 40" in lost["message"]
    assert ("nets_per_bale", "HA Beta") not in plan.rates()


def test_a_number_that_left_the_file_is_not_kept(plan: Plan) -> None:
    old = plan.villages([["HA Alpha", "S1", "V1", 900, "hilly"]], more=["Terrain"])
    plan.build()
    assert plan.finals("V1", "terrain") == ["hilly"]
    plan.villages([["HA Alpha", "S1", "V1", 900]], replaces_file_id=old)
    plan.build()
    assert "terrain" not in plan.place("V1")["numbers"]


def test_the_users_number_stays_when_the_file_loses_its_own(plan: Plan) -> None:
    old = plan.villages([["HA Alpha", "S1", "V1", 900, "hilly"]], more=["Terrain"])
    plan.build()
    plan.override("V1", "terrain", "forest")
    plan.villages([["HA Alpha", "S1", "V1", 900]], replaces_file_id=old)
    plan.build()
    terrain = plan.number("V1", "terrain")
    assert (terrain["final_value"], terrain["file_value"], terrain["source"]) == ("forest", None, None)
    assert terrain["flags"] == ["stale_user_value"]


# ---------------------------------------------------------------- checks
def test_the_plan_wins_over_the_file_and_asks_once(plan: Plan) -> None:
    """The file was made with 5.3 people per household."""
    rows = [["HA Alpha", "S1", f"V{n}", 53 * n, 10 * n] for n in range(1, 9)]
    plan.villages(rows, more=["Households"])
    plan.build()
    number = plan.number("V1", "households")
    assert (number["file_value"], number["computed_value"], number["final_value"]) == (10, 11, 11)
    [issue] = plan.issues("file_rate_differs")
    assert issue["severity"] == "warning" and issue["evidence"]["village_count"] == 8
    assert issue["suggested_fix"] == {
        "command": "set_assumption",
        "key": "people_per_household",
        "value": 5.3,
    }
    assert plan.decide(issue, "accepted").status_code == 200
    assert plan.finals("V1", "households") == [10] and plan.finals("S1", "households") == [360]
    rate = plan.rates()["people_per_household", None]
    assert (rate["value"], rate["source"], rate["is_confirmed"]) == (5.3, "user", True)
    assert "file_rate_differs" not in plan.open_issues()


def test_a_rejected_rate_stays_away_until_the_file_changes(plan: Plan) -> None:
    old = plan.villages([["HA Alpha", "S1", "V1", 5300, 1000]], more=["Households"])
    plan.build()
    plan.decide(plan.issues("file_rate_differs")[0], "rejected")
    plan.override("V1", "population", 5000)
    plan.reopen()
    plan.build()
    assert "file_rate_differs" not in plan.open_issues()
    plan.villages([["HA Alpha", "S1", "V1", 6000, 1000]], more=["Households"], replaces_file_id=old)
    plan.build()
    [open_issue, _] = plan.issues("file_rate_differs")
    assert open_issue["status"] == "open" and "fit 6 people" in open_issue["message"]


def test_rounding_is_not_another_rate(plan: Plan) -> None:
    plan.villages(
        [["HA Alpha", "S1", "V1", 902, 180], ["HA Alpha", "S1", "V2", 602, 120]], more=["Households"]
    )
    plan.build()
    assert plan.issues("file_rate_differs") == []


def test_villages_without_people(plan: Plan) -> None:
    plan.villages([["HA Alpha", "S1", "V1", 0], ["HA Alpha", "S1", "V2", 100], ["HA Beta", "S2", "V3", 0]])
    plan.build()
    [issue] = plan.issues("population_not_positive")
    assert issue["severity"] == "warning" and "2 village(s) have no people: V1, V3" in issue["message"]
    assert plan.finals("S2", "population", "nets", "bales", "teams", "trips") == [0, 0, 0, 1, 0]
    plan.override("V1", "population", 50)
    [now, before] = plan.issues("population_not_positive")
    assert "1 village(s) have no people: V3" in now["message"]
    assert (before["status"], before["decided_by"]) == ("accepted", "engine")
    plan.override("V3", "population", 50)
    assert "population_not_positive" not in plan.open_issues()


def test_the_same_village_twice_in_a_sheet(plan: Plan) -> None:
    rows = [["HA Alpha", "S1", "V1", 100], ["HA Alpha", "S1", "v1", 200], ["HA Beta", "S2", "V1", 5]]
    plan.villages(rows)
    summary = plan.build()
    assert summary["places"]["settlement"] == 3 and plan.finals("S1", "population") == [300]
    [issue] = plan.issues("duplicate_settlement")
    assert issue["severity"] == "warning" and "V1 (2 times in HA Alpha)" in issue["message"]


def test_values_of_a_site_that_differ(plan: Plan) -> None:
    rows = [["HA Alpha", "S1", "V1", 100, "motorbike"], ["HA Alpha", "S1", "V2", 100, "tricycle"]]
    plan.villages(rows, more=["Transport"])
    plan.build()
    [issue] = plan.issues("site_values_differ")
    assert "S1: motorbike / tricycle (used: motorbike)" in issue["message"]
    assert plan.finals("S1", "transport_mode") == ["motorbike"]


def test_a_site_without_a_vehicle_gets_the_default(plan: Plan) -> None:
    plan.villages([["HA Alpha", "S1", "V1", 1000]])
    plan.build()
    number = plan.number("S1", "transport_mode")
    assert (number["final_value"], number["chosen"], number["flags"]) == (
        "motorbike",
        "computed",
        ["template_default"],
    )
    assert plan.finals("S1", "trips") == [5]


def test_coordinates(plan: Plan) -> None:
    rows = [["HA Alpha", "S1", "V1", 100, 10.5, 15.25], ["HA Alpha", "S1", "V2", 100, 105, 15]]
    plan.villages(rows, more=["Latitude", "Longitude"])
    plan.build()
    good, bad = plan.place("V1"), plan.place("V2")
    assert (good["latitude"], good["longitude"], good["point_source"]) == (10.5, 15.25, "file")
    assert (bad["latitude"], bad["longitude"], bad["point_source"]) == (None, None, None)
    [issue] = plan.issues("point_unusable")
    assert issue["severity"] == "warning" and issue["evidence"]["location_ids"] == [bad["id"]]


def test_a_number_that_cannot_be_calculated_blocks_the_plan(
    plan: Plan, session_factory: sessionmaker[Session]
) -> None:
    plan.story().build()
    with session_factory() as db:
        db.execute(delete(PlanAssumption).where(PlanAssumption.key == "vehicle.motorbike.bales_per_trip"))
        db.commit()
    plan.override("Kalgoa 1", "population", 1000)
    [issue] = plan.issues("calculation_failed")
    assert issue["severity"] == "blocking" and "Site Alpha 1: trips" in issue["message"]
    assert "trips" not in plan.place("Site Alpha 1")["numbers"]
    plan.reopen()
    plan.build()  # brings back a rate that is missing
    assert "calculation_failed" not in plan.open_issues()


def test_a_plan_for_one_health_area(client: TestClient, plan_id: str, tmp_path: Any) -> None:
    use_hcm(
        client, hcm_tree(tmp_path, {"D": {"Alpha": {"V1": {}, "V2": {}}}}, ["District", "PHC", "Village"])
    )
    template = client.get("/campaign-templates").json()[0]["id"]
    body = {"name": "One area", "campaign_template_id": template, "boundary_code": "ALPHA"}
    plan = Plan(client, client.post("/microplans", json=body, headers=ME).json()["id"])
    plan.villages([["Alpha", "S1", "V1", 100], ["Alpha", "S1", "V2", 200]])
    summary = plan.build()
    assert summary["places"] == {"health_area": 1, "site": 1, "settlement": 2}
    assert [(a["name"], a["values"]["population"]) for a in summary["areas"]] == [("Alpha", 300)]
    plan.reopen()
    plan.build()
    assert len(plan.places()) == 4
