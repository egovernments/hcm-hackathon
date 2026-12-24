"""The plan next to outside data: gaps, missing villages and what accepting does (Ch 10.7, 10.8)."""

from __future__ import annotations

import io
from pathlib import Path
from typing import Any, cast

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import MicroplanStatus, ReferencePoint
from app.adapters.geo import RasterGrid
from app.adapters.storage import LocalFileStore
from app.core.config import get_settings
from app.core.errors import ConflictError
from app.domain.actor import Actor
from app.domain.package import MicroplanPackage
from app.services.planning.build import build_plan
from tests.api import set_status
from tests.plans import Json, Plan
from tests.workbooks import Rows

VILLAGE_GAP, MISSING, AREA_MISSING, AREA_GAP = (
    "source_gap_golden", "missing_from_file", "area_missing_from_file", "area_gap_worldpop",
)  # fmt: skip
A, B = "HA Alpha", "HA Beta"
CODES = {
    "Kalgoa 1": "TST_A_V1", "Kalgoa 2": "TST_A_V2", "Dembe": "TST_A_V3",
    "Mouroum": "TST_B_V1", "Tikem Nord": "TST_B_V2", "Tikem Sud": "TST_B_V3",
}  # fmt: skip


def households(*rows: tuple[Any, ...]) -> bytes:
    """(village, people), or with latitude and longitude after it."""
    lines = ["boundary_code,people,latitude,longitude"]
    lines += [",".join([CODES.get(r[0], r[0]), *map(str, r[1:])]) for r in rows]
    return "\n".join(lines).encode()


@pytest.fixture(autouse=True)
def one_household_is_enough(monkeypatch: pytest.MonkeyPatch) -> None:
    """Here one row of a file stands for a whole village."""
    monkeypatch.setattr(get_settings(), "min_households", 1)


@pytest.fixture
def plan(client: TestClient, plan_id: str) -> Plan:
    """The story, built."""
    built = Plan(client, plan_id).story()
    built.build()
    return built


def open_ones(plan: Plan, rule: str) -> list[Json]:
    return [i for i in plan.issues(rule) if i["status"] == "open"]


def messages(plan: Plan, rule: str) -> list[str]:
    return sorted(i["message"] for i in open_ones(plan, rule))


# ---------------------------------------------------------------- the story
def test_story_villages(plan: Plan) -> None:
    """Ch 10.7."""
    dataset = plan.golden()
    assert (dataset["record_count"], dataset["skipped"], dataset["loaded_by"]) == (924, {}, "u_91c2")
    assert plan.gaps("hcm_golden_set") == {
        "Kalgoa 1": (1040, 15.6),
        "Kalgoa 2": (845, 1.7),
        "Dembé": (590, -1.7),
        "Mouroum": (1230, 2.5),
        "Tikem-Nord": (440, -2.2),
        "Tikem Sud": (470, None),
    }
    [gap] = plan.issues(VILLAGE_GAP)
    kalgoa = plan.place("Kalgoa 1")
    assert gap["message"] == (
        "Kalgoa 1: 900 people in the plan, 1,040 registered in 2025 (+15.6%). Accept to use 1,040."
    )
    assert (gap["type"], gap["severity"], gap["location_id"]) == ("source_gap", "warning", kalgoa["id"])
    assert gap["dedupe_key"] == f"source_gap_golden:{kalgoa['id']}:population:1040"
    assert gap["evidence"] | {"reference_value_id": ""} == {
        "ours": 900,
        "baseline": {
            "source": "hcm_golden_set", "year": 2025, "value": 1040, "households": 208, "health_area": A,
        },
        "gap_percent": 15.6,
        "threshold_percent": 15,
        "reference_value_id": "",
    }  # fmt: skip
    [missing] = plan.issues(MISSING)
    assert (missing["type"], missing["severity"]) == ("problem", "blocking")
    assert missing["location_id"] == plan.place(B)["id"]
    assert missing["message"] == (
        "Tikem Sud (HA Beta): 470 people registered in 2025, but the plan does not have it. "
        "Accept to add it, served by Site Beta 1. "
        "First make sure that it is not one of these, which HCM does not know: New Settlement."
    )
    assert plan.failed() == ["no_blocking_issues"]


