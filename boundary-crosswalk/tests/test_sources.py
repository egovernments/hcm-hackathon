import pytest

from app.errors import CrosswalkError
from tests.conftest import TENANT


def leaf_codes(nodes):
    for node in nodes:
        if node["children"]:
            yield from leaf_codes(node["children"])
        else:
            yield node["code"]


def test_seed_has_three_hierarchy_types_in_service_shape(seed):
    definitions = seed.hierarchy_definitions(TENANT, {})
    assert [d["hierarchyType"] for d in definitions] == ["HEALTH", "LOGISTICS", "SCHOOLS"]
    levels = definitions[0]["boundaryHierarchy"]
    assert levels[0]["parentBoundaryType"] is None
    assert levels[1]["parentBoundaryType"] == levels[0]["boundaryType"]


def test_two_trees_share_every_leaf_and_group_them_differently(seed):
    health = seed.relationships(TENANT, "HEALTH", {})
    logistics = seed.relationships(TENANT, "LOGISTICS", {})
    assert set(leaf_codes(health)) == set(leaf_codes(logistics))
    facility = health[0]["children"][0]["children"][0]
    hub = logistics[0]["children"][0]["children"][0]
    assert set(leaf_codes([facility])) != set(leaf_codes([hub]))


def test_third_tree_covers_only_part_of_the_area(seed):
    health = set(leaf_codes(seed.relationships(TENANT, "HEALTH", {})))
    schools = set(leaf_codes(seed.relationships(TENANT, "SCHOOLS", {})))
    assert schools & health and health - schools and schools - health


def test_unknown_tenant_has_no_definitions(seed):
    assert seed.hierarchy_definitions("nowhere", {}) == []


def test_unknown_hierarchy_type_is_not_found(seed):
    with pytest.raises(CrosswalkError) as error:
        seed.relationships(TENANT, "ROADS", {})
    assert error.value.status == 404


@pytest.mark.parametrize("name", ["../demo", "a/b", "", ".."])
def test_names_cannot_leave_the_seed_folder(seed, name):
    with pytest.raises(CrosswalkError) as error:
        seed.relationships(name, "HEALTH", {})
    assert error.value.status == 422
