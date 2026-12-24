"""Accepted answers become a plan like any other (docs/database.md, Ch 14.8)."""

from __future__ import annotations

from typing import Any

from fastapi.testclient import TestClient

from app.adapters.db.models import MicroplanStatus
from tests.api import change_log
from tests.collecting import ALPHA_ANSWER, BETA_ANSWER, STANDARD, Collecting, answers, village
from tests.plans import Plan

FIELDS = ("population", "households", "nets")
SITE_FIELDS = ("population", "bales", "teams", "trips", "transport_mode")


def numbers(plan: Plan) -> dict[tuple[str, str], list[Any]]:
    """What the plan says about every place, without its ids."""
    said = {}
    for place in plan.places(limit=500):
        values = plan.place(place["name"])["numbers"]
        said[place["level"], place["name"]] = [
            place["boundary_code"],
            *((f, v["final_value"], v["file_value"], v["chosen"]) for f, v in sorted(values.items())),
        ]
    return said


def test_the_same_data_by_file_and_by_form_gives_the_same_plan(
    client: TestClient, plan_id: str, collecting: Collecting
) -> None:
    collecting.ready()
    collecting.answered("HA Alpha", ALPHA_ANSWER)
    collecting.answered("HA Beta", BETA_ANSWER)
    from_form = collecting.build_from_answers()

    by_file = Plan(client, plan_id)
    more = ["Distance (km)", "Transport"]
    alpha: list[list[Any]] = [
        ["HA Alpha", "Site Alpha 1", "Kalgoa 1", 900, 0, "Motorbike"],
        ["HA Alpha", "Site Alpha 1", "Kalgoa 2", 831, 2.5, "Motorbike"],
        ["HA Alpha", "Site Alpha 2", "Dembé", 455, None, None],
    ]
    beta: list[list[Any]] = [
        ["HA Beta", "Site Beta 1", "Mouroum", 1200, None, "Pickup"],
        ["HA Beta", "Site Beta 1", "Tikem-Nord", 640, None, "Pickup"],
    ]
    by_file.villages(alpha + beta, more=more)
    from_file = by_file.build()

    assert numbers(collecting) == numbers(by_file)
    assert from_form["totals"] == from_file["totals"]
    assert len(numbers(collecting)) == 11
    assert collecting.failed() == [] == by_file.failed()  # all final checks, the lineage of every number too


def test_a_number_can_be_followed_back_to_the_answer(collecting: Collecting) -> None:
    collecting.ready().answered("HA Alpha", ALPHA_ANSWER)
    collecting.build_from_answers()
    [file] = collecting.client.get(f"{collecting.url}/files").json()
    assert (file["file_type"], file["original_name"]) == ("form", "Answer of HA Alpha, round 1")
    number = collecting.number("Kalgoa 2", "population")
    assert number["file_value"] == 831
    assert (number["source"]["file"], number["source"]["text"]) == (file["original_name"], 831)
    assert "Test Person" not in str(file)


def test_areas_without_an_accepted_answer_are_a_question(collecting: Collecting) -> None:
    collecting.ready()
    response = collecting.post_from_answers()
    assert response.status_code == 409 and "accept at least one" in response.json()["detail"]
    collecting.answered("HA Alpha", ALPHA_ANSWER)
    collecting.field("HA Beta").submitted(BETA_ANSWER)  # sent, but nobody looked at it
    collecting.build_from_answers()
    collecting.golden()
    assert "HA Beta" not in collecting.names()
    [issue] = collecting.issues("area_missing_from_file")
    assert "Accept its answer and build the plan again" in issue["message"]
    assert {n: a["in_plan"] for n, a in collecting.areas().items()} == {"HA Alpha": True, "HA Beta": False}


def test_a_late_answer_joins_and_the_changes_of_the_planner_stay(collecting: Collecting) -> None:
    collecting.ready().answered("HA Alpha", ALPHA_ANSWER)
    collecting.build_from_answers()
    collecting.override("Kalgoa 1", "population", 1040)
    collecting.answered("HA Beta", BETA_ANSWER)
    collecting.build_from_answers()
    assert collecting.finals("Kalgoa 1", "population") == [1040]
    assert collecting.finals("Mouroum", "population") == [1200]
    assert len(collecting.client.get(f"{collecting.url}/files").json()) == 2  # Alpha was not taken again


