"""Three made-up maps of the same villages, one of which splits a village in two."""

import json

import pytest

from app.errors import CrosswalkError
from app.settings import ROOT
from app.similarity import Budget
from tests.test_match import match

SIDES = [{"hierarchyType": name} for name in ("ADMIN", "HEALTH", "CENSUS")]


def three(env=None, sides=SIDES, **change):
    return match(env, tenantId="three-maps", first=None, second=None, sides=sides, **change)


def rows(answer, side):
    return {
        (row["boundaryCode"], row["similarBoundaryCode"]): row
        for row in answer["pairs"]
        if row["side"] == side
    }


def test_the_third_map_is_in_the_services_own_shape_and_the_first_two_are_as_they_were():
    folder = ROOT / "seed-villages"
    read = lambda tenant: json.loads((folder / tenant / "boundaries.json").read_text())["Boundary"]  # noqa: E731
    old, new = read("villages"), read("three-maps")
    assert len({b["code"] for b in new}) == len(new) == 20
    assert [(b["code"], b["geometry"]) for b in new[:13]] == [
        (b["code"], b["geometry"]) for b in old
    ]
    assert {b["tenantId"] for b in new} == {"three-maps"}


def test_each_other_map_is_matched_to_the_first():
    answer = three()
    assert answer["measures"]["places"] == [6, 7, 7]
    assert answer["measures"]["bands"] == {"same": 7, "close": 1, "weak": 2}
    assert (answer["measures"]["pairsScored"], answer["measures"]["pairs"]) == (10, 11)
    assert answer["measures"]["withoutPartner"] == [1, 2, 2]
    assert set(rows(answer, 1)) == set(rows(match(), 1))  # the second map as with two sides
    for side in answer["sides"]:
        left = len(side["notMeasured"]) + len(side["unmatched"])
        assert side["places"] == side["inPairs"] + left
    assert answer["sides"][2]["unmatched"] == ["C09"]


def test_a_village_split_in_two_is_two_weak_pairs_and_is_never_joined():
    answer = three()
    north, south = rows(answer, 2)["A04", "C04N"], rows(answer, 2)["A04", "C04S"]
    for half in (north, south):
        assert half["band"] == "weak" and half["confidence"] == pytest.approx(0.475, abs=0.01)
        assert half["shareOfSecondInFirst"] == 1.0  # the half lies wholly inside the village
        assert half["shareOfFirstInSecond"] == pytest.approx(0.475, abs=0.01)
    group = next(g for g in answer["groups"] if g["boundaryCode"] == "A04")
    assert [m["boundaryCode"] for m in group["members"]] == ["A04", "H04", "C04N"]
    assert group["band"] == "weak" and group["confidence"] <= north["confidence"]
    listed = next(v for v in answer["villages"] if v["boundaryCode"] == "A04")["similarVillage"]
    assert [(v["boundaryCode"], v["band"]) for v in listed] == [("H04", "same"), ("C04N", "weak")]


def test_a_group_is_counted_on_one_grid_for_all_its_members():
    groups = {g["boundaryCode"]: g for g in three()["groups"]}
    assert set(groups) == {"A01", "A02", "A03", "A04", "A05"}
    assert (groups["A01"]["confidence"], groups["A01"]["cellsInAll"]) == (1.0, 1929)
    # H02 and C02 are moved opposite ways, so all three share less than either pair does.
    shifted = groups["A02"]
    assert shifted["confidence"] == pytest.approx(0.78, abs=0.01) and shifted["band"] == "close"
    assert shifted["cellsInAll"] / shifted["cellsInAny"] == pytest.approx(
        shifted["confidence"], abs=1e-4
    )
    assert shifted["distanceMetres"] == {"mean": 104.8, "median": 78.6}
    assert not groups["A03"]["onAllSides"] and len(groups["A03"]["members"]) == 2
    assert three()["measures"]["groups"] == {
        "count": 5,
        "onAllSides": 4,
        "confidence": {"mean": 0.7791, "median": 0.8203},
    }


def test_a_point_is_measured_by_distance_to_the_place_whose_box_holds_it():
    answer = three()
    spot = rows(answer, 2)["A03", "C07"]
    assert spot["basis"] == "distance only" and spot["band"] is None
    assert spot["distanceMetres"] == pytest.approx(222, abs=3)
    assert "C07" not in [m["boundaryCode"] for g in answer["groups"] for m in g["members"]]
    assert answer["sides"][2]["notMeasured"] == []  # it is in a pair, so it is listed there


def test_the_summary_of_three_maps():
    assert three()["summary"] == (
        "Of 6 places on ADMIN, 4 have a partner on HEALTH at 0.8 or above and 1 more between "
        "0.5 and 0.8. Partners at 0.5 or above are 0 m apart on the median. "
        "Of 6 places on ADMIN, 3 have a partner on CENSUS at 0.8 or above. "
        "1 place has only a partner below 0.5. "
        "Partners at 0.5 or above are 0 m apart on the median. "
        "1 place has no partner on any other side. "
        "4 places are on all 3 sides; together they overlap at 0.82 on the median."
    )


def test_the_time_allowed_also_covers_the_groups(monkeypatch):
    now, counted = [0], []

    def slow(places, settings):
        from app.similarity import together

        counted.append(len(places))
        now[0] = 99  # the first group of three uses up the time
        return together(places, settings)

    monkeypatch.setattr("app.matching.Budget", lambda settings: Budget(settings, lambda: now[0]))
    monkeypatch.setattr("app.match_report.together", slow)
    with pytest.raises(CrosswalkError, match="seconds") as error:
        three()
    assert error.value.status == 422 and counted == [3]
