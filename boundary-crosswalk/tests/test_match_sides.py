"""/match with `sides`: two or more, whole trees or named boundaries."""

import pytest
from fastapi.testclient import TestClient

import app.main as main
from app.errors import CrosswalkError
from app.settings import SettingsError, load_settings
from tests.test_match import SEED, match, pairs

ADMIN, HEALTH = {"hierarchyType": "ADMIN"}, {"hierarchyType": "HEALTH"}


def named(hierarchy_type, *codes):
    return {"hierarchyType": hierarchy_type, "codes": list(codes)}


def many(*sides, env=None, **change):
    return match(env, first=None, second=None, sides=list(sides), **change)


def test_two_sides_give_every_pair_that_overlaps_in_one_list_with_a_band():
    answer = many(ADMIN, HEALTH)
    assert not {"matches", "review", "unmatched", "withoutShape"} & set(answer)
    assert pairs(answer["pairs"]) == pairs(match()["matches"] + match()["review"])
    assert [row["band"] for row in answer["pairs"]] == ["same"] * 4 + ["close"]
    assert all(row["bestForBoth"] and row["side"] == 1 for row in answer["pairs"])
    assert match()["pairs"] == answer["pairs"]  # the two-side form holds the new list too


def test_a_pair_is_measured_both_ways_and_by_distance_and_area():
    row = next(r for r in many(ADMIN, HEALTH)["pairs"] if r["boundaryCode"] == "A05")
    assert row["shareOfFirstInSecond"] == 1.0  # A05 is H05 with a hole cut out
    assert row["shareOfSecondInFirst"] == row["confidence"] == pytest.approx(0.859, abs=0.01)
    assert row["areaSqKm"] == {"first": pytest.approx(2.72, abs=0.01), "second": 3.1633}
    shifted = next(r for r in many(ADMIN, HEALTH)["pairs"] if r["boundaryCode"] == "A03")
    assert shifted["distanceMetres"] == pytest.approx(333, abs=3)
    assert (shifted["cellsInBoth"], shifted["cellResolution"]) == (1562, 11)


def test_every_place_of_a_side_is_in_one_list_only():
    for answer in (many(ADMIN, HEALTH), many(HEALTH, ADMIN)):
        for side in answer["sides"]:
            left = len(side["notMeasured"]) + len(side["unmatched"])
            assert side["places"] == side["inPairs"] + left
    first, second = many(ADMIN, HEALTH)["sides"]
    assert first["notMeasured"] == [{"boundaryCode": "A06", "reason": "it has no geometry"}]
    assert first["unmatched"] == [] and second["unmatched"] == ["H06"]
    assert second["notMeasured"][0]["boundaryCode"] == "H07"
    assert "drawn as a point" in second["notMeasured"][0]["reason"]


def test_named_places_are_all_measured_whether_or_not_they_overlap():
    answer = many(named("ADMIN", "A01", "A02"), named("HEALTH", "H02", "H07"))
    found = {(r["boundaryCode"], r["similarBoundaryCode"]): r for r in answer["pairs"]}
    assert set(found) == {("A01", "H02"), ("A02", "H02"), ("A01", "H07"), ("A02", "H07")}
    apart = found["A01", "H02"]
    assert (apart["confidence"], apart["band"], apart["bestForBoth"]) == (0.0, "weak", False)
    assert apart["distanceMetres"] > 2000 and "cellsInBoth" not in apart
    spot = found["A02", "H07"]
    assert spot["basis"] == "distance only" and spot["confidence"] is None
    assert spot["distanceMetres"] > 6000 and spot["note"].startswith("H07 is drawn as a point")


def test_two_places_of_one_tree_can_be_measured_against_each_other():
    (row,) = many(named("ADMIN", "A02"), named("ADMIN", "A03"))["pairs"]
    assert (row["hierarchyType"], row["confidence"]) == ("ADMIN", 0.0)
    assert row["distanceMetres"] == pytest.approx(2003, abs=5)
    (same,) = many(named("ADMIN", "A02"), named("ADMIN", "A02"))["pairs"]
    assert (same["basis"], same["confidence"], same["band"]) == ("same code", 1.0, "same")