def test_a_corrected_answer_replaces_the_first_one(collecting: Collecting) -> None:
    collecting.ready()
    collecting.answered("HA Alpha", ALPHA_ANSWER)
    collecting.answered("HA Beta", BETA_ANSWER)
    collecting.build_from_answers()
    collecting.send_back("HA Alpha")
    collecting.build_from_answers()  # without it, until it is right
    assert "Kalgoa 1" not in collecting.names() and "Mouroum" in collecting.names()

    corrected = answers(
        {"TST_A_V1": village(950, "Site Alpha 1"), "TST_A_V2": village(831, "Site Alpha 1")},
        sites=[{"name": "Site Alpha 1"}],
        empty=["TST_A_V3"],
    )
    collecting.answered("HA Alpha", corrected)
    collecting.build_from_answers()
    assert collecting.finals("Kalgoa 1", "population") == [950]
    assert "Dembé" not in collecting.names()
    files = {f["original_name"]: f for f in collecting.client.get(f"{collecting.url}/files").json()}
    second = files["Answer of HA Alpha, round 2"]
    assert files["Answer of HA Alpha, round 1"]["replaced_by_file_id"] == second["id"]
    assert collecting.failed() == []


def test_a_village_where_nobody_lives_asks_only_once_more(collecting: Collecting) -> None:
    collecting.ready().answered("HA Beta", BETA_ANSWER)
    collecting.build_from_answers()
    collecting.golden()
    [issue] = collecting.issues("missing_from_file")
    assert "says that nobody lives there" in issue["message"]
    assert issue["evidence"]["said_empty"]


def test_new_villages_and_own_questions_reach_the_plan(collecting: Collecting) -> None:
    own = [{"label": "Mobile network", "kind": "yes_no"}, {"label": "Market day", "kind": "text"}]
    collecting.ready(own=own)
    answer = ALPHA_ANSWER | {
        "villages": ALPHA_ANSWER["villages"]
        | {"TST_A_V1": village(900, "Site Alpha 1", own_1=True, own_2="Monday")},
        "new_villages": [
            {"name": "New Hamlet", "population": 60, "site": "Site Alpha 2", "own_1": False}
            | {"lat": 10.12, "lon": 15.21}
        ],
    }
    collecting.answered("HA Alpha", answer)
    collecting.build_from_answers()
    assert collecting.place("Kalgoa 1")["extras"] == {"Mobile network": "Yes", "Market day": "Monday"}
    hamlet = collecting.place("New Hamlet")
    assert (hamlet["extras"], hamlet["boundary_code"]) == ({"Mobile network": "No"}, None)
    assert (hamlet["latitude"], hamlet["longitude"], hamlet["parent_name"]) == (10.12, 15.21, "HA Alpha")
    assert collecting.place("Kalgoa 1")["latitude"] is None  # the form did not ask it there
    assert collecting.failed() == []


def test_a_quick_form_and_a_position(collecting: Collecting) -> None:
    collecting.ready(["population", "lat", "lon"])
    collecting.answered(
        "HA Alpha",
        answers(
            {"TST_A_V1": village(900, lat=10.5, lon=-15.25), "TST_A_V2": village(5), "TST_A_V3": village(7)}
        ),
    )
    collecting.build_from_answers()
    place = collecting.place("Kalgoa 1")
    assert (place["latitude"], place["longitude"], place["point_source"]) == (10.5, -15.25, "file")
    assert "HA Alpha (site)" in collecting.names()  # nobody was asked, so one for the whole area


def test_a_final_plan_must_be_reopened_first(collecting: Collecting) -> None:
    collecting.ready().answered("HA Alpha", ALPHA_ANSWER)
    collecting.build_from_answers()
    assert collecting.failed() == []
    response = collecting.post_from_answers()
    assert response.status_code == 409 and "final" in response.json()["detail"]
    status = collecting.client.get(collecting.url).json()["status"]
    assert status == MicroplanStatus.FINAL.value


def test_the_history_of_a_build(collecting: Collecting) -> None:
    collecting.ready(STANDARD).answered("HA Alpha", ALPHA_ANSWER)
    collecting.build_from_answers()
    [entry] = [e for e in change_log(collecting.client, collecting.plan_id) if e["command"] == "use_answers"]
    assert entry["after"] == "1 health areas"
    assert entry["payload"] == {
        "added": ["TST_HA_A"],
        "left_out": [],
        "without_an_answer": ["TST_HA_B"],
    }
