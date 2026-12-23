"""L3 over HTTP: match, decide, match again. Expected values: docs/database.md, Ch 6."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import BoundaryMatch, BoundaryMatchStatus, Microplan, MicroplanStatus
from app.adapters.hcm.boundary import HcmResponseError, StaticBoundarySource
from app.core.config import get_settings
from app.domain.actor import Actor
from app.services.boundary_matching.commands import BoundaryTools, match_places
from tests.api import ME, change_log, create_plan, issues, set_status, upload
from tests.places import HEADER, Json, Places, confirm_villages, hcm_tree, use_hcm
from tests.screen import Screen, map_messy
from tests.workbooks import xlsx


class FixedTree:
    """Any plan gets this tree, whatever its boundary code."""

    def __init__(self, source: StaticBoundarySource, nodes: list[Any]) -> None:
        self._source, self.nodes = source, nodes

    def descendants(self, root_code: str, *, fresh: bool = False) -> list[Any]:
        return self.nodes

    def node(self, code: str) -> Any:
        return self.nodes[0]

    def levels(self) -> list[str]:
        return self._source.levels()


@pytest.fixture
def places(client: TestClient, plan_id: str) -> Places:
    return Places(client, plan_id)


@pytest.fixture
def story(places: Places, screen: Screen, client: TestClient, plan_id: str) -> Places:
    """The story's file, confirmed and matched."""
    map_messy(screen, client, plan_id).confirm("messy_microplan")
    return places.match()


# ---------------------------------------------------------------- the story (Ch 6.4 and 6.5)
def test_story(story: Places, client: TestClient, plan_id: str) -> None:
    assert story.body["level_map"] == {
        "district": "District",
        "health_area": "HealthArea",
        "settlement": "Village",
    }
    assert client.get(f"/microplans/{plan_id}").json()["level_map"] == story.body["level_map"]
    expected = {  # name: (level, health area, status, code, HCM's name, score, rows)
        "HA Alpha": ("health_area", None, "matched", "TST_HA_A", "HA Alpha", 100, 3),
        "Kalgoa 1": ("settlement", "HA Alpha", "matched", "TST_A_V1", "Kalgoa 1", 100, 1),
        "Kalgoa 2": ("settlement", "HA Alpha", "matched", "TST_A_V2", "Kalgoa 2", 100, 1),
        "Dembe": ("settlement", "HA Alpha", "matched", "TST_A_V3", "Dembé", 100, 1),
        "HA Beta": ("health_area", None, "matched", "TST_HA_B", "HA Beta", 100, 3),
        "Mouroum": ("settlement", "HA Beta", "matched", "TST_B_V1", "Mouroum", 100, 1),
        "Tikem Nord": ("settlement", "HA Beta", "matched", "TST_B_V2", "Tikem-Nord", 100, 1),
        "New Settlement": ("settlement", "HA Beta", "unmatched", None, None, None, 1),
    }
    fields = ("level", "parent_name", "status", "boundary_code", "boundary_name", "score", "row_count")
    assert {p["name_in_file"]: tuple(p[f] for f in fields) for p in story.body["places"]} == expected
    assert story["Kalgoa 1"]["parent_match_id"] == story["HA Alpha"]["id"]
    assert story["Kalgoa 1"]["candidates"][1] == {
        "code": "TST_A_V2",
        "name": "Kalgoa 2",
        "score": 87.5,
        "under": "HA Alpha",
        "differs": "number",
    }
    assert story.body["places"][0]["name_in_file"] == "New Settlement"  # what is open comes first
    assert (story.body["ready"], story.body["needs_matching"]) == (False, False)
    assert story.body["counts"] == {"matched": 7, "unmatched": 1}

    issue = issues(client, plan_id)["boundary_unmatched"]
    assert (issue["severity"], issue["status"], issue["evidence"]["place_count"]) == ("blocking", "open", 1)
    assert "New Settlement" in issue["message"]
    engine = change_log(client, plan_id)[-1]
    assert (engine["actor_id"], engine["command"], engine["after"]) == (
        "engine",
        "resolve_boundary",
        "8 places",
    )
    assert engine["payload"]["counts"] == {"matched": 7, "unmatched": 1}
    assert engine["payload"]["requested_by"] == "u_91c2"

    story.resolve("New Settlement", None, note="New village, not in HCM yet")
    new = story["New Settlement"]
    assert (new["status"], new["boundary_code"], new["decided_by"]) == ("new_settlement", None, "u_91c2")
    assert story.body["ready"]
    assert issues(client, plan_id)["boundary_unmatched"]["status"] == "accepted"
    *_, closed, user = change_log(client, plan_id)
    assert (closed["command"], closed["actor_id"]) == ("decide_issue", "engine")
    assert (user["command"], user["actor_id"], user["target_id"]) == ("resolve_boundary", "u_91c2", new["id"])
    assert (user["reason"], user["issue_id"]) == ("New village, not in HCM yet", issue["id"])
    assert user["before"] == {"status": "unmatched", "boundary_code": None}
    assert user["after"] == {"status": "new_settlement", "boundary_code": None}


