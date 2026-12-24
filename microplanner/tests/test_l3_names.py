"""L3 rules without database or HCM: comparing names, levels, search (docs/database.md, Ch 6)."""

from __future__ import annotations

from pathlib import Path

import pytest

from app.adapters.db.models import BoundaryMatchStatus
from app.adapters.hcm.boundary import BoundaryNode, StaticBoundarySource
from app.core.errors import ConflictError, InvalidInputError
from app.domain.profile import load_profile
from app.services.boundary_matching.area import Area, check_level_map, guess_level_map
from app.services.boundary_matching.names import HEALTH_AREA, SETTLEMENT, NameMatch, Pool, match_name
from tests.places import Json, hcm_tree

STORY_LEVELS = {HEALTH_AREA: "HealthArea", SETTLEMENT: "Village"}


def _match(name: str, *hcm: str, level: str = SETTLEMENT) -> NameMatch:
    pool = Pool([BoundaryNode(code=f"C{i}", name=n, level="X") for i, n in enumerate(hcm)], level)
    return match_name(name, pool, auto=92, suggest=70)


def _outcome(name: str, *hcm: str, level: str = SETTLEMENT) -> tuple[str, str | None]:
    """The status, and the name of the best candidate."""
    found = _match(name, *hcm, level=level)
    return found.status.value, found.candidates[0].node.name if found.candidates else None


# ---------------------------------------------------------------- the story (Ch 6.4)
@pytest.fixture
def story(boundaries: StaticBoundarySource) -> Area:
    return Area(boundaries.descendants("TST_DIST"), STORY_LEVELS)


@pytest.mark.parametrize(
    ("health_area", "name", "status", "candidates"),
    [
        ("TST_HA_A", "Kalgoa 1", "matched", [("TST_A_V1", 100), ("TST_A_V2", 87.5)]),
        ("TST_HA_A", "Kalgoa 2", "matched", [("TST_A_V2", 100), ("TST_A_V1", 87.5)]),
        ("TST_HA_A", "Dembe", "matched", [("TST_A_V3", 100)]),
        ("TST_HA_B", "Mouroum", "matched", [("TST_B_V1", 100)]),
        ("TST_HA_B", "Tikem Nord", "matched", [("TST_B_V2", 100), ("TST_B_V3", 73.7)]),
        ("TST_HA_B", "New Settlement", "unmatched", []),  # the best one scores 39.6: a guess, not advice
    ],
)
def test_story_scores(
    story: Area, health_area: str, name: str, status: str, candidates: list[tuple[str, float]]
) -> None:
    found = match_name(name, story.settlements_under(health_area), auto=92, suggest=70)
    assert found.status.value == status
    assert [(c.node.code, c.score) for c in found.candidates] == candidates


# ---------------------------------------------------------------- high scores that are another village
@pytest.mark.parametrize(
    ("name", "hcm", "score", "differs"),
    [
        ("Kalgoa 1", "Kalgoa 11", 94.1, "number"),
        ("Saint Joseph Camp 2", "Saint Joseph Camp 12", 97.4, "number"),
        ("New Mouroumba", "Mouroumba", 95.0, "words"),
        ("East Mouroumba", "West Mouroumba", 92.9, "words"),
        ("Mouroumbaya Camp I", "Mouroumbaya Camp II", 97.3, "words"),
    ],
)
def test_look_alikes_are_only_suggested(name: str, hcm: str, score: float, differs: str) -> None:
    found = _match(name, hcm)
    assert found.status is BoundaryMatchStatus.SUGGESTED
    assert [(c.score, c.differs) for c in found.candidates] == [(score, differs)]


@pytest.mark.parametrize(
    ("name", "hcm"),
    [
        ("KALGOA-1", "Kalgoa 1"),
        ("Kalgoa1", "Kalgoa 1"),
        ("Kalgoa 01", "Kalgoa 1"),
        ("Tikemnord", "Tikem Nord"),
        ("Nord Tikem", "Tikem Nord"),
        ("St. Joseph's Camp", "St Joseph's Camp"),
        ("Mouroumbayla", "Mouroumbayala"),  # one letter missing in a long name
        ("Rampur Ward", "Rampur"),
        ("Ward 7", "Ward 7"),
    ],
)
def test_other_spellings_match(name: str, hcm: str) -> None:
    assert _outcome(name, hcm) == ("matched", hcm)


