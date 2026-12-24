"""Where a site or a camp reaches more people (Ch 10.9)."""

from __future__ import annotations

from itertools import combinations
from typing import Any

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.adapters.geo import OpenBuildingsFile
from app.services.buildings.camps import choose, share_out
from tests.api import ME
from tests.plans import Json, Plan
from tests.roofs import Position, at, cluster, use_roofs

KALGOA: Position = (10.10, 15.20)


# ---------------------------------------------------------------- the choice
def best_possible(gains: Any, count: int) -> float:
    pairs = combinations(range(gains.shape[1]), count)
    return max(float(gains[:, list(columns)].max(axis=1).sum()) for columns in pairs)


@pytest.mark.parametrize("seed", range(60))
def test_nearly_as_good_as_trying_everything(seed: int) -> None:
    random = np.random.default_rng(seed)
    homes, spots = random.uniform(0, 20, (25, 2)), random.uniform(0, 20, (12, 2))
    people = random.integers(50, 900, 25)
    distance = np.hypot(*(homes[:, None] - spots[None]).transpose(2, 0, 1))
    gains = np.where(distance < 4, people[:, None], 0) * np.clip(4 - distance, 0, 1)
    for count, chosen in enumerate(choose(gains, 4)):
        assert len(set(chosen)) == count
        if count:
            ours = gains[:, chosen].max(axis=1).sum()
            assert ours >= 0.95 * best_possible(gains, count)


def test_exchange() -> None:
    """The best single place is not part of the best pair."""
    gains = np.array([[6.0, 10, 0], [6, 0, 10]])
    assert [sorted(c) for c in choose(gains, 3)] == [[], [0], [1, 2]]
    assert choose(np.zeros((2, 3)), 3) == [[]] and choose(np.zeros((2, 0)), 3) == [[]]


def test_share_between_areas() -> None:
    values = [[0, 50, 60], [0, 40, 80, 100], [0]]
    for total, counts in enumerate(share_out(values, 6)):
        ways = [
            values[0][a] + values[1][b] for a in range(3) for b in range(4) if a + b <= total
        ]  # everything there is
        assert values[0][counts[0]] + values[1][counts[1]] == max(ways)
        assert counts[2] == 0 and sum(counts) <= total
    assert share_out([], 2) == [[], [], []]


# ---------------------------------------------------------------- a plan
VILLAGES: dict[str, tuple[str, str, int, Position]] = {
    "Kalgoa 1": ("HA Alpha", "Site A", 900, KALGOA),
    "Dembe": ("HA Alpha", "Site A", 600, at(KALGOA, 0, 10)),
    "Kalgoa 2": ("HA Alpha", "Site A", 300, at(KALGOA, 0, 12)),
    "Mouroum": ("HA Beta", "Site B", 1200, at(KALGOA, 20)),
}


@pytest.fixture
def plan(client: TestClient, plan_id: str) -> Plan:
    plan = Plan(client, plan_id)
    rows: list[list[Any]] = [[a, s, name, n, *where] for name, (a, s, n, where) in VILLAGES.items()]
    plan.villages(rows, more=["Latitude", "Longitude"])
    plan.build()
    use_roofs(client, *(cluster(where, 10) for *_, where in VILLAGES.values()))
    plan.check_buildings()
    return plan


def camps(plan: Plan, extra: int = 5) -> Json:
    response = plan.client.get(f"{plan.url}/camps", params={"extra": extra})
    assert response.status_code == 200, response.text
    return dict(response.json())


def suggested(plan: Plan, rule: str) -> Json:
    [issue] = [i for i in plan.issues(rule) if i["status"] == "open"]
    return issue


def test_first_where_the_sites_are(plan: Plan) -> None:
    issue = suggested(plan, "site_without_position")
    assert "The position of 2 site(s) is not known: Site A, Site B." in issue["message"]
    assert camps(plan) == {"people": 0, "people_in_reach": 0, "steps": []}
    plan.put("Site A", village="Kalgoa 1")
    issue = suggested(plan, "site_without_position")
    assert "The position of 1 site(s) is not known: Site B." in issue["message"]
    assert camps(plan)["people"] == 1800  # nobody knows about the people of Site B
    plan.put("Site B", village="Mouroum")
    assert "site_without_position" not in plan.open_issues()
    assert camps(plan)["people"] == 3000