def test_each_other_side_is_matched_to_the_first():
    answer = many(
        named("ADMIN", "A01", "A02"), named("HEALTH", "H01", "H02"), named("ADMIN", "A03")
    )
    assert [side["hierarchyType"] for side in answer["sides"]] == ["ADMIN", "HEALTH", "ADMIN"]
    assert sorted({row["side"] for row in answer["pairs"]}) == [1, 2]
    assert len(answer["pairs"]) == 4 + 2 and "matches" not in answer


def test_the_bound_on_pairs_covers_all_sides_and_refuses_before_any_grid(monkeypatch):
    sides = (named("ADMIN", "A01", "A02"), named("HEALTH", "H01", "H02"), named("ADMIN", "A03"))
    assert len(many(*sides, env={"MATCH_MAX_PAIRS": "6"})["pairs"]) == 6
    monkeypatch.setattr("app.similarity.cells_of", lambda *_: pytest.fail("a grid was made"))
    with pytest.raises(CrosswalkError, match="more than 5 pairs") as error:
        many(*sides, env={"MATCH_MAX_PAIRS": "5"})
    assert error.value.status == 422


def test_a_polygon_with_too_many_positions_is_named_and_the_rest_is_answered():
    answer = many(ADMIN, HEALTH, env={"GEOMETRY_MAX_VERTICES": "8"})
    reasons = {r["boundaryCode"]: r["reason"] for s in answer["sides"] for r in s["notMeasured"]}
    assert (
        reasons["A05"]
        == reasons["H04"]
        == "a boundary polygon has 10 positions; at most 8 are read"
    )
    assert ("A01", "H01") in pairs(answer["pairs"])


@pytest.mark.parametrize(
    ("change", "words"),
    [
        ({"sides": [ADMIN]}, "2 to 6 entries"),
        ({"sides": [ADMIN] + [named("HEALTH", "H01")] * 6}, "2 to 6 entries"),
        ({"sides": [ADMIN, HEALTH], "first": ADMIN}, "not both"),
        ({"sides": None}, "in `sides`, or in `first` and `second`"),
        ({"sides": [ADMIN, {**named("HEALTH", "H01"), "within": "H_AREA_1"}]}, "not both"),
        ({"sides": [ADMIN, named("HEALTH", *["H01"] * 51)]}, "at most 50 `codes`"),
        ({"sides": [ADMIN, HEALTH, ADMIN]}, "only when both give `codes`"),
        ({"sides": [ADMIN, named("ADMIN", "A01")]}, "only when both give `codes`"),
    ],
)
def test_a_request_that_is_not_two_or_more_clear_sides_is_refused(change, words):
    with pytest.raises(CrosswalkError, match=words) as error:
        match(**{"first": None, "second": None, **change})
    assert error.value.status == 422


def test_a_named_code_must_be_in_its_tree():
    with pytest.raises(CrosswalkError, match="H01 is not in hierarchy type ADMIN") as error:
        many(named("ADMIN", "A01", "H01"), HEALTH)
    assert error.value.status == 404


def test_the_call_takes_sides_over_http():
    with TestClient(main.create_app(load_settings(SEED))) as client:
        body = {"tenantId": "villages", "sides": [ADMIN, HEALTH]}
        answer = client.post("/match", json=body)
        assert answer.status_code == 200 and len(answer.json()["pairs"]) == 5
        refused = client.post("/match", json={"tenantId": "villages", "sides": [ADMIN]})
        assert refused.status_code == 422 and "2 to 6" in refused.json()["error"]["message"]


@pytest.mark.parametrize("key", ["MATCH_MAX_SIDES", "MATCH_MAX_CODES"])
def test_a_side_or_code_limit_of_nothing_is_refused_at_start(key):
    with pytest.raises(SettingsError):
        load_settings({key: "0"})
