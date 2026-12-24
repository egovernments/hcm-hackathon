"""Every building gets one owner and one colour, whichever village you look at (Ch 10.9)."""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import Building, MicroplanStatus
from app.adapters.geo import OpenBuildingsFile, Roof
from app.core.config import get_settings
from app.services.buildings.flat import NOBODY, FlatMap, nearest
from tests.api import ME, set_status
from tests.plans import Json, Plan
from tests.roofs import Position, at, cluster, use_roofs
from tests.shapes import feature, geojson, square, squares

KALGOA: Position = (10.10, 15.20)
DEMBE = at(KALGOA, east_km=6)
MOUROUM = at(KALGOA, north_km=12)


# ---------------------------------------------------------------- distances
def test_the_nearest_place() -> None:
    flat = FlatMap(10)
    points = flat.metres([at(KALGOA, 0, 1), at(KALGOA, 0, 4), at(KALGOA, 0, 30)])
    places = flat.metres([None, KALGOA, DEMBE, KALGOA])
    assert nearest(points, places, 2100).tolist() == [1, 2, NOBODY]  # two at one spot: the first
    assert nearest(points[:0], places, 2100).tolist() == []


def test_as_good_as_comparing_every_pair() -> None:
    random = np.random.default_rng(7)
    points, places = random.uniform(0, 10_000, (400, 2)), random.uniform(0, 10_000, (30, 2))
    distance = np.hypot(*(points[:, None] - places[None]).transpose(2, 0, 1))
    expected = np.where(distance.min(axis=1) <= 900, distance.argmin(axis=1), NOBODY)
    assert nearest(points, places, 900).tolist() == expected.tolist()


def test_metres_and_back() -> None:
    flat = FlatMap(10.1)
    [here, there] = flat.metres([KALGOA, at(KALGOA, 3, 4)])
    assert np.hypot(*(there - here)) == pytest.approx(5000, rel=0.01)
    assert flat.position(there) == pytest.approx(at(KALGOA, 3, 4))


# ---------------------------------------------------------------- the story
# PostGIS on the globe, against our own distances on a flat map.
OUT_OF_REACH = text("""
    SELECT b.status, ST_Distance(b.point::geography, site.point::geography) > 3000 AS is_far, count(*)
    FROM building b JOIN location village ON village.id = b.location_id
    JOIN location site ON site.id = village.served_by_id
    GROUP BY 1, 2 ORDER BY 1, 2
""")


def test_story(client: TestClient, plan_id: str, db: Session, buildings: OpenBuildingsFile) -> None:
    """All data first, then the build. Ch 10.9 has the same numbers."""
    plan = Plan(client, plan_id)
    plan.golden()
    plan.shapes()
    before = plan.check_buildings()
    assert before["is_on"] and before["dataset"] is None and set(before["counts"].values()) == {0}
    plan.story().build()

    seen = plan.buildings()
    assert seen["dataset"]["record_count"] == 1260 == sum(seen["counts"].values())
    assert seen["dataset"]["skipped"] == {"too_small": 25, "uncertain": 18}
    assert (seen["dataset"]["data_year"], seen["dataset"]["licence"]) == (2023, "CC BY 4.0")
    # Tikem Sud is not in the plan, 60 are the neighbour's, and 48 stand between the villages.
    assert plan.colours() == {"site_unknown": 1035, "not_in_plan": 117, "outside_plan": 60, "gap": 48}
    assert seen["villages_without_buildings"] == ["New Settlement"]

    plan.put("Site Alpha 1", village="Kalgoa 1")
    plan.put("Site Beta 1", village="Mouroum")
    colours = plan.colours()
    assert colours == {"covered": 766, "too_far": 269, "not_in_plan": 117, "outside_plan": 60, "gap": 48}
    assert db.execute(OUT_OF_REACH).all() == [("covered", False, 766), ("too_far", True, 269)]
    entry = next(e for e in plan.log() if e["command"] == "read_buildings")
    assert (entry["actor_type"], entry["after"]) == ("system", "1260 buildings")

    # A bigger reach, for one health area only.
    plan.rate("site_reach_km", 6, area="HA Alpha")
    assert plan.colours()["too_far"] < colours["too_far"]
    plan.rate("site_reach_km", None, area="HA Alpha")
    assert plan.colours() == colours


