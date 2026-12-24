import pytest

from app.errors import CrosswalkError
from app.geometry_footprint import place
from app.schemas import CompareRequest, FootprintRequest, TranslateRequest
from app.service import spread
from app.settings import load_settings
from tests.conftest import TENANT
from tests.test_service import CheckedSource, make


def footprint(service, subject, token="administrator", **extra):
    request = {"tenantId": TENANT, "RequestInfo": {"authToken": token}, "subject": subject}
    return service.footprint(FootprintRequest(**request, mode="geometry", **extra))


def found(result):
    return {finding["kind"]: finding["count"] for finding in result["findings"]}


ALDER = {"hierarchyType": "HEALTH", "code": "HF_ALDER"}


def test_a_footprint_by_geometry_names_its_source_cells_and_resolution():
    service, _ = make()
    result = footprint(service, ALDER, includeAtoms=True)
    assert {k: result[k] for k in ("source", "atomKind", "weightedBy", "cellResolution")} == {
        "source": "geometry",
        "atomKind": "H3 cell",
        "weightedBy": "cells",
        "cellResolution": 8,
    }
    assert (result["units"], result["placedByGeometry"], result["geometryCoverage"]) == (
        21,
        True,
        1.0,
    )
    assert found(result) == {"gap": 13, "spill": 9}
    assert len(result["atoms"]) == 21 and result["subject"]["intendedUnits"] == 3
    assert "pointRadiusMetres" not in result


def test_a_point_radius_is_used_only_when_asked_and_the_response_says_so():
    service, _ = make()
    dove = {"hierarchyType": "HEALTH", "code": "HF_DOVE"}
    plain = footprint(service, dove)
    assert found(plain) == {"point only": 1, "sibling overlap": 5}
    wide = footprint(service, dove, pointRadiusMetres=1200)
    assert wide["pointRadiusMetres"] == 1200 and wide["units"] > plain["units"]
    assert found(wide)["point with radius"] == 1
    with pytest.raises(ValueError):
        FootprintRequest(tenantId=TENANT, subject=dove, pointRadiusMetres=-5)


def test_a_subject_below_the_coverage_setting_is_not_placed():
    service, _ = make({"GEOMETRY_MIN_COVERAGE": "0.7"})
    result = footprint(service, {"hierarchyType": "HEALTH", "code": "HF_BIRCH"})
    assert (result["units"], result["placedByGeometry"]) == (0, False)
    assert result["geometryCoverage"] == round(2 / 3, 4)
    assert found(result)["not placed by geometry"] == 1


def test_projects_and_campaigns_are_placed_by_the_geometry_of_their_boundaries():
    service, _ = make()
    project = footprint(service, {"kind": "project", "projectId": "bn-alder"})
    assert (project["units"], found(project)) == (21, {"gap": 13, "spill": 9})
    nets = {"kind": "campaign", "rootProjectId": "bn-root", "hierarchyType": "HEALTH"}
    campaign = footprint(service, nets)  # Alder, Birch and Cedar; V06 has no usable geometry
    assert campaign["units"] == 21 + 14 + 13
    kinds = found(campaign)
    assert kinds["gap"] == 3 and kinds["no geometry"] == 1  # the gap is the one by code
    assert "spill" not in kinds and campaign["subject"]["leavesWithGeometry"] == 8


def test_geometry_is_refused_when_the_tree_is_even_though_the_geometry_call_would_answer():
    service, source = make(source_type=CheckedSource)
    assert footprint(service, ALDER)["units"] == 21  # an administrator loads tree and geometry
    asked = source.geometry_calls
    for token in ("supervisor", "made-up", ""):
        with pytest.raises(CrosswalkError) as error:
            footprint(service, ALDER, token=token)
        assert error.value.status == 401
    assert source.geometry_calls == asked  # never asked for, and the cached copy not served
    # the boundary search itself would have answered that caller
    assert source.boundaries(TENANT, ["V01"], {"authToken": "made-up"})[0]["code"] == "V01"
    assert footprint(service, ALDER, token="distributor")["units"] == 21