def test_user_picks_another_boundary(story: Places, client: TestClient, plan_id: str) -> None:
    story.resolve("New Settlement", "TST_B_V3")
    picked = story["New Settlement"]
    assert (picked["status"], picked["boundary_code"], picked["boundary_name"], picked["score"]) == (
        "user_matched",
        "TST_B_V3",
        "Tikem Sud",
        None,  # no name came close, so there is no score
    )
    story.resolve("Kalgoa 1", "TST_A_V2")  # also a match the engine was sure about
    assert story["Kalgoa 1"]["status"] == "user_matched"
    warning = issues(client, plan_id)["same_boundary"]
    assert (warning["severity"], warning["evidence"]["boundary_count"]) == ("warning", 1)
    assert "Kalgoa 1 (HA Alpha) and Kalgoa 2 (HA Alpha) = TST_A_V2" in warning["message"]
    assert story.body["ready"]  # both stay, the user was told
    story.resolve("Kalgoa 1", "TST_A_V1")
    assert issues(client, plan_id)["same_boundary"]["status"] == "accepted"


def test_matching_again_changes_nothing(story: Places, client: TestClient, plan_id: str) -> None:
    story.resolve("New Settlement", None)
    before = {p["id"]: p for p in story.body["places"]}
    story.match()
    assert {p["id"]: p for p in story.body["places"]} == before
    assert change_log(client, plan_id)[-1]["payload"]["changed"] == {}


# ---------------------------------------------------------------- the health area is not known
def test_villages_of_an_unknown_health_area_get_suggestions_only(
    client: TestClient, plan_id: str, places: Places
) -> None:
    confirm_villages(client, plan_id, [["HA Gamma", "Kalgoa 1", 900], [None, "Old Port", 100]])
    places.match()
    assert places.statuses() == {"HA Gamma": "unmatched", "Kalgoa 1": "suggested", "Old Port": "unmatched"}
    village = places["Kalgoa 1"]
    assert (village["score"], village["boundary_code"]) == (100, None)  # the same name, perhaps elsewhere
    assert village["candidates"][0]["under"] == "HA Alpha"
    assert places["Old Port"]["candidates"] == []
    assert places.body["places"][0]["name_in_file"] == "HA Gamma"  # deciding it solves the others

    places.resolve("HA Gamma", "TST_HA_A")
    assert places.statuses() == {
        "HA Gamma": "user_matched",
        "Kalgoa 1": "matched",
        "Old Port": "unmatched",
    }
    assert change_log(client, plan_id)[-1]["payload"]["villages"] == {"matched": 1, "unmatched": 1}


def test_health_area_that_hcm_does_not_have(client: TestClient, plan_id: str, places: Places) -> None:
    confirm_villages(
        client, plan_id, [["HA Gamma", "Kalgoa 1", 900], [None, "Old Port", 100], [None, "Hill View", 50]]
    )
    places.match().resolve("Hill View", "TST_B_V3")
    places.resolve("HA Gamma", None)
    assert places.statuses() == {
        "HA Gamma": "new_settlement",
        "Kalgoa 1": "suggested",  # looks like an HCM village: the user has to look
        "Old Port": "new_settlement",
        "Hill View": "user_matched",
    }
    assert (places["HA Gamma"]["decided_by"], places["Old Port"]["decided_by"]) == ("u_91c2", None)
    places.match()
    assert places["Old Port"]["status"] == "new_settlement"

    places.resolve("HA Gamma", "TST_HA_A")  # it was a mistake: only the user's own decisions stay
    assert places.statuses() == {
        "HA Gamma": "user_matched",
        "Kalgoa 1": "matched",
        "Old Port": "unmatched",
        "Hill View": "user_matched",
    }