# ---------------------------------------------------------------- small plans
@pytest.fixture
def plan(client: TestClient, plan_id: str) -> Plan:
    """Three villages with a position; the site of the first two stands in Kalgoa 1."""
    plan = Plan(client, plan_id)
    rows: list[list[Any]] = [
        ["HA Alpha", "Site A", "Kalgoa 1", 900, *KALGOA],
        ["HA Alpha", "Site A", "Dembe", 600, *DEMBE],
        ["HA Beta", "Site B", "Mouroum", 1200, *MOUROUM],
    ]
    plan.villages(rows, more=["Latitude", "Longitude"])
    plan.build()
    plan.put("Site A", village="Kalgoa 1")
    return plan


def test_a_neighbours_building_is_no_gap(plan: Plan, client: TestClient) -> None:
    """What this layer is for: whichever village is on the screen, the colours are the same."""
    between = at(KALGOA, east_km=3)
    use_roofs(
        client, cluster(KALGOA, 5), cluster(DEMBE, 4), cluster(between, 3, step_km=0.001), cluster(MOUROUM, 2)
    )
    plan.check_buildings()
    assert plan.colours() == {"covered": 5, "too_far": 4, "site_unknown": 2, "gap": 3}

    def near(name: str, km: float) -> dict[str, int]:
        seen = plan.points(around=plan.place(name)["id"], km=km).json()
        counts = dict.fromkeys(seen["statuses"], 0)
        for _, _, status in seen["points"]:
            counts[seen["statuses"][status]] += 1
        assert sum(counts.values()) == seen["total"]
        return {status: n for status, n in counts.items() if n}

    assert near("Kalgoa 1", 1) == {"covered": 5}
    assert near("Kalgoa 1", 4) == {"covered": 5, "gap": 3}
    assert near("Kalgoa 1", 7) == {"covered": 5, "gap": 3, "too_far": 4}  # Dembe's are not red
    assert near("Dembe", 7) == near("Kalgoa 1", 7)


def test_with_outlines(plan: Plan, client: TestClient) -> None:
    """A village ends at its outline. The nearest village does not get what is behind it."""
    behind = at(KALGOA, north_km=1.5)
    neighbour = at(KALGOA, north_km=-3)
    roofs = [cluster(KALGOA, 5), cluster(behind, 3), cluster(neighbour, 2), cluster(DEMBE, 4)]
    use_roofs(client, *roofs)
    plan.check_buildings()
    assert plan.colours() == {"covered": 8, "too_far": 4}  # 3 km away: not in a circle, and outside all
    plan.shapes(squares(TST_A_V1=(*KALGOA, 2), NEXT_V1=(*neighbour, 2), TST_DIST=(*KALGOA, 30)))
    # Dembe has no outline, so it is still a circle.
    assert plan.colours() == {"covered": 5, "gap": 3, "outside_plan": 2, "too_far": 4}
    plan.remove_shapes()
    assert plan.colours() == {"covered": 8, "too_far": 4}


def test_a_site_in_a_village_with_only_an_outline(client: TestClient, plan_id: str) -> None:
    """No file has coordinates. The site stands at the middle of the buildings of its village."""
    plan = Plan(client, plan_id)
    plan.villages([["HA Alpha", "Site A", "Kalgoa 1", 900], ["HA Alpha", "Site A", "Dembe", 600]])
    plan.build()
    plan.shapes(squares(TST_A_V1=(*KALGOA, 2), TST_A_V3=(*DEMBE, 2)))
    use_roofs(client, cluster(KALGOA, 5), cluster(DEMBE, 4))
    plan.check_buildings()
    assert plan.colours() == {"site_unknown": 9}
    plan.put("Site A", village="Kalgoa 1")
    assert plan.colours() == {"covered": 5, "too_far": 4}
    assert plan.points(around=plan.place("Site A")["id"], km=1).json()["total"] == 5


