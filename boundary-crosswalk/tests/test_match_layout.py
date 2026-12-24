"""Where the places of a match lie, for a page to draw."""

import pytest
from fastapi.testclient import TestClient

import app.main as main
from app.settings import load_settings
from tests.test_match import match
from tests.test_match_sides import ADMIN, HEALTH, many

CENSUS = {"hierarchyType": "CENSUS"}


def three(env=None, **more):
    sides = [ADMIN, HEALTH, CENSUS]
    return match(env, tenantId="three-maps", first=None, second=None, sides=sides, **more)


def places(answer, side):
    return {p["boundaryCode"]: p for p in answer["layout"]["sides"][side]["places"]}


def test_the_layout_is_only_given_when_asked_and_changes_nothing_else():
    plain, drawn = three(), three(includeLayout=True)
    assert "layout" not in plain
    assert {k: v for k, v in drawn.items() if k != "layout"} == plain


def test_every_side_is_in_one_frame_so_the_same_ground_is_at_the_same_spot():
    answer = three(includeLayout=True)
    admin, health, census = (places(answer, side) for side in range(3))
    assert admin["A01"]["centre"] == health["H01"]["centre"] == census["C01"]["centre"]
    assert admin["A01"]["outline"] == health["H01"]["outline"]
    # H02 is drawn a little to the north-east of A02: east is right, north is up.
    assert health["H02"]["centre"][0] > admin["A02"]["centre"][0]
    assert health["H02"]["centre"][1] < admin["A02"]["centre"][1]
    spots = [c for side in answer["layout"]["sides"] for p in side["places"] for c in [p["centre"]]]
    spots += [
        c for s in answer["layout"]["sides"] for p in s["places"] for r in p["outline"] for c in r
    ]
    assert all(0 <= x <= 1 and 0 <= y <= 1 for x, y in spots)
    assert min(y for _, y in spots) == 0 or min(x for x, _ in spots) == 0  # the frame is filled


def test_a_place_with_a_point_has_a_spot_and_no_outline_and_one_without_geometry_has_neither():
    answer = three(includeLayout=True)
    assert (
        places(answer, 2)["C07"]["outline"] == [] and len(places(answer, 2)["C07"]["centre"]) == 2
    )
    assert "A06" not in places(answer, 0)
    assert len(places(answer, 1)["H04"]["outline"]) == 2  # drawn in two parts
    assert [len(ring) for ring in places(answer, 0)["A05"]["outline"]] == [
        5
    ]  # its hole is left out


def test_positions_are_shares_of_the_frame_and_never_coordinates():
    text = str(three(includeLayout=True)["layout"])
    assert "2.008" not in text and "1.989" not in text and "frameIs" in text


def test_boundaries_on_both_sides_are_laid_out_too_though_they_are_not_scored():
    with TestClient(main.create_app(load_settings({}))) as client:
        sides = [{"hierarchyType": "HEALTH"}, {"hierarchyType": "LOGISTICS"}]
        body = {"tenantId": "demo", "sides": sides, "includeLayout": True}
        answer = client.post("/match", json=body).json()
    assert {row["basis"] for row in answer["pairs"]} == {"same code"}
    first, second = (side["places"] for side in answer["layout"]["sides"])
    assert len(first) == len(second) > 0
    assert [p["centre"] for p in first] == [p["centre"] for p in second]


def test_an_outline_with_many_positions_is_thinned_and_stays_closed():
    from app.geometry import read_shape
    from app.match_layout import _thinned

    ring = [[10 + n / 1000, 2 + (n % 7) / 1000] for n in range(400)]
    shape = read_shape({"type": "Polygon", "coordinates": [[*ring, ring[0]]]}, 5000)
    kept = _thinned(shape.polygons[0][0])
    assert len(kept) <= 52 and kept[0] == kept[-1]


def test_too_many_places_gives_the_rest_of_the_answer_and_says_why_there_is_no_layout():
    answer = many(ADMIN, HEALTH, env={"MATCH_LAYOUT_MAX_PLACES": "5"}, includeLayout=True)
    assert answer["layout"] == {"leftOut": "12 places have a geometry and at most 5 are laid out"}
    assert len(answer["pairs"]) == 5
    with pytest.raises(Exception, match="MATCH_LAYOUT_MAX_PLACES"):
        load_settings({"MATCH_LAYOUT_MAX_PLACES": "0"})