def test_geometry_is_fetched_once_and_only_for_the_subjects_own_boundaries():
    service, source = make(source_type=CheckedSource)
    seen = []
    plain = source.boundaries
    source.boundaries = lambda tenant, codes, sign_in: (
        seen.append(codes) or plain(tenant, codes, sign_in)
    )
    footprint(service, ALDER)
    footprint(service, ALDER)
    assert seen == [["HF_ALDER", "V01", "V02", "V03"]]


def test_a_request_needing_too_many_boundaries_is_refused_before_any_is_read():
    service, source = make({"GEOMETRY_MAX_LEAVES": "3"}, source_type=CheckedSource)
    with pytest.raises(CrosswalkError, match="geometry of 4 boundaries and at most 3") as error:
        footprint(service, ALDER)
    assert (error.value.status, source.geometry_calls) == (422, 0)


def compare(service, subjects, token="administrator", **extra):
    request = {"tenantId": TENANT, "RequestInfo": {"authToken": token}, "subjects": subjects}
    return service.compare(CompareRequest(**request, **extra))


def translate(service, subject, hierarchy_type, level, token="administrator", **extra):
    target = {"hierarchyType": hierarchy_type, "boundaryType": level, **extra.pop("target", {})}
    request = {"tenantId": TENANT, "RequestInfo": {"authToken": token}, "subject": subject}
    return service.translate(TranslateRequest(**request, target=target, **extra))


def zones(result):
    return {tuple(zone["subjects"]): zone["units"] for zone in result["zones"]}


def village_cells(seed, *codes):
    raws = {b["code"]: b["geometry"] for b in seed.boundaries(TENANT, list(codes), {})}
    found = place(raws, list(codes), load_settings({})).cells
    return frozenset().union(*found.values())


WATER_A = {"hierarchyType": "WATER", "code": "SCHEME_A", "label": "scheme"}
FACILITY = {**ALDER, "label": "facility"}


def test_trees_that_share_no_code_are_compared_by_geometry_with_no_records(seed):
    service, source = make({"RECORDS_ENABLED": "false"}, source_type=CheckedSource)
    result = compare(service, [FACILITY, WATER_A])
    assert (result["source"], result["atomKind"], result["weightedBy"]) == (
        "geometry",
        "H3 cell",
        "cells",
    )
    assert (result["comparable"], result["cellResolution"], source.record_probes) == (True, 8, 0)
    facility = village_cells(seed, "V01", "V02", "V03")
    scheme = village_cells(seed, "W01", "W02")
    assert zones(result) == {
        ("facility", "scheme"): len(facility & scheme),
        ("facility",): len(facility - scheme),
        ("scheme",): len(scheme - facility),
    }
    (row,) = result["matrix"]
    assert row["shareOfAInB"] == round(len(facility & scheme) / len(facility), 4)  # by cell count
    assert row["sharedUnits"] == len(facility & scheme) > 0
    assert "records" not in result["zones"][0]


def test_geometry_and_shared_code_answers_agree_where_a_tree_has_both(seed):
    """HEALTH and LOGISTICS share their villages, and each village has one polygon. The
    zones by geometry must be the zones by code, each holding its villages' cells."""
    service, _ = make()
    subjects = [
        {"hierarchyType": "HEALTH", "code": "D_EAST", "label": "district"},  # V01..V06
        {"hierarchyType": "LOGISTICS", "code": "HUB_1", "label": "hub 1"},  # V01 V02 V04 V07
        {"hierarchyType": "LOGISTICS", "code": "HUB_2", "label": "hub 2"},  # V03 V05 V08
    ]
    by_code = compare(service, subjects, includeAtoms=True)
    by_geometry = compare(service, subjects, mode="geometry")
    assert by_code["source"] == "shared codes" and by_geometry["source"] == "geometry"
    expected = {
        tuple(zone["subjects"]): len(village_cells(seed, *zone["atoms"]))
        for zone in by_code["zones"]
    }
    expected = {signature: cells for signature, cells in expected.items() if cells}
    assert zones(by_geometry) == expected  # V06 has no usable geometry, so its zone is gone
    assert len(expected) == 4


