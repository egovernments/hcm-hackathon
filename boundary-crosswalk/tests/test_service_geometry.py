import pytest

from app.errors import CrosswalkError
from app.schemas import FootprintRequest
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