def test_a_ward_is_more_than_its_number() -> None:
    assert _outcome("Ward 7", "Block 7")[0] == "unmatched"
    assert _outcome("Ward 7", "7")[0] == "suggested"


# ---------------------------------------------------------------- kinds of health areas
def test_kind_of_place_is_ignored_but_never_mixed_up() -> None:
    def outcome(name: str, *hcm: str) -> tuple[str, str | None]:
        return _outcome(name, *hcm, level=HEALTH_AREA)

    assert outcome("Bilikere PHC", "Bilikere") == ("matched", "Bilikere")
    assert outcome("Primary Health Centre Bilikere", "Bilikere PHC") == ("matched", "Bilikere PHC")
    assert outcome("Bilikere PHC", "Bilikere CHC") == ("suggested", "Bilikere CHC")
    assert outcome("Bilikere PHC", "Bilikere CHC", "Bilikere FHC", "Bilikere HA", "Bilikere PHC") == (
        "matched",
        "Bilikere PHC",
    )
    # The best one is of another kind, so the second best does not win without a person.
    assert outcome("Mouroumbayala PHC", "Mouroumbayala CHC", "Mouroumbayla PHC") == (
        "suggested",
        "Mouroumbayala CHC",
    )
    # The file does not say which one: the user does.
    assert outcome("Bilikere", "Bilikere PHC", "Bilikere CHC")[0] == "suggested"
    assert outcome("Bilikere", "Bilikere PHC", "Bilikere") == ("matched", "Bilikere")


def test_ha_is_a_normal_word_in_a_village_name() -> None:
    assert _outcome("Ha Long", "Long")[0] != "matched"
    assert _outcome("Ha Long", "Long", level=HEALTH_AREA)[0] == "matched"


# ---------------------------------------------------------------- more than one good candidate
def test_two_good_candidates() -> None:
    assert _outcome("Tikem", "Tikem", "Tikem")[0] == "suggested"  # HCM has the name twice
    assert _outcome("Mouroumbayala", "Mouroumbayla", "Mouroumbayala") == ("matched", "Mouroumbayala")
    assert _outcome("Mouroumbayala", "Mouroumbayla", "Mouroumbayal")[0] == "suggested"


def test_no_text_to_compare() -> None:
    assert _outcome("???", "Kalgoa") == ("unmatched", None)
    assert _match("Kalgoa").status is BoundaryMatchStatus.UNMATCHED  # HCM has no village there


# ---------------------------------------------------------------- level_map (Ch 6.1b)
@pytest.mark.parametrize(
    ("types", "plan_type", "expected"),
    [
        (
            ["District", "HealthArea", "Village"],
            "District",
            {"district": "District", "health_area": "HealthArea", "settlement": "Village"},
        ),
        (
            ["State", "District", "Taluk", "PHC", "Village"],
            "District",
            {"district": "District", "health_area": "PHC", "settlement": "Village"},
        ),
        # A level between the health area and the village, and one below the village.
        (
            ["Province", "PHC", "Sector", "Village", "Booth"],
            "Province",
            {"health_area": "PHC", "settlement": "Village"},
        ),
        # Words the template does not know: the lowest type, and the one above it.
        (["Region", "Zone", "Kebele"], "Region", {"health_area": "Zone", "settlement": "Kebele"}),
        # The plan is about one health area.
        (
            ["District", "PHC", "Village"],
            "PHC",
            {"district": "District", "health_area": "PHC", "settlement": "Village"},
        ),
    ],
)
def test_guess_level_map(types: list[str], plan_type: str, expected: dict[str, str]) -> None:
    guess = guess_level_map(load_profile("llin_mass_campaign"), types, plan_type)
    assert guess == expected
    check_level_map(guess, types, plan_type)