def test_story_areas(plan: Plan, worldpop: RasterGrid) -> None:
    """Ch 10.8. The people that live further than 2 km from every village are not counted."""
    plan.golden()
    assert plan.gaps("worldpop") == {A: (2610, 12.0), B: (2380, 22.1), "Test District": (4990, 16.6)}
    assert messages(plan, AREA_GAP) == [
        "HA Beta: the villages add up to 1,950 people, WorldPop estimates about 2,380 (+22.1%). "
        "Not in the plan: Tikem Sud (470 people in 2025).",
        "Test District: the villages add up to 4,281 people, WorldPop estimates about 4,990 (+16.6%). "
        "Not in the plan: Tikem Sud (470 people in 2025).",
    ]
    assert {(i["severity"], i["suggested_fix"]) for i in plan.issues(AREA_GAP)} == {("info", None)}
    dataset = plan.datasets()["worldpop"]
    assert (dataset["licence"], dataset["data_year"], dataset["sha256"], dataset["loaded_by"]) == (
        "CC BY 4.0", 2025, worldpop.sha256, "engine",
    )  # fmt: skip


def test_our_own_number_stands_next_to_theirs(plan: Plan, worldpop: RasterGrid) -> None:
    plan.golden()
    ours = {(r["boundary_name"], r["source"]): r["plan_value"] for r in plan.comparison(limit=500)}
    assert ours["Kalgoa 1", "hcm_golden_set"] == 900
    assert ours["Tikem Sud", "hcm_golden_set"] is None  # the plan does not have it
    assert (ours[B, "worldpop"], ours["Test District", "worldpop"]) == (1950, 4281)
    plan.override("Kalgoa 1", "population", 1000)
    ours = {(r["boundary_name"], r["source"]): r["plan_value"] for r in plan.comparison(limit=500)}
    assert (ours["Kalgoa 1", "hcm_golden_set"], ours["Test District", "worldpop"]) == (1000, 4381)


def test_what_a_decision_also_answers(plan: Plan, worldpop: RasterGrid) -> None:
    plan.golden()
    area = next(i for i in plan.issues(AREA_GAP) if "HA Beta" in i["message"])
    seen = plan.preview(plan.issues(MISSING)[0]).json()
    assert area["id"] in seen["closes"] and seen["opens"] == []
    assert area["id"] in {i["id"] for i in open_ones(plan, AREA_GAP)}  # only a preview


def test_story_decisions(plan: Plan, worldpop: RasterGrid) -> None:
    """Accept both: the sums fit WorldPop now, so its notes close without anyone touching them."""
    plan.golden()
    plan._ok(plan.decide(plan.issues(VILLAGE_GAP)[0], "accepted", "Golden set is more recent"))
    assert plan.finals("Kalgoa 1", "population") == [1040]
    assert plan.finals("Site Alpha 1", "population", "bales", "days") == [2471, 25, 6]  # urban
    plan._ok(plan.decide(plan.issues(MISSING)[0], "accepted"))
    added = plan.place("Tikem Sud")
    assert (added["boundary_code"], added["numbers"]["population"]["final_value"]) == ("TST_B_V3", 470)
    assert added["point_source"] == "golden_set"
    assert plan.gaps("worldpop") == {A: (2610, 5.6), B: (2380, -1.7), "Test District": (4990, 2.0)}
    assert plan.gaps("hcm_golden_set")["Tikem Sud"] == (470, 0)
    assert {i["status"] for i in plan.issues(AREA_GAP)} == {"accepted"}
    assert {i["decided_by"] for i in plan.issues(AREA_GAP)} == {"engine"}
    assert plan.failed() == []
    assert plan.checks()["coverage"]["actual"] == {"villages": 7, "matched_to_hcm": 6, "on_the_map": 6}


