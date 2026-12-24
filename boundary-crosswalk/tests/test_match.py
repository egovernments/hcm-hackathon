"""Matching the places of two trees by the overlap of their shapes."""

import json

import pytest
from fastapi.testclient import TestClient

import app.main as main
from app.cache import TreeCache
from app.errors import CrosswalkError
from app.geometry import read_shape
from app.schemas import MatchRequest
from app.service import Crosswalk
from app.settings import ROOT, SettingsError, load_settings
from app.similarity import Pair, _place, choose, score_pairs
from tests.test_service import CheckedSource

SEED = {"SEED_DIR": "seed-villages"}
ASK = {
    "tenantId": "villages",
    "first": {"hierarchyType": "ADMIN"},
    "second": {"hierarchyType": "HEALTH"},
}


def make(env=None):
    settings = load_settings({**SEED, **(env or {})})
    source = CheckedSource(ROOT / "seed-villages")
    return Crosswalk(settings, source, TreeCache(8, 900)), source


def match(env=None, token="administrator", **change):
    service, _ = make(env)
    return service.match(MatchRequest(**{"RequestInfo": {"authToken": token}, **ASK, **change}))


def pairs(rows):
    return {(row["boundaryCode"], row["similarBoundaryCode"]): row["confidence"] for row in rows}


def square(west, south, side=0.016):
    east, north = west + side, south + side
    ring = [[west, south], [east, south], [east, north], [west, north], [west, south]]
    return {"type": "Polygon", "coordinates": [ring]}


def score(first, second):
    one = _place("A", read_shape(first, 5000))
    other = _place("B", read_shape(second, 5000))
    found = score_pairs([one], [other], load_settings({}))
    return found[0].confidence if found else None


def test_the_same_shape_scores_one_and_a_shifted_one_its_shared_area_over_the_combined_area():
    assert pairs(match()["matches"]) == {
        ("A01", "H01"): 1.0,
        ("A04", "H04"): 1.0,  # the same area drawn in two halves
        ("A02", "H02"): pytest.approx(0.884, abs=0.01),
        ("A05", "H05"): pytest.approx(0.859, abs=0.01),  # one of the two leaves out a hole
    }


@pytest.mark.parametrize("latitude", [2, 25, 60])
@pytest.mark.parametrize("side", [0.002, 0.016, 0.3])
@pytest.mark.parametrize("shift", [0.02, 0.1, 0.2])
def test_the_score_holds_for_any_size_and_latitude(latitude, side, shift):
    exact = (1 - shift) / (1 + shift)
    found = score(square(10, latitude, side), square(10 + shift * side, latitude, side))
    assert found == pytest.approx(exact, abs=0.02)


def test_a_small_place_inside_a_large_one_is_not_the_same_place():
    assert score(square(2, 2, 0.016), square(2, 2, 0.05)) is None
    assert score(square(2, 2), square(2.016, 2)) is None  # neighbours that only touch


def test_a_pair_below_the_level_is_left_for_a_person():
    answer = match()
    (row,) = answer["review"]
    assert (row["boundaryCode"], row["similarBoundaryCode"]) == ("A03", "H03")
    assert row["confidence"] == pytest.approx(0.684, abs=0.01) and "too small" in row["reason"]
    assert answer["unmatched"] == {"first": ["A03", "A06"], "second": ["H03", "H06", "H07"]}
    lowered = match({"MATCH_SAME_FROM": "0.6"})
    assert ("A03", "H03") in pairs(lowered["matches"])


def test_a_place_without_an_area_is_listed_and_never_scored():
    assert match()["withoutShape"] == {"first": ["A06"], "second": ["H07"]}


def test_the_answer_holds_the_block_a_merged_campaign_takes():
    answer = match()
    assert len(answer["villages"]) == 4
    assert answer["villages"][0] == {
        "boundaryCode": "A01",
        "similarVillage": [{"hierarchyType": "HEALTH", "boundaryCode": "H01", "confidence": 1.0}],
    }


def test_a_higher_level_uses_its_leaves_only_when_all_have_a_shape():
    level = {
        "first": {"hierarchyType": "ADMIN", "boundaryType": "WARD"},
        "second": {"hierarchyType": "HEALTH", "boundaryType": "HEALTH_AREA"},
    }
    answer = match(**level)
    assert answer["matches"] == [] and answer["withoutShape"]["first"] == ["A_WARD_2"]


def test_within_limits_the_places_looked_at():
    answer = match(second={"hierarchyType": "HEALTH", "within": "H_AREA_1"})
    assert {second for _, second in pairs(answer["matches"])} == {"H01", "H02", "H04"}
    with pytest.raises(CrosswalkError):
        match(first={"hierarchyType": "ADMIN", "within": "H_AREA_1"})
    with pytest.raises(CrosswalkError):
        match(first={"hierarchyType": "ADMIN", "boundaryType": "HEALTH_AREA"})
    with pytest.raises(CrosswalkError):
        match(second={"hierarchyType": "ADMIN"})
    with pytest.raises(CrosswalkError):
        match({"GEOMETRY_MAX_LEAVES": "3"})


def test_the_picture_shows_both_shapes_and_only_when_asked():
    assert "matrix" not in match()["matches"][0]
    rows = {row["boundaryCode"]: row["matrix"] for row in match(includeMatrix=True)["matches"]}
    assert set("".join(rows["A01"])) <= {"0", "3"} and len(rows["A01"][0]) == 24
    assert rows["A02"][0].endswith("22") and rows["A02"][-1].startswith("11")
    assert set("".join(rows["A02"])) == {"0", "1", "2", "3"}


def test_a_code_in_both_trees_is_the_same_place_without_scoring():
    with TestClient(main.create_app(load_settings({}))) as client:
        body = {"first": {"hierarchyType": "HEALTH"}, "second": {"hierarchyType": "LOGISTICS"}}
        answer = client.post("/match", json={"tenantId": "demo", **body}).json()
    assert len(answer["matches"]) == 12
    assert {(r["basis"], r["confidence"]) for r in answer["matches"]} == {("same code", 1.0)}


def test_equal_partners_are_never_decided_and_a_lesser_one_is_only_listed():
    pair = lambda a, b, c: Pair(a, b, c, "shape overlap")  # noqa: E731
    matched, review = choose([pair("A", "X", 0.9), pair("A", "Y", 0.9)], 0.8)
    assert matched == [] and {reason for _, reason in review} == {"another place fits equally well"}
    matched, review = choose([pair("A", "X", 0.95), pair("A", "Y", 0.85)], 0.8)
    assert [p.second for p in matched] == ["X"]
    assert "already matched" in review[0][1]


def test_a_caller_who_may_not_read_the_trees_gets_no_match():
    service, source = make()
    for token in ("supervisor", "made-up"):
        with pytest.raises(CrosswalkError) as error:
            service.match(MatchRequest(**ASK, RequestInfo={"authToken": token}))
        assert error.value.status == 401
    assert source.geometry_calls == 0


@pytest.mark.parametrize(
    "env",
    [{"MATCH_SAME_FROM": "0.5"}, {"MATCH_REVIEW_FROM": "0.9"}, {"MATCH_REVIEW_FROM": "0"}],
)
def test_levels_that_could_match_two_places_to_one_are_refused(env):
    with pytest.raises(SettingsError):
        load_settings(env)


def test_the_seed_is_in_the_services_own_shape():
    folder = ROOT / "seed-villages" / "villages"
    codes = [b["code"] for b in json.loads((folder / "boundaries.json").read_text())["Boundary"]]
    assert len(codes) == len(set(codes)) == 13
