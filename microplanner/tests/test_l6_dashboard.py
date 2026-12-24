"""The districts overview: the plan next to every source, per health area (Ch 10.12)."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.adapters.geo import OpenBuildingsFile, RasterGrid
from app.core.config import get_settings
from tests.api import ME
from tests.plans import Json, Plan
from tests.workbooks import Rows

MISSING = "missing_from_file"


@pytest.fixture
def story(client: TestClient, plan_id: str, worldpop: RasterGrid, buildings: OpenBuildingsFile) -> Plan:
    """Ch 10.12: every source loaded, and the user said where the two sites stand."""
    plan = Plan(client, plan_id).story()
    plan.build()
    plan.golden()
    plan.shapes()
    plan.check_buildings()
    plan.put("Site Alpha 1", village="Kalgoa 1")
    plan.put("Site Beta 1", village="Mouroum")
    return plan


def row(dashboard: Json, name: str) -> Json:
    if dashboard["total"]["name"] == name:
        return dict(dashboard["total"])
    [found] = [a for a in dashboard["areas"] if a["name"] == name]
    return dict(found)


def figures(area: Json) -> tuple[object, ...]:
    """The columns of the worked example, in its order."""

    def source(s: Json | None) -> tuple[float, float | None] | None:
        return None if s is None else (s["value"], s["gap_percent"])

    return (
        area["people"],
        source(area["registered"]),
        (area["villages_missing"], area["people_missing"]),
        source(area["worldpop"]),
        area["buildings"],
        source(area["building_people"]),
        area["in_reach"],
        area["attention"],
    )


# ---------------------------------------------------------------- the story
def test_story(story: Plan) -> None:
    """The table of Ch 10.12."""
    board = story.dashboard()
    assert (board["is_built"], board["gap_limit_percent"]) == (True, 15)
    assert board["sources"] == ["hcm_golden_set", "worldpop", "google_open_buildings"]
    assert [a["name"] for a in board["areas"]] == ["HA Beta", "HA Alpha"]  # the largest gap first

    beta, alpha, total = row(board, "HA Beta"), row(board, "HA Alpha"), row(board, "Test District")
    assert figures(beta) == (1950, (2140, 9.7), (1, 470), (2380, 22.1), 417, (1668, -14.5), 0.806, "act")
    assert figures(alpha) == (2331, (2475, 6.2), (0, 0), (2610, 12.0), 618, (2472, 6.0), 0.696, "check")
    assert figures(total) == (4281, (4615, 7.8), (1, 470), (4990, 16.6), 1035, (4140, -3.3), 0.74, "act")

    assert beta["reasons"] == [
        "1 to decide", "1 village(s) of the last campaign missing", "WorldPop +22.1%", "1 warning(s)",
    ]  # fmt: skip
    assert alpha["reasons"] == ["70% of the buildings in reach of their site", "1 warning(s)"]
    assert beta["largest_gap"] == {"source": "WorldPop", "percent": 22.1}
    assert alpha["largest_gap"] == {"source": "WorldPop", "percent": 12.0}
    assert (beta["villages"], beta["sites"], total["villages"], total["sites"]) == (3, 1, 6, 2)


def test_every_building_counts_once(story: Plan) -> None:
    """In a village of the plan: for its health area. Nobody's, or of another village: only for the plan."""
    board = story.dashboard()
    areas = [row(board, name)["buildings_by_status"] for name in ("HA Alpha", "HA Beta")]
    assert areas == [{"covered": 430, "too_far": 188}, {"covered": 336, "too_far": 81}]
    assert row(board, "Test District")["buildings_by_status"] == story.colours()


def test_issues_count_for_the_area_of_their_place(story: Plan) -> None:
    """The whole plan has every open issue; an area those about itself, its villages and its sites."""
    open_ones = [i for i in story.client.get(f"{story.url}/issues").json() if i["status"] == "open"]
    board = story.dashboard()
    assert sum(board["total"]["open_issues"].values()) == len(open_ones)
    area = story.place("HA Beta")["id"]
    beta = {area} | {p["id"] for p in story.places() if p["parent_id"] == area}
    about_beta = [i for i in open_ones if i["location_id"] in beta]
    assert sum(row(board, "HA Beta")["open_issues"].values()) == len(about_beta)