def test_same_village_name_in_two_health_areas(
    client: TestClient, plan_id: str, places: Places, tmp_path: Path
) -> None:
    tree: Json = {"Test District": {"HA Alpha": {"Tikem": {}}, "HA Beta": {"Tikem": {}}}}
    source = hcm_tree(tmp_path, tree, ["District", "HealthArea", "Village"])
    use_hcm(client, FixedTree(source, source.descendants("TEST_DISTRICT")))
    confirm_villages(client, plan_id, [["HA Alpha", "Tikem", 10], ["HA Beta", "Tikem", 20]])
    places.match()
    codes = {places[f"{area}/Tikem"]["boundary_code"] for area in ("HA Alpha", "HA Beta")}
    assert codes == {"TIKEM", "TIKEM_2"}
    assert "same_boundary" not in issues(client, plan_id)


def test_village_without_a_health_area(client: TestClient, plan_id: str, places: Places) -> None:
    confirm_villages(client, plan_id, [[None, "Kalgoa 1", 900], ["HA Beta", "Mouroum", 10]])
    places.match()
    assert (places["Kalgoa 1"]["parent_match_id"], places["Kalgoa 1"]["status"]) == (None, "suggested")
    places.match()
    assert len(places.body["places"]) == 3  # no second row for a place without a health area
    assert not places.body["needs_matching"]


# ---------------------------------------------------------------- the files change
def test_matching_needs_a_finished_mapping(
    client: TestClient, plan_id: str, places: Places, screen: Screen
) -> None:
    assert (places.load().body["needs_matching"], places.body["ready"]) == (False, False)
    map_messy(screen, client, plan_id)
    refused = places.post()
    assert (refused.status_code, "confirm or ignore every sheet" in refused.text) == (409, True)
    screen.confirm("messy_microplan")
    assert places.load().body["needs_matching"]
    places.match()
    assert not places.body["needs_matching"]
    screen.set_column("messy_microplan", "B", "not_needed")  # the sheet waits for the user again
    assert (places.load().body["needs_matching"], places.body["ready"]) == (True, False)


def test_a_new_file_keeps_the_decisions(client: TestClient, plan_id: str, places: Places) -> None:
    rows: Any = [["HA Beta", "New Settlement", 300], [None, "Tikem", 100]]
    file = confirm_villages(client, plan_id, rows)
    places.match().resolve("New Settlement", None)
    places.resolve("Tikem", "TST_B_V3")
    gone = places["Tikem"]["id"]

    corrected = xlsx({"Villages": [HEADER, rows[0], [None, "Mouroum", 5]]})
    upload(client, plan_id, "corrected.xlsx", corrected, replaces_file_id=file["id"])
    assert not places.load().body["ready"]
    Screen(client, plan_id).propose().confirm("Villages")
    places.load()  # everything is decided, but for the old file
    assert (places.body["needs_matching"], places.body["ready"]) == (True, False)
    places.match()
    assert places.statuses() == {
        "HA Beta": "matched",
        "New Settlement": "new_settlement",
        "Mouroum": "matched",
    }
    assert places.body["ready"]
    response = client.patch(f"{places.url}/{gone}", json={"boundary_code": None}, headers=ME)
    assert (response.status_code, "no longer in the files" in response.text) == (409, True)


def test_a_boundary_disappears_from_hcm(
    client: TestClient, plan_id: str, places: Places, boundaries: StaticBoundarySource
) -> None:
    confirm_villages(client, plan_id, [["HA Beta", "Mouroum", 300], [None, "Tikem", 100]])
    places.match().resolve("Tikem", "TST_B_V3")
    tree = FixedTree(
        boundaries, [n for n in boundaries.descendants("TST_DIST") if n.code not in {"TST_B_V1", "TST_B_V3"}]
    )
    use_hcm(client, tree)
    places.match()
    assert places.statuses() == {"HA Beta": "matched", "Mouroum": "unmatched", "Tikem": "suggested"}
    assert places["Tikem"]["decided_by"] is None
    assert change_log(client, plan_id)[-1]["payload"]["changed"] == {
        places["Mouroum"]["id"]: ["TST_B_V1", None],
        places["Tikem"]["id"]: ["TST_B_V3", None],
    }
    tree.nodes = []
    refused = places.post()
    assert (refused.status_code, "does not know the boundary TST_DIST" in refused.text) == (409, True)