def test_a_building_in_two_outlines(plan: Plan, client: TestClient) -> None:
    """The smaller one of ours; a neighbour only if nobody of ours has it."""
    use_roofs(client, cluster(at(KALGOA, 0.5), 3))
    neighbour = (*at(KALGOA, 1.1), 1.4)  # the smallest of the three, and it has the roofs too
    plan.check_buildings()
    for a, b, owner in ((2, 4, "Kalgoa 1"), (4, 2, "Dembe")):
        used = plan.shapes(squares(TST_A_V1=(*KALGOA, a), TST_A_V3=(*KALGOA, b), NEXT_V1=neighbour))
        assert used["record_count"] == 3
        assert sum(plan.colours().values()) == 3
        empty = plan.buildings()["villages_without_buildings"]
        assert owner not in empty and len(empty) == 2


def test_a_village_the_plan_does_not_have(plan: Plan, client: TestClient) -> None:
    use_roofs(client, cluster(KALGOA, 5), cluster(at(KALGOA, 4), 6))
    plan.check_buildings()
    plan.shapes(squares(TST_A_V1=(*KALGOA, 2), TST_A_V2=(*at(KALGOA, 4), 2)))
    assert plan.colours() == {"covered": 5, "not_in_plan": 6}
    plan.add_village("Kalgoa 2", "HA Alpha", "Site A", 300, boundary_code="TST_A_V2")
    assert plan.colours() == {"covered": 5, "too_far": 6}  # at once, without reading the file again
    assert plan.remove("Kalgoa 2").status_code == 204
    assert plan.colours() == {"covered": 5, "not_in_plan": 6}


def test_only_the_golden_set_knows_the_village(plan: Plan, client: TestClient) -> None:
    where = at(KALGOA, 5)
    use_roofs(client, cluster(where, 6))
    plan.check_buildings()
    assert plan.colours() == {"gap": 6}
    rows = [f"TST_A_V2,{where[0]:.5f},{where[1]:.5f},5"] * 5
    plan.golden("\n".join(["boundary_code,latitude,longitude,people", *rows]).encode())
    assert plan.colours() == {"not_in_plan": 6}
    plan.remove_golden()
    assert plan.colours() == {"gap": 6}


def test_changes_to_the_plan(plan: Plan, client: TestClient) -> None:
    gap = at(KALGOA, 6)
    use_roofs(client, cluster(KALGOA, 5), cluster(DEMBE, 4), cluster(gap, 3))
    plan.check_buildings()
    assert plan.colours() == {"covered": 5, "too_far": 4, "gap": 3}
    plan.add_site("Camp", "HA Alpha", located_in_id=plan.place("Dembe")["id"])
    assert plan.colours()["too_far"] == 4  # it is not the site of Dembe yet
    plan.move("Dembe", "Camp")
    assert plan.colours() == {"covered": 9, "gap": 3}
    plan.add_village("New", "HA Alpha", "Site A", 50, latitude=gap[0], longitude=gap[1])
    assert plan.colours() == {"covered": 9, "too_far": 3}
    before = plan.colours()
    plan.reopen()
    plan.build()
    assert plan.colours() == before


def test_an_outline_of_a_part_of_a_village(client: TestClient, plan_id: str, tmp_path: Any) -> None:
    """HCM can have a level below the villages. Its outlines count for the village."""
    from tests.places import hcm_tree, use_hcm  # noqa: PLC0415 - only this test has its own tree

    tree: dict[str, Any] = {"TST DIST": {"HA Alpha": {"Kalgoa": {"Quarter 1": {}, "Quarter 2": {}}}}}
    use_hcm(client, hcm_tree(tmp_path, tree, ["District", "HealthArea", "Village", "Quarter"]))
    plan = Plan(client, plan_id)
    plan.villages([["HA Alpha", "Site A", "Kalgoa", 900]])
    plan.build()
    east = at(KALGOA, 0, 2)
    use_roofs(client, cluster(KALGOA, 5), cluster(east, 4))
    plan.check_buildings()
    parts = {"QUARTER_1": (*KALGOA, 1.0), "QUARTER_2": (*east, 1.0)}
    plan.shapes(squares(**parts, HA_ALPHA=(*KALGOA, 10)))
    assert plan.colours() == {"site_unknown": 9}
    assert plan.buildings()["villages_without_buildings"] == []


