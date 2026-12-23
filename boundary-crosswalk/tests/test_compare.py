import pytest

from app.compare import find_zones, not_comparable_reason, pair_matrix, tree_overlap
from app.errors import CrosswalkError
from app.footprint import SOURCE_SHARED_CODES, boundary_footprint
from app.tree import build_tree
from tests.test_tree import load


@pytest.fixture
def trees(seed):
    return {name: load(seed, name) for name in ("HEALTH", "LOGISTICS", "SCHOOLS")}


def labels(zone, footprints):
    return [footprints[i].label for i in zone.members]


def test_a_footprint_names_its_source_and_units(trees):
    footprint = boundary_footprint(trees["HEALTH"], "HF_BIRCH")
    assert footprint.atoms == {"V04", "V05", "V06"}
    assert footprint.describe() == {
        "label": "HEALTH:HF_BIRCH",
        "kind": "boundary",
        "hierarchyType": "HEALTH",
        "code": "HF_BIRCH",
        "boundaryType": "HEALTH_FACILITY",
        "units": 3,
        "source": SOURCE_SHARED_CODES,
    }
    assert footprint.findings == ()


def test_an_unknown_code_is_not_found(trees):
    with pytest.raises(CrosswalkError) as error:
        boundary_footprint(trees["HEALTH"], "HUB_1")
    assert error.value.status == 404


def test_ragged_leaves_are_reported_as_a_finding(trees):
    footprint = boundary_footprint(trees["SCHOOLS"], "Z_CENTRAL", "zone")
    (finding,) = footprint.findings
    assert finding.as_dict()["kind"] == "ragged leaf"
    assert (finding.count, finding.subject) == (1, "zone")


def test_share_is_directional(trees):
    facility = boundary_footprint(trees["HEALTH"], "HF_BIRCH")  # V04 V05 V06
    hub = boundary_footprint(trees["LOGISTICS"], "HUB_1")  # V01 V02 V04 V07
    footprints = [facility, hub]
    (row,) = pair_matrix(footprints, find_zones(footprints))
    assert row["sharedUnits"] == 1
    assert row["shareOfAInB"] == round(1 / 3, 4)
    assert row["shareOfBInA"] == 0.25
    assert (row["onlyInA"], row["onlyInB"]) == (2, 3)


def test_three_subjects_give_zones_by_signature_not_only_pairs(trees):
    footprints = [
        boundary_footprint(trees["HEALTH"], "D_EAST", "district"),  # V01..V06
        boundary_footprint(trees["LOGISTICS"], "HUB_2", "hub"),  # V03 V05 V08
        boundary_footprint(trees["SCHOOLS"], "C_RIVER", "school"),  # V05 V06 V08
    ]
    zones = {tuple(labels(z, footprints)): z.atoms for z in find_zones(footprints)}
    assert zones == {
        ("district",): {"V01", "V02", "V04"},
        ("district", "hub"): {"V03"},
        ("district", "school"): {"V06"},
        ("hub", "school"): {"V08"},
        ("district", "hub", "school"): {"V05"},
    }


def test_zones_partition_the_union_and_the_matrix_agrees_with_plain_sets(trees):
    footprints = [
        boundary_footprint(trees["HEALTH"], "D_WEST"),
        boundary_footprint(trees["LOGISTICS"], "R_NORTH"),
        boundary_footprint(trees["LOGISTICS"], "HUB_3"),
        boundary_footprint(trees["SCHOOLS"], "NOR"),
    ]
    zones = find_zones(footprints)
    union = frozenset().union(*(f.atoms for f in footprints))
    assert sum(len(z.atoms) for z in zones) == len(union)
    assert frozenset().union(*(z.atoms for z in zones)) == union
    by_label = {f.label: f.atoms for f in footprints}
    for row in pair_matrix(footprints, zones):
        assert row["sharedUnits"] == len(by_label[row["a"]] & by_label[row["b"]])


def test_an_empty_footprint_has_no_share():
    empty = build_tree("demo", "EMPTY", [], None)
    assert tree_overlap([empty, empty])[0]["commonWith"] == []
    assert tree_overlap([empty])[0]["leaves"] == 0


def test_each_tree_reports_the_share_of_its_leaves_that_are_common(trees):
    report = {r["hierarchyType"]: r for r in tree_overlap([trees["HEALTH"], trees["SCHOOLS"]])}
    assert report["HEALTH"]["commonWith"] == [
        {"hierarchyType": "SCHOOLS", "sharedLeaves": 5, "shareOfLeaves": round(5 / 12, 4)}
    ]
    assert report["SCHOOLS"]["commonWith"][0]["shareOfLeaves"] == round(5 / 7, 4)
    assert not_comparable_reason(list(trees.values())) is None


def test_trees_with_no_common_leaf_are_refused_and_partly_shared_ones_are_not(trees):
    other = build_tree("demo", "ROADS", [{"code": "X1", "children": []}], None)
    reason = not_comparable_reason([trees["HEALTH"], trees["SCHOOLS"], other])
    assert "HEALTH" in reason and "ROADS" in reason
    assert not_comparable_reason([trees["HEALTH"]]) is None