# ---------------------------------------------------------------- level_map
def test_the_user_corrects_the_level_map(
    client: TestClient, plan_id: str, places: Places, tmp_path: Path
) -> None:
    tree: Json = {"Test District": {"Hunsur": {"Bilikere": {"Hanagodu": {}}}}}
    source = hcm_tree(tmp_path, tree, ["District", "Block", "Zone", "Village"])
    use_hcm(client, FixedTree(source, source.descendants("TEST_DISTRICT")))
    confirm_villages(client, plan_id, [["Hunsur", "Hanagodu", 405]])
    places.match()
    assert places.body["level_map"]["health_area"] == "Zone"  # the type right above the villages
    assert places["Hunsur"]["status"] == "unmatched"
    assert client.get(f"{places.url}/types").json() == ["District", "Block", "Zone", "Village"]

    places.match({"health_area": "Block"})
    assert (places["Hunsur"]["boundary_code"], places["Hanagodu"]["boundary_code"]) == ("HUNSUR", "HANAGODU")
    assert places.match().body["level_map"]["health_area"] == "Block"  # it stays
    wrong = places.post({"health_area": "Country"})
    assert (wrong.status_code, "choose from: District, Block, Zone, Village" in wrong.text) == (422, True)
    assert places.post({"district": "Block"}).status_code == 422


# ---------------------------------------------------------------- what is refused
def test_only_boundaries_of_the_right_level(story: Places) -> None:
    for code in ("TST_HA_B", "TST_DIST", "NOWHERE"):
        refused = story.patch("New Settlement", code)
        assert (refused.status_code, "is not a Village in the area" in refused.text) == (422, True)
    assert story.load()["New Settlement"]["status"] == "unmatched"
    missing = story.client.patch(f"{story.url}/{story['New Settlement']['id']}", json={}, headers=ME)
    assert missing.status_code == 422  # null has to be said on purpose


def test_places_of_another_plan(
    story: Places,
    client: TestClient,
    session_factory: sessionmaker[Session],
    boundaries: StaticBoundarySource,
) -> None:
    with session_factory() as db:
        other = create_plan(db, boundaries, get_settings().hcm_tenant_id)
        foreign = create_plan(db, boundaries, "another-tenant")
    for plan in (other, foreign):
        set_status(session_factory, plan, MicroplanStatus.MAPPING_REVIEW)
    place = story["New Settlement"]["id"]
    body = {"boundary_code": None}
    for plan in (other, foreign):
        url = f"/microplans/{plan}/boundaries"
        assert client.patch(f"{url}/{place}", json=body, headers=ME).status_code == 404
    url = f"/microplans/{foreign}/boundaries"
    assert client.get(url).status_code == 404
    assert client.post(url, headers=ME).status_code == 404
    assert client.get(f"{url}/types").status_code == 404
    assert client.get(f"{url}/search", params={"level": "settlement", "q": "a"}).status_code == 404


def test_the_blocking_issue_cannot_be_waved_away(story: Places, client: TestClient, plan_id: str) -> None:
    issue = issues(client, plan_id)["boundary_unmatched"]
    for decision in ("accepted", "rejected"):
        refused = client.post(
            f"/microplans/{plan_id}/issues/{issue['id']}/decision", json={"decision": decision}, headers=ME
        )
        assert (refused.status_code, "decide each of its places" in refused.text) == (409, True)
    assert issues(client, plan_id)["boundary_unmatched"]["status"] == "open"


def test_nothing_changes_while_the_engine_runs(
    story: Places, plan_id: str, session_factory: sessionmaker[Session]
) -> None:
    set_status(session_factory, plan_id, MicroplanStatus.ENGINE_RUNNING)
    assert story.post().status_code == 409
    assert story.patch("New Settlement", None).status_code == 409
    assert story.load().body["counts"]["unmatched"] == 1  # looking is allowed


