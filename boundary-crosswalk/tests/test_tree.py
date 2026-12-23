import pytest

from app.tree import build_tree, ordered_levels
from tests.conftest import TENANT


def load(seed, hierarchy_type):
    definition = next(
        d for d in seed.hierarchy_definitions(TENANT, {}) if d["hierarchyType"] == hierarchy_type
    )
    return build_tree(
        TENANT, hierarchy_type, seed.relationships(TENANT, hierarchy_type, {}), definition
    )


@pytest.fixture
def health(seed):
    return load(seed, "HEALTH")


def test_levels_follow_the_parent_chain_whatever_the_listed_order():
    definition = {
        "boundaryHierarchy": [
            {"boundaryType": "VILLAGE", "parentBoundaryType": "DISTRICT"},
            {"boundaryType": "COUNTRY", "parentBoundaryType": None},
            {"boundaryType": "DISTRICT", "parentBoundaryType": "COUNTRY"},
        ]
    }
    assert ordered_levels(definition) == ("COUNTRY", "DISTRICT", "VILLAGE")
    assert ordered_levels(None) == ()


def test_every_node_knows_its_path_from_the_root(health):
    node = health.nodes["V05"]
    assert node.path == ("NOR", "D_EAST", "HF_BIRCH", "V05")
    assert node.parent == "HF_BIRCH"
    assert health.nodes["NOR"].parent is None
    assert health.levels == ("COUNTRY", "DISTRICT", "HEALTH_FACILITY", "VILLAGE")


def test_leaves_of_a_parent_are_the_union_of_its_children(health):
    assert health.leaves_of("HF_BIRCH") == {"V04", "V05", "V06"}
    assert health.leaves_of("D_EAST") == health.leaves_of("HF_ALDER") | health.leaves_of("HF_BIRCH")
    assert health.leaves_of("NOR") == health.all_leaves
    assert len(health.all_leaves) == 12


def test_a_leaf_is_its_own_footprint(health):
    assert health.leaves_of("V01") == {"V01"}


def test_ancestor_at_a_level_is_read_from_the_path(health):
    assert health.ancestor_at("V08", "HEALTH_FACILITY") == "HF_CEDAR"
    assert health.ancestor_at("V08", "VILLAGE") == "V08"
    assert health.ancestor_at("D_WEST", "HEALTH_FACILITY") is None
    assert health.codes_at("DISTRICT") == ["D_EAST", "D_WEST"]


def test_a_childless_node_above_the_lowest_level_is_a_ragged_leaf(seed, health):
    schools = load(seed, "SCHOOLS")
    assert schools.ragged_leaves == {"C_NEW"}
    assert "C_NEW" in schools.all_leaves
    assert health.ragged_leaves == frozenset()


def test_a_repeated_code_keeps_its_first_place_and_is_counted():
    roots = [
        {
            "code": "R",
            "boundaryType": "TOP",
            "children": [
                {"code": "A", "boundaryType": "MID", "children": [{"code": "X", "children": []}]},
                {"code": "B", "boundaryType": "MID", "children": [{"code": "X", "children": []}]},
            ],
        }
    ]
    tree = build_tree(TENANT, "T", roots, None)
    assert tree.duplicate_codes == 1
    assert tree.nodes["X"].path == ("R", "A", "X")
    assert tree.leaves_of("B") == {"B"}


def test_a_deep_tree_does_not_hit_the_recursion_limit():
    root = node = {"code": "N0", "boundaryType": "L", "children": []}
    for i in range(1, 3000):
        child = {"code": f"N{i}", "boundaryType": "L", "children": []}
        node["children"].append(child)
        node = child
    tree = build_tree(TENANT, "DEEP", [root], None)
    assert tree.leaves_of("N0") == {"N2999"}
