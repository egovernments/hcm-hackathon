from app.schemas import FootprintRequest
from tests.conftest import TENANT
from tests.test_service import make

NETS = {"kind": "campaign", "rootProjectId": "bn-root", "hierarchyType": "HEALTH"}


def footprint(service, subject, kind="all", **extra):
    request = FootprintRequest(
        tenantId=TENANT, subject=subject, mode="records", recordsKind=kind, **extra
    )
    return service.footprint(request)


def test_records_outside_the_intended_geometry_are_observed_not_intended_by_cell():
    """Scheme B's supply area has records in three cells: one inside its polygon, one in a
    village to the north and one far away."""
    service, _ = make()
    result = footprint(service, {"hierarchyType": "WATER", "code": "SCHEME_B"}, includeAtoms=True)
    assert result["observed"]["units"] == 3 and result["observed"]["records"] == 30
    assert result["observedNotIntendedByCell"]["units"] == 2
    assert result["observedNotIntendedByCell"]["records"] == 14 + 6
    assert len(result["observedNotIntendedByCell"]["atoms"]) == 2
    assert result["intendedByGeometry"] == {
        "source": "geometry",
        "atomKind": "H3 cell",
        "units": 16,
        "geometryCoverage": 1.0,
    }
    assert result["intendedNotObservedByCell"] == {"atomKind": "H3 cell", "units": 15}
    assert result["observedNotIntended"] is None  # by code this kind of record cannot say


def test_records_inside_the_intended_geometry_leave_nothing_outside():
    service, _ = make()
    result = footprint(service, {"hierarchyType": "HEALTH", "code": "HF_ALDER"})
    assert result["observedNotIntendedByCell"] == {"atomKind": "H3 cell", "units": 0, "records": 0}
    assert result["intendedNotObservedByCell"]["units"] == 21 - 3


def test_task_counts_outside_the_geometry_keep_the_minimum_and_the_rounding():
    """Six tasks were filed in the middle of V07, which is a hole in its polygon."""
    service, _ = make()
    result = footprint(service, NETS, "tasks")
    assert result["observedNotIntendedByCell"] == {"atomKind": "H3 cell", "units": 1, "records": 5}
    assert result["observedNotIntended"]["records"] == 5  # the answer by code is still there
    assert result["countsAre"] == "rounded down to a multiple of 5"
    higher, _ = make({"RECORDS_MIN_COUNT": "7"})
    none = footprint(higher, NETS, "tasks")["observedNotIntendedByCell"]
    assert none == {"atomKind": "H3 cell", "units": 0, "records": 0}  # six is below seven


def test_households_outside_the_geometry_follow_the_joint_release_rule():
    service, _ = make()
    result = footprint(service, {"hierarchyType": "WATER", "code": "SCHEME_B"}, "households")
    # ten households inside the polygon; elsewhere this supply area has none to show
    assert (result["observed"]["records"], result["observedNotIntendedByCell"]["units"]) == (10, 0)


def test_without_geometry_or_with_different_cell_sizes_nothing_is_claimed_by_cell():
    service, _ = make()
    lone = footprint(service, {"hierarchyType": "SCHOOLS", "code": "V90"})
    assert "observedNotIntendedByCell" not in lone and "intendedByGeometry" not in lone
    coarse, _ = make({"GEOMETRY_CELL_RESOLUTION": "7"})
    mixed = footprint(coarse, {"hierarchyType": "WATER", "code": "SCHEME_B"})
    assert "different cell sizes" in mixed["observedNotIntendedByCellNote"]
    assert "observedNotIntendedByCell" not in mixed
    strict, _ = make({"GEOMETRY_MIN_COVERAGE": "1.0"})
    birch = footprint(strict, {"hierarchyType": "HEALTH", "code": "HF_BIRCH"})  # coverage 2 of 3
    assert "observedNotIntendedByCell" not in birch