def test_add_a_camp(plan: Plan) -> None:
    plan.put("Site A", village="Kalgoa 1")
    issue = suggested(plan, "add_booth")
    assert issue["evidence"]["people_gained"] == 900
    assert issue["evidence"]["longitude"] > KALGOA[1]  # for the map
    fix = issue["suggested_fix"]
    dembe, kalgoa_2 = plan.place("Dembe")["id"], plan.place("Kalgoa 2")["id"]
    assert fix["located_in_id"] in (dembe, kalgoa_2) and set(fix["serves"]) == {dembe, kalgoa_2}
    assert fix["is_temporary"] and "900 more people within 3 km" in issue["message"]
    assert "50% of the people" in suggested(plan, "low_site_coverage")["message"]
    result = camps(plan)
    assert result["people_in_reach"] == 900
    assert [(s["extra_camps"], s["people_in_reach"]) for s in result["steps"]] == [(0, 900), (1, 1800)]

    before = len(plan.log())
    old = plan.finals("Site A", "population", "nets")
    assert plan.decide(issue, "accepted").status_code == 200
    camp = plan.place(fix["name"])
    assert camp["is_temporary"] and camp["located_in_id"] == fix["located_in_id"]
    # Everything that hangs on the people moved with them.
    assert plan.finals("Site A", "population") == [900] and plan.finals(fix["name"], "population") == [900]
    nets = plan.finals("Site A", "nets") + plan.finals(fix["name"], "nets")
    assert sum(nets) == old[1]
    assert plan.finals(fix["name"], "teams")[0] >= 1
    new = plan.log()[before:] if plan.log()[0]["seq"] == 1 else plan.log()[: len(plan.log()) - before]
    assert sorted(e["command"] for e in new if e["command"] in ("add_site", "move_settlement")) == [
        "add_site", "move_settlement", "move_settlement",
    ]  # fmt: skip
    assert {e["issue_id"] for e in new if e["command"] == "move_settlement"} == {issue["id"]}
    assert plan.colours() == {"covered": 30, "site_unknown": 10}
    assert not {"add_booth", "low_site_coverage"} & plan.open_issues()

    # It is all still there after a rebuild.
    plan.reopen()
    plan.build()
    assert plan.finals(fix["name"], "population") == [900]
    assert plan.colours() == {"covered": 30, "site_unknown": 10}


def test_a_refused_camp_does_not_come_back_somewhere_else(plan: Plan) -> None:
    """Dembe and Kalgoa 2 are equally good places for the same villages: one no is enough."""
    plan.put("Site A", village="Kalgoa 1")
    first = suggested(plan, "add_booth")
    plan.decide(first, "rejected", "no road in the rainy season")
    assert "add_booth" not in plan.open_issues()
    assert len(camps(plan)["steps"]) == 1
    plan.undo(first)
    assert suggested(plan, "add_booth")["id"] == first["id"]


def test_a_refused_camp_does_not_stop_one_for_other_villages(plan: Plan) -> None:
    plan.put("Site A", village="Kalgoa 1")
    plan.decide(suggested(plan, "add_booth"), "rejected")
    # Now the site is far from Kalgoa 1 as well, which nobody said no for.
    plan.put("Site A", village="Dembe")
    issue = suggested(plan, "add_booth")
    assert issue["suggested_fix"]["serves"] == [plan.place("Kalgoa 1")["id"]]


def test_take_a_camp_back(plan: Plan) -> None:
    """Accepted or refused: the question comes back, not the next best one."""
    plan.put("Site A", village="Kalgoa 1")
    issue = suggested(plan, "add_booth")
    trips = {t["field"]: (t["before"], t["after"]) for t in plan.preview(issue).json()["totals"]}["trips"]
    before = plan.places(limit=500)
    for decision in ("accepted", "rejected"):
        assert plan.decide(issue, decision).status_code == 200
        assert plan.undo(issue).status_code == 200
        assert suggested(plan, "add_booth")["id"] == issue["id"]
        assert plan.places(limit=500) == before
    assert plan.colours() == {"covered": 10, "too_far": 20, "site_unknown": 10}
    assert sum(plan.finals(s, "trips")[0] for s in ("Site A", "Site B")) == trips[0]


def test_the_user_puts_the_camp_elsewhere(plan: Plan) -> None:
    plan.put("Site A", village="Kalgoa 1")
    issue = suggested(plan, "add_booth")
    where = at(KALGOA, 0, 11)
    edit: Json = {"name": "School", "latitude": where[0], "longitude": where[1]}
    assert plan.decide(issue, "edited", **edit).status_code == 200
    camp = plan.place("School")
    assert camp["located_in_id"] is None and camp["longitude"] == pytest.approx(where[1])
    assert plan.finals("School", "population") == [900]


def test_only_if_it_is_worth_it(plan: Plan) -> None:
    plan.put("Site A", village="Dembe")
    assert suggested(plan, "add_booth")["evidence"]["people_gained"] == 900
    plan.override("Kalgoa 1", "population", 199)
    assert "add_booth" not in plan.open_issues()
    assert camps(plan)["steps"][1]["people_in_reach"] == 1099  # the user can still see it
    assert len(camps(plan, extra=0)["steps"]) == 1


def test_a_site_that_is_already_there(plan: Plan) -> None:
    """Costs nothing, so it comes before an extra camp."""
    plan.put("Site A", village="Kalgoa 1")
    plan.add_site("Site C", "HA Alpha", located_in_id=plan.place("Dembe")["id"])
    issues = [i for i in plan.issues("closer_site") if i["status"] == "open"]
    assert [i["message"].split(":")[0] for i in issues] == ["Dembe", "Kalgoa 2"]
    assert "add_booth" not in plan.open_issues()
    assert camps(plan)["steps"][0]["people_in_reach"] == 1800
    assert plan.decide(issues[0], "accepted").status_code == 200
    assert plan.finals("Site C", "population") == [600]
    assert plan.decide(issues[1], "rejected").status_code == 200
    # It stays with Site A, so an extra camp helps it again.
    assert "closer_site" not in plan.open_issues()
    assert suggested(plan, "add_booth")["evidence"]["people_gained"] == 300


