"""Groups, the figures of a whole request, and the sentences made from them."""

import pytest

from app.errors import CrosswalkError
from tests.test_match import match
from tests.test_match_sides import ADMIN, HEALTH, many, named


def test_the_figures_count_places_pairs_bands_and_partners():
    figures = many(ADMIN, HEALTH)["measures"]
    assert figures["places"] == [6, 7] and figures["pairsScored"] == figures["pairs"] == 5
    assert figures["bands"] == {"same": 4, "close": 1, "weak": 0}
    assert figures["confidence"] == {"mean": 0.8855, "median": 0.8854}
    assert figures["distanceMetres"]["median"] == 0.0 and figures["distanceMetres"]["mean"] > 80
    assert figures["withoutPartner"] == [1, 2]  # A06; H06 and H07
    (partners,) = figures["bestPartners"]
    assert {k: partners[k] for k in ("same", "close", "weak", "none")} == {
        "same": 4,
        "close": 1,
        "weak": 0,
        "none": 1,
    }


def test_a_group_of_two_is_its_pair_and_villages_lists_the_partner_whatever_its_band():
    answer = many(ADMIN, HEALTH)
    by_code = {group["boundaryCode"]: group for group in answer["groups"]}
    assert set(by_code) == {"A01", "A02", "A03", "A04", "A05"}
    close = by_code["A03"]
    assert (close["confidence"], close["band"], close["onAllSides"]) == (0.6833, "close", True)
    assert (close["cellsInAll"], close["cellsInAny"]) == (1562, 2286)
    assert close["distanceMetres"]["median"] == pytest.approx(333, abs=3)
    listed = {v["boundaryCode"]: v["similarVillage"] for v in answer["villages"]}
    assert listed["A03"] == [
        {"hierarchyType": "HEALTH", "boundaryCode": "H03", "confidence": 0.6833, "band": "close"}
    ]
    assert len(listed) == 5 and len(match()["villages"]) == 4  # the two-side form is unchanged


def test_the_summary_is_made_from_the_figures_in_fixed_words():
    said = many(ADMIN, HEALTH)["summary"]
    assert said == (
        "Of 6 places on ADMIN, 4 have a partner on HEALTH at 0.8 or above and 1 more between "
        "0.5 and 0.8. Partners at 0.5 or above are 0 m apart on the median. "
        "1 place has no partner."
    )
    assert many(ADMIN, HEALTH)["summary"] == said == match()["summary"]
    turned = many(HEALTH, ADMIN)["summary"]
    assert turned.startswith("Of 7 places on HEALTH, 4 have a partner on ADMIN")
    assert turned.endswith("2 places have no partner.")
    moved = many(ADMIN, HEALTH, env={"MATCH_SAME_FROM": "0.9", "MATCH_REVIEW_FROM": "0.7"})
    assert (
        "2 have a partner on HEALTH at 0.9 or above and 2 more between 0.7 and 0.9"
        in (moved["summary"])
    )
    assert "1 place has only a partner below 0.7." in moved["summary"]


@pytest.mark.parametrize(
    ("sides", "said"),
    [
        (
            (named("ADMIN", "A02"), named("HEALTH", "H02")),
            "A02 and H02 overlap at 0.89 and their centres are 79 m apart.",
        ),
        (
            (named("ADMIN", "A01"), named("HEALTH", "H02", "H07")),
            "A01 and H02 do not overlap; their centres are 2.8 km apart. A01 and H07 have no "
            "overlap to measure, because one is drawn as a point; their centres are 6.6 km apart.",
        ),
        ((named("ADMIN", "A02"), named("ADMIN", "A02")), "A02 is one boundary on both sides."),
    ],
)
def test_a_few_named_places_are_described_pair_by_pair(sides, said):
    assert many(*sides)["summary"] == said


def test_sides_of_one_tree_are_told_apart_in_the_summary():
    sides = (named("ADMIN", "A01", "A02"), named("HEALTH", "H01", "H02"), named("ADMIN", "A03"))
    answer = many(*sides)
    assert "on ADMIN (side 1), 2 have a partner on HEALTH at 0.8" in answer["summary"]
    assert "0 have a partner on ADMIN (side 3)" in answer["summary"]
    assert answer["summary"].endswith(
        "Every place has a partner on at least one other map. 0 places are on all 3 sides."
    )
    assert answer["measures"]["groups"] == {"count": 2, "onAllSides": 0, "confidence": None}


def test_pairs_measured_by_distance_alone_count_towards_the_bound():
    sides = (named("ADMIN", "A01", "A02", "A03"), named("HEALTH", "H07"))
    answer = many(*sides, env={"MATCH_MAX_PAIRS": "3"})
    assert len(answer["pairs"]) == 3 and answer["measures"]["pairsScored"] == 0
    assert answer["measures"]["confidence"] is None
    with pytest.raises(CrosswalkError, match="more than 2 pairs") as error:
        many(*sides, env={"MATCH_MAX_PAIRS": "2"})
    assert error.value.status == 422
