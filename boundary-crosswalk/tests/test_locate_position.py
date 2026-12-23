import logging

import pytest

from app.errors import CrosswalkError
from app.geometry import contains, read_shape
from app.schemas import LocateRequest
from tests.conftest import TENANT
from tests.test_service import CheckedSource, make

TREES = ["HEALTH", "LOGISTICS", "WATER"]


def geometry_of(seed, code):
    (boundary,) = seed.boundaries(TENANT, [code], {})
    return read_shape(boundary["geometry"], 1000)


def corners(seed, code):
    ring = geometry_of(seed, code).polygons[0][0]
    latitudes, longitudes = [p[0] for p in ring], [p[1] for p in ring]
    return min(latitudes), min(longitudes), max(latitudes), max(longitudes)


def locate(service, latitude, longitude, trees=TREES, token="administrator", **extra):
    request = LocateRequest(
        tenantId=TENANT,
        RequestInfo={"authToken": token},
        latitude=latitude,
        longitude=longitude,
        hierarchyTypes=trees,
        **extra,
    )
    return {tree["hierarchyType"]: tree for tree in service.locate(request)["trees"]}


def test_a_position_inside_a_village_is_placed_in_every_tree_that_has_it(seed):
    service, _ = make()
    south, west, north, east = corners(seed, "V04")
    found = locate(service, south + 0.002, west + 0.002)  # the south part, outside W02
    assert [node["code"] for node in found["HEALTH"]["path"]][-2:] == ["HF_BIRCH", "V04"]
    assert [node["code"] for node in found["LOGISTICS"]["path"]][-2:] == ["HUB_1", "V04"]
    assert found["HEALTH"]["matchedBy"] == "inside its polygon"
    assert found["WATER"] == {"hierarchyType": "WATER", "found": False, "leavesSearched": 3}


def test_the_answer_names_its_source_and_never_repeats_the_position(seed):
    service, _ = make()
    south, west, north, east = corners(seed, "V01")
    request = LocateRequest(
        tenantId=TENANT, latitude=south + 0.004, longitude=west + 0.004, hierarchyTypes=["HEALTH"]
    )
    answer = service.locate(request)
    assert (answer["source"], answer["by"], answer["cellResolution"]) == ("geometry", "position", 8)
    assert "latitude" not in str(answer) and str(south + 0.004) not in str(answer)


def test_a_position_on_an_edge_and_just_past_it_are_decided_exactly_not_by_cell(seed):
    """The two positions are a few metres apart, far closer than a cell is wide."""
    service, _ = make()
    south, west, north, east = corners(seed, "V01")
    middle = (south + north) / 2
    assert locate(service, middle, east, ["HEALTH"])["HEALTH"]["path"][-1]["code"] == "V01"
    assert locate(service, middle, east - 0.00003, ["HEALTH"])["HEALTH"]["found"] is True
    assert locate(service, middle, east + 0.00003, ["HEALTH"])["HEALTH"]["found"] is False
    assert locate(service, south, west, ["HEALTH"])["HEALTH"]["found"] is True  # a corner


def test_a_position_outside_every_boundary_is_not_found_and_a_hole_is_outside(seed):
    service, _ = make()
    assert locate(service, 2.5, 2.5)["HEALTH"]["found"] is False
    south, west, north, east = corners(seed, "V07")
    in_hole = ((south + north) / 2, (west + east) / 2)
    assert locate(service, *in_hole, ["HEALTH"])["HEALTH"]["found"] is False
    assert locate(service, south + 0.001, west + 0.001, ["HEALTH"])["HEALTH"]["found"] is True
    shape = geometry_of(seed, "V07")
    assert not contains(shape, *in_hole) and contains(shape, south + 0.001, west + 0.001)


def test_overlapping_boundaries_are_both_named_and_no_winner_is_picked(seed):
    service, _ = make()
    south, west, north, east = corners(seed, "V11")
    found = locate(service, (south + north) / 2, east - 0.001, ["HEALTH"])["HEALTH"]
    assert (found["path"][-1]["code"], found["alsoIn"]) == ("V11", ["V12"])


def test_a_point_boundary_is_matched_only_by_sharing_its_cell(seed):
    service, _ = make()
    point = geometry_of(seed, "V10").point
    found = locate(service, point[0] + 0.0005, point[1], ["HEALTH"])["HEALTH"]
    assert found["path"][-1]["code"] == "V10" and "point only" in found["matchedBy"]
    assert locate(service, point[0] + 0.02, point[1] + 0.05, ["HEALTH"])["HEALTH"]["found"] is False


def test_a_large_tree_needs_a_node_to_search_within(seed):
    service, _ = make({"GEOMETRY_MAX_LEAVES": "6"})
    south, west, north, east = corners(seed, "V01")
    position = ((south + north) / 2, (west + east) / 2)
    with pytest.raises(CrosswalkError, match="name a node of it to search within") as error:
        locate(service, *position, ["HEALTH"])
    assert error.value.status == 422
    inside = locate(service, *position, ["HEALTH"], within={"HEALTH": "D_EAST"})["HEALTH"]
    assert (inside["path"][-1]["code"], inside["leavesSearched"]) == ("V01", 6)
    elsewhere = locate(service, *position, ["HEALTH"], within={"HEALTH": "D_WEST"})["HEALTH"]
    assert elsewhere["found"] is False
    with pytest.raises(CrosswalkError) as error:
        locate(service, *position, ["HEALTH"], within={"HEALTH": "NOPE"})
    assert error.value.status == 404


def test_locating_by_position_passes_the_tree_gate_and_logs_no_coordinates(seed, caplog):
    service, source = make(source_type=CheckedSource)
    south, west, north, east = corners(seed, "V01")
    position = (south + 0.00412, west + 0.00377)
    with caplog.at_level(logging.DEBUG):
        assert locate(service, *position, ["HEALTH"])["HEALTH"]["found"] is True
        asked = source.geometry_calls
        with pytest.raises(CrosswalkError) as error:
            locate(service, *position, ["HEALTH"], token="supervisor")
    assert (error.value.status, source.geometry_calls) == (401, asked)
    for number in position:
        assert str(number) not in caplog.text and str(number)[:7] not in caplog.text


def test_a_request_gives_either_a_code_or_a_whole_position():
    for body in ({}, {"latitude": 2.0}, {"code": "V01", "latitude": 2.0, "longitude": 2.0}):
        with pytest.raises(ValueError, match="either code, or both latitude and longitude"):
            LocateRequest(tenantId=TENANT, hierarchyTypes=["HEALTH"], **body)
    with pytest.raises(ValueError):
        LocateRequest(tenantId=TENANT, hierarchyTypes=["HEALTH"], latitude=95, longitude=2)