def test_loaded_before_the_plan_is_built(client: TestClient, plan_id: str, worldpop: RasterGrid) -> None:
    """The order of the story: data first, then the plan."""
    plan = Plan(client, plan_id)
    plan.golden()
    assert (plan.comparison(), list(plan.datasets())) == ([], ["hcm_golden_set"])
    plan.story()
    assert plan.comparison() == []
    plan.build()
    assert plan.open_issues() >= {VILLAGE_GAP, MISSING, AREA_GAP}
    [entry] = [e for e in plan.log() if e["command"] == "compare_sources"]
    assert entry["payload"] == {
        "golden_set_villages": 6, "households_not_in_a_village": 0, "villages_too_small_to_show": 0,
        "worldpop_areas": 3,
    }  # fmt: skip


def test_the_missing_places_come_first(plan: Plan, worldpop: RasterGrid) -> None:
    plan.golden()
    rows = plan.comparison()
    assert [r["boundary_name"] for r in rows[:4]] == ["Tikem Sud", B, "Test District", "Kalgoa 1"]
    assert (rows[0]["location_id"], rows[3]["location_name"]) == (None, "Kalgoa 1")
    assert [r["boundary_name"] for r in plan.comparison(offset=1, limit=1)] == [B]


def test_nothing_to_compare_with(plan: Plan) -> None:
    assert (plan.comparison(), plan.datasets()) == ([], {})
    assert plan.open_issues().isdisjoint({VILLAGE_GAP, MISSING, AREA_MISSING, AREA_GAP})
    assert "compare_sources" not in {e["command"] for e in plan.log()}


# ---------------------------------------------------------------- villages
def test_only_a_higher_number_can_be_accepted(plan: Plan) -> None:
    """The last campaign may have missed people."""
    plan.golden(households(("Kalgoa 1", 700), ("Dembe", 800)))
    low, high = sorted(plan.issues(VILLAGE_GAP), key=lambda i: str(i["message"]), reverse=True)
    assert low["message"].startswith("Kalgoa 1: 900 people in the plan, 700 registered in 2025 (-22.2%). ")
    assert low["suggested_fix"] is None
    assert high["suggested_fix"]["value"] == 800


def test_the_limit_is_fifteen_percent(plan: Plan) -> None:
    plan.golden(households(("Dembe", 690), ("Tikem Nord", 518), ("Mouroum", 1000), ("Mouroum", 20)))
    assert plan.gaps("hcm_golden_set") == {
        "Dembé": (690, 15), "Tikem-Nord": (518, 15.1), "Mouroum": (1020, -15),
    }  # fmt: skip
    assert [m.split(":")[0] for m in messages(plan, VILLAGE_GAP)] == ["Tikem Nord"]


def test_a_village_without_people(plan: Plan) -> None:
    plan.override("Dembe", "population", 0)
    plan.golden(households(("Dembe", 590)))
    [issue] = plan.issues(VILLAGE_GAP)
    assert issue["message"] == "Dembe: 0 people in the plan, 590 registered in 2025. Accept to use 590."
    assert plan.gaps("hcm_golden_set") == {"Dembé": (590, None)}


def test_two_villages_of_the_file_with_one_boundary(client: TestClient, plan_id: str) -> None:
    plan = Plan(client, plan_id)
    plan.villages([[A, "Site A", "Dembe", 300], [A, "Site A", "Dembe", 200]])
    plan.build()
    plan.golden(households(("Dembe", 500)))
    assert plan.issues(VILLAGE_GAP) == []  # together they fit
    plan.golden(households(("Dembe", 900)))
    [issue] = plan.issues(VILLAGE_GAP)
    assert "500 people in the plan" in issue["message"]
    assert "2 villages with this HCM boundary" in issue["message"]
    assert issue["suggested_fix"] is None  # which of the two?


