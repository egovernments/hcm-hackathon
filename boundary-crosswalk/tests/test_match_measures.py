"""What is measured for one pair of places, and why a place has nothing to measure."""

import pytest

from app.geometry import read_shape
from app.settings import load_settings
from app.similarity import (
    Budget,
    Pair,
    _place,
    band,
    best_for_both,
    candidates,
    choose,
    distance_metres,
    read_places,
    score_candidates,
    score_pairs,
    together,
)
from app.tree import build_tree
from tests.test_match import square

SETTINGS = load_settings({})


def place(code, west, south, side=0.016):
    return _place(code, read_shape(square(west, south, side), 5000))


def test_a_pair_holds_the_share_of_each_inside_the_other():
    small, large = place("S", 10, 2, 0.016), place("L", 10, 2, 0.02)
    (pair,) = score_pairs([small], [large], SETTINGS)
    assert pair.in_both / pair.of_first == 1.0  # all of the small one is inside the large
    assert pair.in_both / pair.of_second == pytest.approx(0.64, abs=0.02)
    assert pair.exact == pytest.approx(0.64, abs=0.02) and pair.confidence == round(pair.exact, 4)


def test_every_pair_that_overlaps_is_returned_however_little():
    first, second = [place("A", 10, 2)], [place("B", 10.0152, 2), place("C", 10.016, 2)]
    (pair,) = score_pairs(first, second, SETTINGS)  # C only touches
    assert pair.second == "B" and 0 < pair.confidence < 0.05
    assert band(pair.level, SETTINGS) == "weak"


def test_named_places_are_all_scored_and_one_far_away_needs_no_grid(monkeypatch):
    first, second = [place("A", 10, 2)], [place("B", 10.008, 2), place("FAR", 40, 40)]
    budget = Budget(SETTINGS)
    found = candidates(first, second, SETTINGS, budget, every=True)
    scored = score_candidates(first, found, SETTINGS, budget, zeros=True)
    assert [(p.second, p.confidence > 0) for p in scored] == [("B", True), ("FAR", False)]
    assert scored[1].resolution is None and budget.pairs == 2
    assert len(score_candidates(first, found, SETTINGS, budget)) == 1


def test_a_level_is_compared_before_rounding():
    nearly = Pair("A", "X", 0.8, "shape overlap", exact=0.79996)
    assert band(nearly.level, SETTINGS) == "close" and band(0.8, SETTINGS) == "same"
    assert band(0.5, SETTINGS) == "close" and band(0.49996, SETTINGS) == "weak"
    matched, review = choose([nearly], 0.8)
    assert matched == [] and "too small" in review[0][1]


def test_best_for_both_needs_each_to_be_the_others_best_with_no_tie():
    pair = lambda a, b, c: Pair(a, b, c, "shape overlap")  # noqa: E731
    pairs = [pair("A", "X", 0.9), pair("A", "Y", 0.4), pair("B", "Y", 0.6), pair("C", "Z", 0.0)]
    assert best_for_both(pairs) == {("A", "X"), ("B", "Y")}
    assert best_for_both([pair("A", "X", 0.7), pair("A", "Y", 0.7)]) == set()
    assert best_for_both([pair("A", "X", 0.7), pair("B", "X", 0.9)]) == {("B", "X")}


def test_the_distance_and_the_area_are_in_metres_and_square_kilometres():
    a, b = place("A", 10, 2), place("B", 10.016, 2)  # one side further east, at latitude 2
    assert distance_metres(a, b) == pytest.approx(1778, abs=3)
    assert a.square_km == pytest.approx(3.163, abs=0.01) and a.centre == pytest.approx(
        (2.008, 10.008)
    )
    spot = _place("P", read_shape({"type": "Point", "coordinates": [10.008, 2.024]}, 5000))
    assert spot.area == 0 and distance_metres(a, spot) == pytest.approx(1779, abs=3)


def test_several_shapes_on_one_grid_give_the_cells_in_all_and_in_any():
    same = [place(code, 10, 2) for code in "ABC"]
    _, in_all, in_any = together(same, SETTINGS)
    assert in_all == in_any > 100
    _, in_all, in_any = together([*same[:2], place("D", 10.008, 2)], SETTINGS)
    assert in_all / in_any == pytest.approx(1 / 3, abs=0.02)


def tree():
    village = lambda code: {"code": code, "boundaryType": "VILLAGE", "children": []}  # noqa: E731
    ward = {"code": "W", "boundaryType": "WARD", "children": [village("V1"), village("V2")]}
    return build_tree("t", "T", [ward])


def test_a_place_with_nothing_to_measure_says_why():
    detailed = square(10, 2)
    detailed["coordinates"][0][1:1] = [[10 + n / 1e6, 2] for n in range(1, 30)]
    raws = {
        "FINE": square(10, 2),
        "DOT": {"type": "Point", "coordinates": [10, 2]},
        "DETAILED": detailed,
        "BROKEN": {"type": "Polygon", "coordinates": [[[10, 2], [11, 2]]]},
        "LINE": {"type": "LineString", "coordinates": []},
        "V1": square(10, 2),
    }
    places, reasons = read_places(tree(), [*raws, "NONE", "W"], raws, max_vertices=20)
    assert set(places) == {"FINE", "DOT", "V1"} and places["DOT"].area == 0
    assert reasons == {
        "DETAILED": "a boundary polygon has 34 positions; at most 20 are read",
        "BROKEN": "its geometry cannot be read: a ring has fewer than four positions",
        "LINE": "its geometry cannot be read: geometry type LineString is not read",
        "NONE": "it has no geometry",
        "W": "it has no geometry, and 1 of the 2 places below it have no area",
    }
    assert not any(
        char.isdigit() and "." in reason for reason in reasons.values() for char in reason
    )


def test_a_place_is_drawn_from_the_places_below_it_when_all_have_an_area():
    raws = {"V1": square(10, 2), "V2": square(10.016, 2)}
    places, reasons = read_places(tree(), ["W"], raws, 5000)
    assert reasons == {} and places["W"].square_km == pytest.approx(2 * 3.163, abs=0.02)
    assert places["W"].centre == pytest.approx((2.008, 10.016))