# ---------------------------------------------------------------- HCM does not answer
@pytest.mark.parametrize("error", [httpx.ConnectError("http://internal:8080"), HcmResponseError("path")])
def test_hcm_fails(story: Places, client: TestClient, plan_id: str, error: Exception) -> None:
    class Down:
        def descendants(self, root_code: str, *, fresh: bool = False) -> list[Any]:
            raise error

    before = change_log(client, plan_id)
    use_hcm(client, Down())
    for response in (story.post(), story.patch("New Settlement", None)):
        assert (response.status_code, response.json()) == (502, {"detail": "The HCM request failed"})
    assert change_log(client, plan_id) == before


# ---------------------------------------------------------------- pages and search
def test_pages(story: Places) -> None:
    everything = [p["id"] for p in story.body["places"]]
    pages = [story.load(offset=o, limit=3).body for o in (0, 3, 6)]
    assert [p["id"] for page in pages for p in page["places"]] == everything
    assert {page["total"] for page in pages} == {8}
    story.load(to_decide=True)
    assert (story.statuses(), story.body["total"]) == ({"New Settlement": "unmatched"}, 1)


def test_search(client: TestClient, plan_id: str, places: Places, screen: Screen) -> None:
    def search(level: str, q: str) -> Any:
        return client.get(f"{places.url}/search", params={"level": level, "q": q})

    assert search("settlement", "tik").status_code == 409  # not matched yet: the levels are not known
    map_messy(screen, client, plan_id).confirm("messy_microplan")
    places.match()
    assert search("settlement", "tik").json() == [
        {"code": "TST_B_V3", "name": "Tikem Sud", "boundary_type": "Village", "under": "HA Beta"},
        {"code": "TST_B_V2", "name": "Tikem-Nord", "boundary_type": "Village", "under": "HA Beta"},
    ]
    assert [f["code"] for f in search("health_area", "TST_HA_A").json()] == ["TST_HA_A"]
    assert search("district", "x").status_code == 422
    assert search("settlement", "").status_code == 422


# ---------------------------------------------------------------- limits and the table itself
def test_too_many_comparisons_leave_out_suggestions(
    client: TestClient,
    plan_id: str,
    places: Places,
    session_factory: sessionmaker[Session],
    boundaries: StaticBoundarySource,
) -> None:
    confirm_villages(
        client, plan_id, [["HA Gamma", "Kalgoa 1", 9], [None, "Kalgoa 2", 9], ["HA Beta", "Mouroum", 1]]
    )
    settings = get_settings().model_copy(update={"max_boundary_comparisons": 6})  # one village against six
    match_places(BoundaryTools(session_factory, boundaries, settings), plan_id, Actor.user("u_1"))
    places.load()
    assert sorted(places[v]["status"] for v in ("Kalgoa 1", "Kalgoa 2")) == ["suggested", "unmatched"]
    assert places["Mouroum"]["status"] == "matched"  # known health areas are always matched


@pytest.mark.parametrize(
    ("values", "constraint"),
    [
        ({"status": BoundaryMatchStatus.MATCHED}, "code_when_matched"),
        ({"boundary_code": "X", "boundary_name": "X"}, "code_when_matched"),
        (
            {"status": BoundaryMatchStatus.USER_MATCHED, "boundary_code": "X", "boundary_name": "X"},
            "user_is_known",
        ),
        ({"name_in_file": "HA Alpha"}, "one_row_per_place"),
    ],
)
def test_the_table_refuses_nonsense(
    story: Places, db: Session, plan_id: str, values: dict[str, Any], constraint: str
) -> None:
    row = {"level": "health_area", "name_in_file": "X", "status": BoundaryMatchStatus.UNMATCHED}
    db.add(BoundaryMatch(microplan_id=plan_id, candidates=[], row_count=1, **(row | values)))
    with pytest.raises(IntegrityError, match=constraint):
        db.flush()


def test_deleting_a_plan_deletes_its_places(story: Places, db: Session, plan_id: str) -> None:
    db.delete(db.get_one(Microplan, plan_id))
    db.flush()
    assert db.scalars(select(BoundaryMatch)).all() == []