def test_a_rejected_gap_stays_away_until_the_data_changes(plan: Plan) -> None:
    plan.golden()
    plan._ok(plan.decide(plan.issues(VILLAGE_GAP)[0], "rejected", "Many people moved away"))
    plan.golden()
    assert open_ones(plan, VILLAGE_GAP) == []
    plan.golden(households(("Kalgoa 1", 1000), ("Kalgoa 1", 300)))
    assert len(messages(plan, VILLAGE_GAP)) == 1


def test_edit_the_suggested_number(plan: Plan) -> None:
    plan.golden()
    plan._ok(plan.decide(plan.issues(VILLAGE_GAP)[0], "edited", value=1000))
    assert plan.finals("Kalgoa 1", "population") == [1000]
    assert plan.gaps("hcm_golden_set")["Kalgoa 1"] == (1040, 4)


# ---------------------------------------------------------------- missing villages
def test_a_village_added_by_hand_is_no_longer_missing(plan: Plan) -> None:
    plan.golden()
    plan.add_village("Tikem Sud", B, "Site Beta 1", 450, boundary_code="TST_B_V3")
    [issue] = plan.issues(MISSING)
    assert (issue["status"], issue["decided_by"]) == ("accepted", "engine")
    plan.remove("Tikem Sud")
    assert [i["status"] for i in plan.issues(MISSING)] == ["open"]
    assert plan.gaps("hcm_golden_set")["Tikem Sud"] == (470, None)


def test_the_site_of_the_nearest_village(client: TestClient, plan_id: str) -> None:
    plan = Plan(client, plan_id)
    plan.villages([[B, "Far", "Mouroum", 100], [B, "Near", "Tikem Nord", 100], [B, "Far", "V3", 100]])
    plan.build()
    where = [("Mouroum", 100, 10.0, 15.0), ("Tikem Nord", 100, 10.4, 15.0), ("Tikem Sud", 60, 10.3, 15.0)]
    plan.golden(households(*where))
    [issue] = plan.issues(MISSING)
    assert issue["suggested_fix"] == {
        "command": "add_settlement", "name": "Tikem Sud", "health_area_id": plan.place(B)["id"],
        "served_by_id": plan.place("Near")["id"], "population": 60, "boundary_code": "TST_B_V3",
    }  # fmt: skip
    # Without positions: the site that serves most villages of the area.
    plan.golden(households(("Tikem Sud", 61)))
    assert "served by Far" in messages(plan, MISSING)[0]


def test_it_may_be_there_under_another_name(client: TestClient, plan_id: str) -> None:
    plan = Plan(client, plan_id)
    plan.villages([[B, "Site B", "Mouroum", 100], [B, "Site B", "Quite Another", 60]])
    plan.build()
    plan.golden(households(("Tikem Sud", 60)))
    assert messages(plan, MISSING)[0].endswith("which HCM does not know: Quite Another.")


def test_a_health_area_that_is_not_in_the_file_is_one_question(client: TestClient, plan_id: str) -> None:
    plan = Plan(client, plan_id)
    plan.villages(
        [[A, "Site A", "Kalgoa 1", 1040], [A, "Site A", "Kalgoa 2", 845], [A, "Site A", "Dembe", 590]]
    )
    plan.build()
    plan.golden()
    assert plan.issues(MISSING) == []
    [issue] = plan.issues(AREA_MISSING)
    assert issue["severity"] == "warning"
    assert issue["message"].startswith(
        "HA Beta: the plan has nothing from this health area, but 2,140 people in 3 village(s) were"
    )
    assert plan.failed() == []