def test_auto_tries_shared_codes_then_geometry_then_records():
    service, source = make(source_type=CheckedSource)
    hub = {"hierarchyType": "LOGISTICS", "code": "HUB_1", "label": "hub"}
    assert compare(service, [FACILITY, hub])["source"] == "shared codes"
    assert source.geometry_calls == 0  # shared codes answered: geometry was never asked for
    assert compare(service, [FACILITY, WATER_A])["source"] == "geometry"
    lone = {"hierarchyType": "SCHOOLS", "code": "V90", "label": "lone"}  # geometry is null
    assert compare(service, [lone, WATER_A])["source"] == "records"
    strict, _ = make({"GEOMETRY_MIN_COVERAGE": "1.0"})
    birch = {"hierarchyType": "HEALTH", "code": "HF_BIRCH", "label": "birch"}  # coverage 2 of 3
    assert compare(strict, [birch, WATER_A])["source"] == "records"


def test_auto_looks_at_a_few_leaves_before_fetching_the_geometry_of_all():
    service, source = make({"GEOMETRY_SAMPLE_CODES": "2"}, source_type=CheckedSource)
    asked = []
    plain = source.boundaries
    source.boundaries = lambda tenant, codes, who: asked.append(codes) or plain(tenant, codes, who)
    hill = {"hierarchyType": "SCHOOLS", "code": "V90", "label": "lone"}
    country = {"hierarchyType": "WATER", "code": "WNOR", "label": "water"}
    assert compare(service, [hill, country])["source"] == "records"
    assert asked == [["V90"]]  # nothing there, so the water tree's geometry was not fetched
    asked.clear()
    assert compare(service, [country, FACILITY])["source"] == "geometry"
    # two of each subject's leaves are looked at: the first and the last
    assert asked[:2] == [["W01", "W03"], ["V01", "V03"]] and len(asked) == 3


def test_asking_for_geometry_where_a_subject_has_none_is_not_comparable():
    service, _ = make()
    lone = {"hierarchyType": "SCHOOLS", "code": "V90", "label": "lone"}
    result = compare(service, [lone, WATER_A], mode="geometry")
    assert (result["source"], result["comparable"]) == ("geometry", False)
    assert result["reason"] == "not placed by geometry: lone" and result["zones"] == []


def test_campaign_dates_are_kept_when_comparing_by_geometry():
    service, _ = make()
    nets = {"kind": "campaign", "rootProjectId": "bn-root", "hierarchyType": "HEALTH", "label": "n"}
    result = compare(service, [nets, WATER_A], mode="geometry")
    both = next(zone for zone in result["zones"] if len(zone["subjects"]) == 2)
    assert (both["overlapDays"], both["datedSubjects"]) == (31, 1)


def test_a_facility_is_restated_in_water_schemes_by_geometry(seed):
    service, _ = make({"RECORDS_ENABLED": "false"})
    result = translate(service, FACILITY, "WATER", "WATER_SCHEME")
    assert (result["source"], result["comparable"]) == ("geometry", True)
    assert result["sharesAre"].startswith("split: each cell of the subject is divided equally")
    facility = village_cells(seed, "V01", "V02", "V03")
    scheme = village_cells(seed, "W01", "W02")
    (row,) = result["units"]  # scheme B's supply area is elsewhere
    assert (row["code"], row["cellsInCommon"], row["unitCells"]) == (
        "SCHEME_A",
        len(facility & scheme),
        len(scheme),
    )
    assert row["shareOfSubjectInUnit"] == round(len(facility & scheme) / len(facility), 4)
    assert result["placedShare"] == row["shareOfSubjectInUnit"]
    assert result["unplaced"]["cells"] == len(facility - scheme) > 0
    assert (result["targetLeaves"], result["targetLeavesWithGeometry"]) == (3, 3)


