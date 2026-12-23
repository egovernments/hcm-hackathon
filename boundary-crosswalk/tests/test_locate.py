import pytest

from app.errors import CrosswalkError
from app.footprint import boundary_footprint
from app.locate import locate_code, translate
from tests.test_tree import load


@pytest.fixture
def trees(seed):
    return {name: load(seed, name) for name in ("HEALTH", "LOGISTICS", "SCHOOLS")}


def test_a_leaf_code_is_placed_in_every_tree_that_has_it(trees):
    health, logistics, schools = locate_code(list(trees.values()), "V03")
    assert [n["code"] for n in health["path"]] == ["NOR", "D_EAST", "HF_ALDER", "V03"]
    assert [n["boundaryType"] for n in logistics["path"]][-2:] == ["DISTRIBUTION_HUB", "VILLAGE"]
    assert logistics["path"][-2]["code"] == "HUB_2"
    assert health["isLeaf"] and health["leafUnits"] == 1
    assert schools == {"hierarchyType": "SCHOOLS", "found": False}


def test_a_parent_code_reports_its_level_and_size(trees):
    (health,) = locate_code([trees["HEALTH"]], "D_WEST")
    assert (health["boundaryType"], health["isLeaf"], health["leafUnits"]) == ("DISTRICT", False, 6)


def test_a_facility_is_restated_as_distribution_hubs(trees):
    facility = boundary_footprint(trees["HEALTH"], "HF_BIRCH")  # V04 V05 V06
    result = translate(facility, trees["LOGISTICS"], "DISTRIBUTION_HUB")
    assert [(u["code"], u["sharedUnits"]) for u in result["units"]] == [
        ("HUB_1", 1),
        ("HUB_2", 1),
        ("HUB_3", 1),
    ]
    hub_3 = result["units"][2]
    assert hub_3["shareOfSubjectInUnit"] == round(1 / 3, 4)
    assert hub_3["shareOfUnitInSubject"] == 0.2
    assert sum(u["sharedUnits"] for u in result["units"]) == result["placedUnits"] == 3
    assert (result["notInTargetTree"], result["aboveTargetLevel"]) == (0, 0)


def test_units_the_target_tree_does_not_have_are_counted_not_dropped(trees):
    district = boundary_footprint(trees["HEALTH"], "D_WEST")  # V07..V12
    result = translate(district, trees["SCHOOLS"], "CATCHMENT")
    assert {u["code"]: u["sharedUnits"] for u in result["units"]} == {"C_HILL": 2, "C_RIVER": 1}
    assert result["placedUnits"] == 3
    assert result["notInTargetTree"] == 3


def test_translating_to_a_level_below_the_subject_lists_its_own_children(trees):
    district = boundary_footprint(trees["HEALTH"], "D_EAST")
    result = translate(district, trees["HEALTH"], "HEALTH_FACILITY")
    assert [(u["code"], u["shareOfUnitInSubject"]) for u in result["units"]] == [
        ("HF_ALDER", 1.0),
        ("HF_BIRCH", 1.0),
    ]


def test_a_ragged_leaf_above_the_target_level_is_counted(trees):
    zone = boundary_footprint(trees["SCHOOLS"], "Z_CENTRAL")
    result = translate(zone, trees["SCHOOLS"], "VILLAGE")
    assert result["aboveTargetLevel"] == 1
    assert result["placedUnits"] == 6


def test_an_unknown_target_level_is_refused_with_the_known_levels(trees):
    facility = boundary_footprint(trees["HEALTH"], "HF_BIRCH")
    with pytest.raises(CrosswalkError) as error:
        translate(facility, trees["LOGISTICS"], "HEALTH_FACILITY")
    assert error.value.status == 422
    assert "DISTRIBUTION_HUB" in error.value.message


def test_each_target_unit_can_list_the_leaf_units_it_shares_up_to_an_allowance(trees):
    district = boundary_footprint(trees["HEALTH"], "D_EAST")  # V01..V06
    listed = translate(district, trees["LOGISTICS"], "DISTRIBUTION_HUB", atoms_allowed=100)
    assert {u["code"]: u["atoms"] for u in listed["units"]} == {
        "HUB_1": ["V01", "V02", "V04"],
        "HUB_2": ["V03", "V05"],
        "HUB_3": ["V06"],
    }
    capped = translate(district, trees["LOGISTICS"], "DISTRIBUTION_HUB", atoms_allowed=4)
    assert [len(u["atoms"]) for u in capped["units"]] == [3, 1, 0]
    assert "atoms" not in translate(district, trees["LOGISTICS"], "DISTRIBUTION_HUB")["units"][0]