# ---------------------------------------------------------------- WorldPop
def test_positions_in_the_file_are_enough(client: TestClient, plan_id: str, worldpop: RasterGrid) -> None:
    plan = Plan(client, plan_id)
    rows: Rows = [
        [A, "Site A", "Kalgoa 1", 900, 10.100, 15.200],
        [A, "Site A", "Kalgoa 2", 831, 10.120, 15.215],
        [A, "Site A", "Not in HCM", 600, 10.080, 15.240],
    ]
    plan.villages(rows, more=["Latitude", "Longitude"])
    plan.build()
    assert plan.gaps("worldpop") == {A: (2610, 12.0), "Test District": (2610, 12.0)}
    assert list(plan.datasets()) == ["worldpop"]
    assert plan.place("Kalgoa 1")["point_source"] == "file"
    plan.golden(households(("Kalgoa 1", 900, 10.300, 15.300)))
    kalgoa = plan.place("Kalgoa 1")  # what the file says stays
    assert (kalgoa["latitude"], kalgoa["longitude"], kalgoa["point_source"]) == (10.1, 15.2, "file")


def test_a_plan_without_worldpop(
    plan: Plan, worldpop: RasterGrid, session_factory: sessionmaker[Session]
) -> None:
    with session_factory.begin() as db:
        db.execute(text("UPDATE microplan SET reference_sources = '{hcm_golden_set}'"))
    plan.golden()
    assert list(plan.datasets()) == ["hcm_golden_set"]


def test_too_few_people_on_the_map(client: TestClient, plan_id: str, worldpop: RasterGrid) -> None:
    """WorldPop counts around the villages we can place, so the others would look like a gap."""
    plan = Plan(client, plan_id)
    rows: Rows = [[A, "Site A", "Kalgoa 1", 6900, 10.100, 15.200], [A, "Site A", "V2", 3100, None, None]]
    plan.villages(rows, more=["Latitude", "Longitude"])
    plan.build()
    assert plan.gaps("worldpop")[A][1] is None
    assert plan.issues(AREA_GAP) == []
    plan.override("Kalgoa 1", "population", 7300)  # now 70% of the people are on the map
    assert len(messages(plan, AREA_GAP)) == 2


def test_more_people_than_worldpop(plan: Plan, worldpop: RasterGrid) -> None:
    plan.golden()
    plan.override("Dembe", "population", 3000)
    [alpha] = [m for m in messages(plan, AREA_GAP) if m.startswith(A)]
    assert alpha.endswith("(-44.8%). Check for villages that are counted twice.")


def test_a_map_of_another_country(client: TestClient, plan_id: str, worldpop: RasterGrid) -> None:
    plan = Plan(client, plan_id)
    plan.villages([[A, "Site A", "Kalgoa 1", 900, -30.0, 140.0]], more=["Latitude", "Longitude"])
    plan.build()
    assert plan.datasets() == {}


# ---------------------------------------------------------------- load, build and take out again
def test_a_rebuild_compares_again(plan: Plan, worldpop: RasterGrid) -> None:
    plan.golden()
    plan._ok(plan.decide(plan.issues(MISSING)[0], "accepted"))
    before = {r["boundary_name"]: r["gap_percent"] for r in plan.comparison()}
    plan.reopen()
    plan.build()
    assert {r["boundary_name"]: r["gap_percent"] for r in plan.comparison()} == before
    # Its position is still the one of the households, not one the user has set.
    assert {p["point_source"] for p in map(plan.place, CODES)} == {"golden_set"}
    assert plan.place("New Settlement")["point_source"] is None


def test_new_data_replaces_the_old(plan: Plan, session_factory: sessionmaker[Session]) -> None:
    plan.golden()
    plan.golden(
        households(("Dembe", 5, 10.5, 15.5), ("Dembe", 7, 10.7, 15.7), ("Dembe", 4, 0, 90)), year=2026
    )
    assert plan.gaps("hcm_golden_set") == {"Dembé": (16, -97.3)}
    dembe = plan.place("Dembe")
    assert (dembe["latitude"], dembe["longitude"]) == (10.5, 15.7)  # the middle one, not the average
    assert plan.place("Kalgoa 1")["latitude"] is None
    assert plan.datasets()["hcm_golden_set"]["data_year"] == 2026
    assert open_ones(plan, MISSING) == []
    with session_factory() as db:
        assert db.scalar(select(func.count()).select_from(ReferencePoint)) == 3
    entry = [e for e in plan.log() if e["command"] == "load_reference_data"][-1]
    assert (entry["before"], entry["after"], entry["actor_id"]) == ("LLIN 2025", "LLIN 2025", "u_91c2")


