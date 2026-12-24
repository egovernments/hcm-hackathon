import pytest

from app.errors import CrosswalkError
from app.sources import all_projects
from tests.conftest import TENANT


def leaf_codes(nodes):
    for node in nodes:
        if node["children"]:
            yield from leaf_codes(node["children"])
        else:
            yield node["code"]


def test_seed_has_four_hierarchy_types_in_service_shape(seed):
    definitions = seed.hierarchy_definitions(TENANT, {})
    assert [d["hierarchyType"] for d in definitions] == ["HEALTH", "LOGISTICS", "SCHOOLS", "WATER"]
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


def test_seed_projects_come_in_the_project_services_shape(seed):
    (root,) = seed.projects(TENANT, ["bn-root"], False, {})
    assert root["address"] == {"tenantId": TENANT, "boundary": "NOR", "boundaryType": "COUNTRY"}
    assert root["parent"] is None and "descendants" not in root
    assert root["startDate"] < root["endDate"]


def test_a_root_project_brings_its_descendants_on_request(seed):
    (root,) = seed.projects(TENANT, ["bn-root"], True, {})
    below = {p["id"] for p in root["descendants"]}
    assert below == {"bn-east", "bn-alder", "bn-birch", "bn-west", "bn-cedar"}
    assert seed.projects(TENANT, ["no-such-project"], True, {}) == []
    assert seed.projects("nowhere", ["bn-root"], True, {}) == []


def test_descendants_are_listed_once_whether_flat_or_nested(seed):
    flat = seed.projects(TENANT, ["bn-root", "bn-east"], True, {})
    assert len(all_projects(flat)) == 6
    nested = [{"id": "a", "descendants": [{"id": "b", "descendants": [{"id": "c"}]}]}]
    assert [p["id"] for p in all_projects(nested)] == ["a", "b", "c"]


def test_a_fourth_tree_shares_no_code_with_the_others(seed):
    water = set(leaf_codes(seed.relationships(TENANT, "WATER", {})))
    health = set(leaf_codes(seed.relationships(TENANT, "HEALTH", {})))
    assert water == {"W01", "W02", "W03"} and not water & health


def test_seed_boundaries_come_in_the_boundary_services_shape(seed):
    found = {
        b["code"]: b for b in seed.boundaries(TENANT, ["V01", "V05", "V10", "V90", "NOPE"], {})
    }
    assert set(found) == {"V01", "V05", "V10", "V90"}  # an unknown code is simply left out
    assert set(found["V01"]) == {"id", "tenantId", "code", "geometry", "additionalDetails"}
    assert found["V01"]["geometry"]["type"] == "Polygon"
    assert isinstance(found["V05"]["geometry"], str)  # some services store geometry as text
    assert found["V10"]["geometry"]["type"] == "Point" and found["V90"]["geometry"] is None
    assert seed.boundaries("nowhere", ["V01"], {}) == []