def test_level_map_must_fit_the_plan() -> None:
    types = ["State", "District", "PHC", "Village"]
    with pytest.raises(InvalidInputError, match=r"'State' is not a boundary type.*District, PHC, Village"):
        check_level_map({"health_area": "State", "settlement": "Village"}, types, "District")
    with pytest.raises(InvalidInputError, match="must be above"):
        check_level_map({"health_area": "Village", "settlement": "PHC"}, types, "District")
    for plan_type in ("Village", "Planet"):
        with pytest.raises(ConflictError, match="no villages to match with"):
            guess_level_map(load_profile("llin_mass_campaign"), types, plan_type)


# ---------------------------------------------------------------- the tree
def test_settlements_at_any_depth_and_search(tmp_path: Path) -> None:
    tree: Json = {
        "Mysuru": {"Bilikere PHC": {"Sector 1": {"Hanagodu": {}, "New Hanagodu": {}}}, "Hunsur PHC": {}}
    }
    source = hcm_tree(tmp_path, tree, ["District", "PHC", "Sector", "Village"])
    area = Area(source.descendants("MYSURU"), {HEALTH_AREA: "PHC", SETTLEMENT: "Village"})
    assert set(area.settlements_under("BILIKERE_PHC").nodes) == {"HANAGODU", "NEW_HANAGODU"}
    assert not area.settlements_under("HUNSUR_PHC").nodes

    def search(level: str, text: str, limit: int = 20) -> list[str]:
        return [n.name for n in area.search(level, text, suggest=70, limit=limit)]

    assert search(SETTLEMENT, "hana") == ["Hanagodu", "New Hanagodu"]  # starts with it: first
    assert search(SETTLEMENT, "hana", limit=1) == ["Hanagodu"]
    assert search(SETTLEMENT, "new_hanagodu") == ["New Hanagodu"]
    assert search(SETTLEMENT, "Hanagudu")[0] == "Hanagodu"  # nothing contains it: the closest
    assert search(HEALTH_AREA, "hana") == []


# ---------------------------------------------------------------- health centres and typos (the KRIM test)
def _typo(name: str, *hcm: str, level: str = SETTLEMENT) -> tuple[str, str | None]:
    """With the typo rule on, as the matching of a plan uses it."""
    pool = Pool([BoundaryNode(code=f"C{i}", name=n, level="X") for i, n in enumerate(hcm)], level)
    found = match_name(name, pool, auto=92, suggest=70, typo=88)
    return found.status.value, found.candidates[0].node.name if found.candidates else None


@pytest.mark.parametrize(
    "written", ["CS BEMANGARA", "cs Bemangara", "Centre de santé Bemangara", "CSI BEMANGARA"]
)
def test_a_health_centre_is_its_health_area(written: str) -> None:
    """ "CS" (centre de santé) says what kind of place it is, like PHC: it is not part of the name."""
    assert _outcome(written, "BEMANGARA", "DADJILE", level=HEALTH_AREA) == ("matched", "BEMANGARA")


def test_a_typo_is_matched_when_nothing_else_comes_close() -> None:
    assert _outcome("Muavuu", "Muavu", "Kinsoko") == ("suggested", "Muavu")  # without the rule: asked
    assert _typo("Muavuu", "Muavu", "Kinsoko") == ("matched", "Muavu")
    assert _typo("BAOKRIM-KRIM", "BAeKRIM-KRIM", "DADJILE") == ("matched", "BAeKRIM-KRIM")


@pytest.mark.parametrize(
    ("name", "hcm"),
    [
        ("Kalgoa 11", ("Kalgoa 1", "Dembe")),  # another number: another village
        ("New Mouroumba", ("Mouroumba", "Dembe")),  # a word more: another village
        ("Kinskoo", ("Kinsoko", "Kinsoka")),  # two come close: the user chooses
        ("Ntulaa", ("Ntuala", "Dembe")),  # 83%: too far for a typo
    ],
)
def test_what_is_not_only_a_typo_is_still_asked(name: str, hcm: tuple[str, ...]) -> None:
    assert _typo(name, *hcm)[0] != "matched"