def test_take_the_data_out_again(plan: Plan, worldpop: RasterGrid) -> None:
    plan.golden()
    plan._ok(plan.decide(plan.issues(VILLAGE_GAP)[0], "accepted"))
    assert plan.remove_golden().status_code == 204
    assert (plan.comparison(), plan.datasets()) == ([], {})  # no positions any more: no WorldPop either
    assert plan.place("Dembe")["point_source"] is None
    assert plan.open_issues().isdisjoint({VILLAGE_GAP, MISSING, AREA_GAP})
    assert plan.finals("Kalgoa 1", "population") == [1040]  # what was accepted stays
    assert plan.remove_golden().status_code == 404


def test_data_taken_out_while_the_mapping_is_open(plan: Plan) -> None:
    plan.golden()
    plan.reopen()
    plan.remove_golden()
    assert plan.place("Dembe")["point_source"] is None
    plan.build()
    assert plan.open_issues().isdisjoint({VILLAGE_GAP, MISSING})


def test_households_that_are_in_no_village(plan: Plan) -> None:
    """Registered for the whole health area: they can't be compared with a village."""
    plan.golden(households(("Dembe", 590), ("TST_HA_A", 5), ("ELSEWHERE", 5)))
    assert plan.datasets()["hcm_golden_set"]["skipped"] == {"not_in_the_area_of_the_plan": 1}
    assert plan.gaps("hcm_golden_set") == {"Dembé": (590, -1.7)}
    assert plan.log()[-1]["payload"]["households_not_in_a_village"] == 1


def test_a_village_with_few_households_shows_nothing(plan: Plan, monkeypatch: pytest.MonkeyPatch) -> None:
    """Four families are almost a record about each of them: no number, no position and no question."""
    monkeypatch.setattr(get_settings(), "min_households", 5)
    four, five = [("Tikem Sud", 6, 10.3, 15.0)] * 4, [("Dembe", 118, 10.08, 15.24)] * 5
    plan.golden(households(*four, *five, *[("Kalgoa 1", 3, 10.1, 15.2)] * 4))
    assert plan.gaps("hcm_golden_set") == {"Dembé": (590, -1.7)}
    assert open_ones(plan, MISSING) == []
    assert plan.place("Dembe")["point_source"] == "golden_set"
    assert plan.place("Kalgoa 1")["latitude"] is None
    payload = plan.log()[-1]["payload"]
    assert (payload["villages_too_small_to_show"], payload["households_not_in_a_village"]) == (2, 0)


@pytest.mark.parametrize("status", [MicroplanStatus.FINAL, MicroplanStatus.ENGINE_RUNNING])
def test_a_closed_plan(plan: Plan, session_factory: sessionmaker[Session], status: MicroplanStatus) -> None:
    set_status(session_factory, plan.plan_id, status)
    assert plan.post_golden(households(("Dembe", 5))).status_code == 409
    assert plan.remove_golden().status_code == 409


def test_a_file_that_cannot_be_used_changes_nothing(plan: Plan) -> None:
    plan.golden()
    before = plan.comparison()
    assert plan.post_golden(b"code,lat\nV1,1").status_code == 422
    assert plan.post_golden(households(("Dembe", 5)), label="  ").status_code == 422
    assert plan.post_golden(households(("Dembe", 5)), year=1999).status_code == 422
    assert plan.comparison() == before


def test_a_file_that_is_too_large(plan: Plan, monkeypatch: pytest.MonkeyPatch) -> None:
    data = households(("Dembe", 590))
    monkeypatch.setattr(get_settings(), "max_upload_bytes", len(data))
    assert plan.post_golden(data).status_code == 201
    assert plan.post_golden(data + b"\n").status_code == 413