def test_two_villages_with_one_code(plan: Plan, client: TestClient, db: Session) -> None:
    db.execute(text("UPDATE location SET boundary_code = 'TST_A_V1' WHERE name = 'Dembe'"))
    db.commit()
    use_roofs(client, cluster(KALGOA, 5), cluster(DEMBE, 4))
    plan.check_buildings()
    plan.shapes(squares(TST_A_V1=(*KALGOA, 2), TST_DIST=(*KALGOA, 30)))
    assert sum(plan.colours().values()) == 9


# ---------------------------------------------------------------- where to look
def test_the_area_between_the_villages(plan: Plan, client: TestClient) -> None:
    """Far outside nobody can say whose building it is, so it is not counted at all."""
    inside, outside = at(KALGOA, 5, 1), at(KALGOA, -5)
    use_roofs(client, cluster(inside, 3), cluster(outside, 7))
    plan.check_buildings()
    assert plan.colours() == {"gap": 3}
    plan.shapes(squares(TST_A_V1=(*KALGOA, 1), TST_DIST=(*KALGOA, 30)))  # now the district says it is ours
    assert plan.colours() == {"gap": 10}


def test_roofs_that_do_not_count(plan: Plan, client: TestClient) -> None:
    bad = [Roof(*KALGOA, 9.9, 0.9), Roof(*KALGOA, 50.0, 0.69), Roof(*KALGOA, 5.0, 0.1)]
    use_roofs(client, cluster(KALGOA, 5), [*bad, Roof(*KALGOA, 10.0, 0.7)])
    seen = plan.check_buildings()
    assert seen["counts"]["covered"] == 6
    assert seen["dataset"]["skipped"] == {"too_small": 1, "uncertain": 2}