def test_never_a_site_of_another_health_area(plan: Plan) -> None:
    plan.put("Site B", village="Mouroum")
    plan.put("Site A", latitude=11.5, longitude=15.2)
    plan.put("Dembe", latitude=VILLAGES["Mouroum"][3][0], longitude=VILLAGES["Mouroum"][3][1])
    assert plan.issues("closer_site") == []


def test_move_a_camp(plan: Plan) -> None:
    """Only one the user calls temporary: a health centre does not move."""
    plan.put("Site A", village="Dembe")
    plan.put("Site B", latitude=at(KALGOA, 40)[0], longitude=15.2)
    assert plan.issues("move_site") == []
    plan.put("Site B", is_temporary=True)
    issue = suggested(plan, "move_site")
    assert "Site B: 0 people" in issue["message"] and "1,200. Place: Mouroum" in issue["message"]
    [extra] = [i for i in plan.issues("add_booth") if i["status"] == "open"]
    assert extra["evidence"]["place"] == "Kalgoa 1"  # moving is enough for Mouroum
    assert plan.decide(issue, "accepted").status_code == 200
    site = plan.place("Site B")
    assert site["located_in_id"] == plan.place("Mouroum")["id"] and site["is_temporary"]
    assert "move_site" not in plan.open_issues()


def test_a_camp_the_user_leaves_where_it_is(plan: Plan) -> None:
    plan.put("Site B", latitude=at(KALGOA, 40)[0], longitude=15.2, is_temporary=True)
    plan.decide(suggested(plan, "move_site"), "rejected")
    assert "move_site" not in plan.open_issues()
    assert suggested(plan, "add_booth")["evidence"]["place"] == "Mouroum"  # then it needs another one


def test_a_camp_between_villages_nobody_has(client: TestClient, plan_id: str) -> None:
    """A group of buildings can be the best place; the camp is a pin then."""
    plan = Plan(client, plan_id)
    west, east, middle = at(KALGOA, 0, -2.6), at(KALGOA, 0, 2.6), KALGOA
    far = at(KALGOA, 15)
    rows: list[list[Any]] = [
        ["HA Alpha", "Site A", "Kalgoa 1", 500, *west],
        ["HA Alpha", "Site A", "Dembe", 500, *east],
        ["HA Alpha", "Site A", "Kalgoa 2", 100, *far],
    ]
    plan.villages(rows, more=["Latitude", "Longitude"])
    plan.build()
    use_roofs(
        client,
        cluster(west, 9, step_km=0.01),
        cluster(east, 9, step_km=0.01),
        cluster(middle, 12, step_km=0.001),
    )
    plan.check_buildings()
    plan.put("Site A", village="Kalgoa 2")
    issue = suggested(plan, "add_booth")
    assert issue["evidence"]["people_gained"] == 1000
    assert issue["suggested_fix"]["latitude"] == pytest.approx(middle[0], abs=1e-4)
    assert plan.decide(issue, "accepted").status_code == 200
    assert plan.place(issue["suggested_fix"]["name"])["located_in_id"] is None
    assert plan.colours() == {"covered": 18, "gap": 12}


def test_a_village_without_buildings_is_a_point(plan: Plan) -> None:
    plan.add_village("New", "HA Alpha", "Site A", 400, latitude=KALGOA[0], longitude=at(KALGOA, 0, 25)[1])
    plan.put("Site A", village="Kalgoa 1")
    places = {i["evidence"]["place"] for i in plan.issues("add_booth") if i["status"] == "open"}
    assert "New" in places


def test_names_that_are_taken(plan: Plan) -> None:
    plan.put("Site A", village="Kalgoa 1")
    name = suggested(plan, "add_booth")["suggested_fix"]["name"]
    plan.add_site(name, "HA Alpha")
    assert suggested(plan, "add_booth")["suggested_fix"]["name"] == f"{name} 2"


def test_story(client: TestClient, plan_id: str, buildings: OpenBuildingsFile) -> None:
    plan = Plan(client, plan_id)
    plan.golden()
    plan.shapes()
    plan.check_buildings()
    plan.story().build()
    plan.put("Site Alpha 1", village="Kalgoa 1")
    plan.put("Site Beta 1", village="Mouroum")
    assert [(s["people_in_reach"], s["share"]) for s in camps(plan)["steps"]] == [
        (2888, 0.725), (3488, 0.876), (3820, 0.959), (3981, 1.0),
    ]  # fmt: skip
    assert {i["evidence"]["place"] for i in plan.issues("add_booth")} == {"Dembe", "Tikem Nord"}


def test_off(plan: Plan, client: TestClient) -> None:
    client.delete(f"{plan.url}/buildings", headers=ME)
    assert camps(plan)["steps"] == [] and "site_without_position" not in plan.open_issues()
    assert client.get(f"{plan.url}/camps", params={"extra": 21}).status_code == 422