def test_accepting_the_missing_village(story: Plan) -> None:
    """Ch 10.12: Tikem Sud added, HA Beta has nothing to decide any more and agrees with WorldPop."""
    [missing] = story.issues(MISSING)
    story._ok(story.decide(missing, "accepted"))
    beta = row(story.dashboard(), "HA Beta")
    assert (beta["villages_missing"], beta["worldpop"]["gap_percent"], beta["attention"]) == (
        0,
        -1.7,
        "check",
    )
    assert "blocking" not in beta["open_issues"]


def test_the_largest_gap_comes_first(story: Plan) -> None:
    """Also before an area with something to decide: that one says so in its own row."""
    story.rate("people_per_building", 1, area="HA Alpha")
    first, second = story.dashboard()["areas"]
    assert (first["name"], first["attention"], first["largest_gap"]["source"]) == (
        "HA Alpha",
        "check",
        "buildings",
    )
    assert first["largest_gap"]["percent"] < -70  # too few people is as far away as too many
    assert (second["name"], second["attention"]) == ("HA Beta", "act")


# ---------------------------------------------------------------- sources that are not there
def test_nothing_loaded(client: TestClient, plan_id: str) -> None:
    """Empty, never 0: nobody compared anything yet."""
    plan = Plan(client, plan_id).story()
    plan.build()
    board = plan.dashboard()
    assert board["sources"] == []
    for area in [board["total"], *board["areas"]]:
        assert (area["registered"], area["worldpop"], area["buildings"], area["in_reach"]) == (None,) * 4
        assert area["attention"] == "fine" and area["reasons"] == [] and area["largest_gap"] is None
    assert row(board, "HA Alpha")["people"] == 2331


def test_only_the_households(client: TestClient, plan_id: str) -> None:
    plan = Plan(client, plan_id).story()
    plan.build()
    plan.golden()
    board = plan.dashboard()
    assert board["sources"] == ["hcm_golden_set"]
    total = board["total"]
    assert (total["registered"]["value"], total["worldpop"], total["buildings"]) == (4615, None, None)


def test_before_the_build(client: TestClient, plan_id: str) -> None:
    board = Plan(client, plan_id).dashboard()
    assert (board["is_built"], board["areas"], board["total"]["people"]) == (False, [], 0)


def test_another_plan_is_not_found(client: TestClient) -> None:
    assert client.get("/microplans/mp_000000000000/dashboard").status_code == 404


# ---------------------------------------------------------------- the same limits as the issues
def test_the_area_s_own_people_per_building(story: Plan) -> None:
    """A rate set for one health area counts there (Ch 9)."""
    story.rate("people_per_building", 5, area="HA Alpha")
    assert row(story.dashboard(), "HA Alpha")["building_people"]["value"] == 618 * 5
    assert row(story.dashboard(), "HA Beta")["building_people"]["value"] == 417 * 4


def test_the_gap_limit_is_the_issues_one(story: Plan, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "source_gap_percent", 25)
    board = story.dashboard()
    assert board["gap_limit_percent"] == 25
    assert not any("WorldPop" in r for r in row(board, "HA Beta")["reasons"])


def test_the_reach_limit_is_the_issues_one(story: Plan, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "min_site_coverage", 0.6)
    alpha = row(story.dashboard(), "HA Alpha")
    assert alpha["reasons"] == ["1 warning(s)"] and alpha["attention"] == "check"


def test_a_plan_of_one_health_area(client: TestClient, plan_id: str, worldpop: RasterGrid) -> None:
    """The plan and its only health area are the same place in HCM: WorldPop stands next to both."""
    template = client.get("/campaign-templates").json()[0]["id"]
    body = {"name": "One area", "campaign_template_id": template, "boundary_code": "TST_HA_A"}
    created = client.post("/microplans", json=body, headers=ME)
    assert created.status_code == 201, created.text
    plan = Plan(client, created.json()["id"])
    rows: Rows = [
        ["HA Alpha", "Site A", "Kalgoa 1", 900, 10.100, 15.200],
        ["HA Alpha", "Site A", "Kalgoa 2", 1431, 10.120, 15.215],
    ]
    plan.villages(rows, more=["Latitude", "Longitude"])
    plan.build()
    board = plan.dashboard()
    [area] = board["areas"]
    assert area["worldpop"] is not None
    assert area["worldpop"] == board["total"]["worldpop"]