# ---------------------------------------------------------------- who they are, and who answers
def test_nothing_about_the_people_is_kept(
    plan: Plan, session_factory: sessionmaker[Session], file_store: LocalFileStore, tmp_path: Path
) -> None:
    """An export of HCM with names in it: they are nowhere, and neither is the exact position (D8)."""
    plan.golden(
        b"head,phone,localityCode,lat,lng,memberCount\nInvented Name,0001112,TST_A_V3,10.08077,15.24099,590"
    )
    with session_factory() as db:
        tables = db.scalars(text("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")).all()
        rows = " ".join(
            str(row)
            for t in tables
            if t != "spatial_ref_sys"
            for row in db.execute(text(f'SELECT * FROM "{t}"'))
        )
        where = db.execute(select(func.ST_Y(ReferencePoint.point), func.ST_X(ReferencePoint.point))).one()
    assert "TST_A_V3" in rows
    assert not any(secret in rows for secret in ("Invented", "0001112", "10.08077"))
    assert tuple(where) == (10.081, 15.241)
    kept = [f.read_bytes() for f in tmp_path.rglob("*") if f.is_file()]
    assert kept
    assert not any(b"Invented" in data for data in kept)


class NoHcm:
    """HCM does not answer."""

    def __getattr__(self, name: str) -> Any:
        raise httpx.ConnectError("no answer")


def test_hcm_is_only_asked_when_it_is_needed(plan: Plan) -> None:
    app = cast(FastAPI, plan.client.app)
    plan.reopen()
    hcm, app.state.boundaries = app.state.boundaries, NoHcm()
    plan.build()  # nothing to compare with
    app.state.boundaries = hcm
    plan.golden()
    plan.reopen()
    app.state.boundaries = NoHcm()
    assert plan.post_build().status_code == 502
    assert plan.post_golden(households(("Dembe", 5))).status_code == 502
    app.state.boundaries = hcm
    plan.build()
    assert plan.open_issues() >= {VILLAGE_GAP, MISSING}


def test_data_that_arrives_while_the_build_waits_for_hcm(
    plan: Plan, session_factory: sessionmaker[Session]
) -> None:
    plan.golden()
    plan.reopen()
    with session_factory() as db, pytest.raises(ConflictError, match="try again"):
        build_plan(db, plan.plan_id, Actor.user("u1"))  # collected before the data was there


# ---------------------------------------------------------------- the files of the final plan
def test_the_package_names_the_sources(plan: Plan, worldpop: RasterGrid) -> None:
    plan.golden(households(("Dembe", 590)), label="LLIN 2025 registrations (synthetic)")
    assert plan.failed() == []
    package = plan.package()
    MicroplanPackage.model_validate(package)
    assert [
        (d["source"], d["label"], d["data_year"], d["licence"]) for d in package["quality"]["outside_data"]
    ] == [("hcm_golden_set", "LLIN 2025 registrations (synthetic)", 2025, None)]  # no positions: no WorldPop

    plan.reopen_review()
    plan.golden()
    plan._ok(plan.decide(plan.issues(MISSING)[0], "accepted"))
    assert plan.failed() == []
    sources = plan.package(version=2)["quality"]["outside_data"]
    assert [(d["source"], d["licence"]) for d in sources] == [
        ("hcm_golden_set", None),
        ("worldpop", "CC BY 4.0"),
    ]
    book = load_workbook(io.BytesIO(plan.download("xlsx", 2).content))
    rows = list(book["Outside data"].iter_rows(values_only=True))
    assert rows[0] == ("Source", "What", "Year", "Records", "Licence")
    assert rows[1] == ("Hcm golden set", "LLIN 2025", 2025, 924, None)
    assert (rows[2][0], rows[2][4]) == ("Worldpop", "CC BY 4.0")