def test_a_cell_claimed_by_two_target_units_is_split_equally_between_them():
    """V11 and V12 overlap in five cells. Restated village by village, a cell both claim
    counts half for each."""
    service, _ = make()
    dove = {"hierarchyType": "HEALTH", "code": "HF_DOVE"}  # V10 (point), V11, V12
    result = translate(service, dove, "HEALTH", "VILLAGE", mode="geometry")
    by_code = {row["code"]: row for row in result["units"]}
    assert by_code["V11"]["subjectCellsSplitToUnit"] == 2 + 5 / 2  # 7 cells, 5 of them shared
    assert by_code["V12"]["subjectCellsSplitToUnit"] == 7 + 5 / 2
    assert by_code["V10"]["subjectCellsSplitToUnit"] == 1
    assert sum(row["shareOfSubjectInUnit"] for row in result["units"]) == pytest.approx(1, abs=1e-3)
    assert result["unplaced"] == {"share": 0.0, "cells": 0} and result["placedShare"] == 1.0
    assert sum(row["overlapShareOfSubject"] for row in result["units"]) > 1


def test_a_large_target_tree_needs_a_node_to_look_within():
    service, _ = make({"GEOMETRY_MAX_LEAVES": "6"})
    with pytest.raises(CrosswalkError, match="name a node to look within") as error:
        translate(service, ALDER, "LOGISTICS", "DISTRIBUTION_HUB", mode="geometry")
    assert error.value.status == 422
    inside = translate(
        service, ALDER, "LOGISTICS", "DISTRIBUTION_HUB", mode="geometry", target={"within": "HUB_1"}
    )
    assert [row["code"] for row in inside["units"]] == ["HUB_1"] and inside["targetLeaves"] == 4
    assert inside["unplaced"]["cells"] == 7  # V03 is in hub 2, which was not looked at
    with pytest.raises(CrosswalkError) as error:
        translate(
            service, ALDER, "LOGISTICS", "DISTRIBUTION_HUB", mode="geometry", target={"within": "X"}
        )
    assert error.value.status == 404


def test_translating_by_geometry_passes_the_same_gate_and_refuses_what_it_cannot_place():
    service, source = make(source_type=CheckedSource)
    translate(service, FACILITY, "WATER", "WATER_SCHEME")
    asked = source.geometry_calls
    with pytest.raises(CrosswalkError) as error:
        translate(service, FACILITY, "WATER", "WATER_SCHEME", token="supervisor")
    assert (error.value.status, source.geometry_calls) == (401, asked)
    lone = {"hierarchyType": "SCHOOLS", "code": "V90"}
    refused = translate(service, lone, "WATER", "WATER_SCHEME", mode="geometry")
    assert (refused["comparable"], refused["units"]) == (False, [])
    with pytest.raises(CrosswalkError, match="no boundaries of type VILLAGE"):
        translate(service, FACILITY, "WATER", "VILLAGE", mode="geometry")


def test_the_sample_is_spread_over_the_codes_first_last_and_evenly_between():
    codes = [f"C{number:03d}" for number in range(100)]
    picked = spread(codes, 20)
    assert len(picked) == len(set(picked)) == 20
    assert (picked[0], picked[-1]) == ("C000", "C099")
    gaps = {int(b[1:]) - int(a[1:]) for a, b in zip(picked, picked[1:], strict=False)}
    assert gaps <= {5, 6}  # evenly between
    assert spread(codes[:7], 20) == codes[:7] and spread(codes, 1) == ["C000"]
    assert spread(codes, 2) == ["C000", "C099"]


def test_geometry_that_only_the_later_codes_of_a_tree_have_is_still_found():
    """Only the last fifth of the codes carry geometry. Taking the first twenty in sorted
    order would look at none of them."""
    service, _ = make()
    assert service.settings.geometry_sample_codes == 20
    codes = [f"C{number:03d}" for number in range(100)]
    polygon = {"type": "Point", "coordinates": [2.0, 2.0]}
    asked = []

    class LaterCodesOnly:
        def boundaries(self, tenant, wanted, request_info):
            asked.extend(wanted)
            return [{"code": c, "geometry": polygon if c >= "C080" else None} for c in wanted]

    service.geometry._source = LaterCodesOnly()
    request = FootprintRequest(tenantId=TENANT, subject=ALDER)
    assert service._some_geometry(request, frozenset(codes)) is True
    assert sorted(asked) == spread(codes, 20)
    assert not any(code >= "C080" for code in sorted(codes)[:20])  # what the old sample saw
    assert service._some_geometry(request, frozenset(codes[:80])) is False