def test_what_can_go_wrong(plan: Plan, client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    """The plan is built all the same, and an issue says why there are no colours."""

    def problem() -> str:
        seen = plan.check_buildings()
        assert seen["is_on"] and seen["dataset"] is None and seen["villages_without_buildings"] == []
        [issue] = plan.issues("buildings_not_read")
        assert (issue["status"], issue["severity"]) == ("open", "warning")
        return str(issue["evidence"]["problem"])

    use_roofs(client, cluster((40, 40), 5))
    assert "no building in the area" in problem()
    use_roofs(client, cluster(KALGOA, 5))
    monkeypatch.setattr(get_settings(), "max_buildings", 4)
    assert "more than 4 buildings" in problem()
    monkeypatch.setattr(get_settings(), "max_buildings", 5)
    plan.check_buildings()
    assert "buildings_not_read" not in plan.open_issues()

    client.app.state.roofs = None  # type: ignore[attr-defined]
    plan.reopen()
    plan.build()
    assert "no file" in plan.issues("buildings_not_read")[0]["message"]


def test_no_village_has_a_position(client: TestClient, plan_id: str, buildings: OpenBuildingsFile) -> None:
    plan = Plan(client, plan_id).story()
    plan.build()
    plan.check_buildings()
    assert "not known where to look" in plan.issues("buildings_not_read")[0]["message"]


# ---------------------------------------------------------------- on and off
def test_switch(plan: Plan, client: TestClient, db: Session) -> None:
    assert plan.post_buildings().status_code == 409  # this server has no file
    assert client.delete(f"{plan.url}/buildings", headers=ME).status_code == 409  # it is off
    assert plan.buildings()["is_on"] is False and plan.points().json()["points"] == []
    use_roofs(client, cluster(KALGOA, 5))
    plan.check_buildings()
    plan.check_buildings()  # again: read again
    switches = [e for e in plan.log() if e["command"] == "set_reference_sources"]
    assert [e["after"] for e in switches] == [["hcm_golden_set", "worldpop", "google_open_buildings"]]
    assert list(plan.datasets()) == ["google_open_buildings"]
    assert {k: r["value"] for (k, _), r in plan.rates().items() if r["category"] == "coverage"} == {
        "site_reach_km": 3, "people_per_building": 4,
    }  # fmt: skip

    response = client.delete(f"{plan.url}/buildings", headers=ME)
    assert response.json()["is_on"] is False
    assert db.scalar(select(func.count()).select_from(Building)) == 0 and plan.datasets() == {}


def test_on_by_itself_until_somebody_stops_it(plan: Plan, client: TestClient) -> None:
    """A build checks every plan with the buildings of the server."""
    use_roofs(client, cluster(KALGOA, 5))
    plan.reopen()
    plan.build()
    assert plan.buildings()["is_on"] and len(plan.points().json()["points"]) == 5
    [switch] = [e for e in plan.log() if e["command"] == "set_reference_sources"]
    assert switch["actor_type"] == "system"

    assert client.delete(f"{plan.url}/buildings", headers=ME).status_code == 200
    plan.reopen()
    plan.build()
    assert plan.buildings()["is_on"] is False


def test_not_when_the_plan_is_final(
    plan: Plan, client: TestClient, session_factory: sessionmaker[Session]
) -> None:
    use_roofs(client, cluster(KALGOA, 5))
    set_status(session_factory, plan.plan_id, MicroplanStatus.FINAL)
    assert plan.post_buildings().status_code == 409


def test_points_page_by_page(plan: Plan, client: TestClient) -> None:
    use_roofs(client, cluster(KALGOA, 5))
    plan.check_buildings()
    first, second = (plan.points(offset=o, limit=3).json() for o in (0, 3))
    assert (first["total"], len(first["points"]), len(second["points"])) == (5, 3, 2)
    assert first["points"][0] == [KALGOA[0], KALGOA[1], 0]
    assert plan.points(around="loc_nowhere").status_code == 404
    assert plan.points(around=plan.place("Site B")["id"]).status_code == 409  # nobody knows where it is
    assert plan.points(limit=50_001).status_code == 422


def test_around_a_village_with_an_outline_only(client: TestClient, plan_id: str) -> None:
    plan = Plan(client, plan_id)
    plan.villages([["HA Alpha", "Site A", "Kalgoa 1", 900]])
    plan.build()
    use_roofs(client, cluster(KALGOA, 5))
    plan.check_buildings()
    plan.shapes(squares(TST_A_V1=(*KALGOA, 2)))
    assert plan.points(around=plan.place("Kalgoa 1")["id"], km=0.5).json()["total"] == 5


def test_the_package_names_the_sources(plan: Plan, client: TestClient) -> None:
    """Google asks for it (CC BY 4.0)."""
    use_roofs(client, cluster(KALGOA, 5))
    plan.check_buildings()
    plan.shapes(geojson(feature("TST_A_V1", square(*KALGOA, 2))), licence="ODbL")
    plan.put("Site A", is_temporary=True)
    assert plan.failed() == []
    package: Json = plan.package()
    sources = {d["source"]: d["licence"] for d in package["quality"]["outside_data"]}
    assert sources == {"google_open_buildings": "CC BY 4.0", "boundary_shapes": "ODbL"}
    [site] = [s for s in package["geography"]["sites"] if s["name"] == "Site A"]
    assert site["is_temporary"] and site["located_in_id"] == plan.place("Kalgoa 1")["id"]


def test_only_known_statuses(plan: Plan, client: TestClient, db: Session) -> None:
    use_roofs(client, cluster(KALGOA, 1))
    plan.check_buildings()
    with pytest.raises(IntegrityError, match="ck_building_status"):
        db.execute(text("UPDATE building SET status = 'pink'"))
