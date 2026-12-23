import pytest

from app.errors import CrosswalkError
from app.schemas import CompareRequest, FootprintRequest, TranslateRequest
from tests.conftest import TENANT
from tests.test_service import CheckedSource, make

NETS = {"kind": "campaign", "rootProjectId": "bn-root", "hierarchyType": "HEALTH", "label": "nets"}
SIGN_IN = {"authToken": "administrator"}


def footprint(service, subject, token="administrator", **extra):
    request = {"tenantId": TENANT, "RequestInfo": {"authToken": token}, "subject": subject}
    return service.footprint(
        FootprintRequest(**request, mode="records", recordsKind="tasks", includeAtoms=True, **extra)
    )


def found(result):
    return {finding["kind"]: finding["count"] for finding in result["findings"]}


def test_a_campaign_is_placed_by_its_own_tasks():
    service, _ = make()
    result = footprint(service, NETS)
    assert (result["source"], result["weightedBy"], result["recordsKind"]) == (
        "project tasks",
        "tasks",
        "tasks",
    )
    # tasks shown: V01 10, V02 8, V04 9, V05 7, and V07 6 filed by the Birch project
    assert (result["observed"]["units"], result["observed"]["records"]) == (5, 40)
    assert result["intended"]["units"] == 9
    assert result["intendedNotObserved"]["atoms"] == ["V03", "V06", "V08", "V09"]
    assert found(result)["cells below minimum"] == 2  # V03 has 3 tasks, V08 has 2


def test_tasks_filed_outside_their_own_projects_boundary_are_observed_not_intended():
    service, _ = make()
    result = footprint(service, NETS)
    # V07 belongs to the Cedar facility; six tasks there were filed by the Birch project
    assert result["observedNotIntended"] == {
        "atomKind": "leaf code",
        "units": 1,
        "records": 6,
        "atoms": ["V07"],
    }
    assert found(result)["observed, not intended"] == 1
    assert "observedNotIntendedNote" not in result
    birch = footprint(service, {"kind": "project", "projectId": "bn-birch"})
    assert birch["observedNotIntended"]["atoms"] == ["V07"]
    alder = footprint(service, {"kind": "project", "projectId": "bn-alder"})
    assert alder["observedNotIntended"] == {
        "atomKind": "leaf code",
        "units": 0,
        "records": 0,
        "atoms": [],
    }


def test_the_date_window_filters_tasks_by_the_day_they_were_done():
    service, _ = make()
    early = footprint(service, NETS, window={"from": "2026-03-01", "to": "2026-03-12"})
    assert (early["observed"]["units"], early["observed"]["records"]) == (3, 27)  # V01 V02 V04
    assert early["observedNotIntended"]["units"] == 0
    late = footprint(service, NETS, window={"from": "2026-03-26"})
    assert (late["observed"]["units"], late["observedNotIntended"]["atoms"]) == (1, ["V07"])
    one_day = footprint(service, NETS, window={"from": "2026-03-12", "to": "2026-03-12"})
    assert one_day["observed"]["records"] == 9


def test_tasks_on_a_project_above_the_childless_ones_are_still_read():
    """On real data tasks sit one level above the lowest projects. Here the district project
    has children, and a task filed on it must count for the campaign."""
    service, _ = make()
    rows = [("bn-east", "V06", 2.0, 2.0, 11)]
    service.observer._source.task_bins = lambda tenant, ids, span: rows if "bn-east" in ids else []
    result = footprint(service, NETS)
    assert (result["observed"]["records"], result["observedNotIntended"]["units"]) == (11, 0)
    assert "V06" not in result["intendedNotObserved"]["atoms"]


def test_no_task_count_below_the_minimum_is_returned():
    service, _ = make({"RECORDS_MIN_COUNT": "7"})
    result = footprint(service, NETS)
    assert result["observed"]["records"] == 10 + 8 + 9 + 7  # V07's six are now too few
    assert result["observedNotIntended"] == {
        "atomKind": "leaf code",
        "units": 0,
        "records": 0,
        "atoms": [],
    }


def test_two_campaigns_are_compared_by_their_own_tasks_within_a_window():
    service, _ = make()
    smc = {
        "kind": "campaign",
        "rootProjectId": "smc-root",
        "hierarchyType": "LOGISTICS",
        "label": "smc",
    }
    request = CompareRequest(
        tenantId=TENANT,
        RequestInfo=SIGN_IN,
        subjects=[NETS, smc],
        mode="records",
        recordsKind="tasks",
        window={"from": "2026-03-01", "to": "2026-03-31"},
    )
    result = service.compare(request)
    zones = {tuple(zone["subjects"]): zone for zone in result["zones"]}
    # both have tasks shown in the cells of V01 and V04
    assert zones[("nets", "smc")]["records"] == {"nets": 19, "smc": 11}
    assert (result["source"], result["weightedBy"]) == ("project tasks", "tasks")
    assert result["matrix"][0]["shareOfBInA"] == 1.0


def test_a_campaign_is_restated_in_another_trees_units_by_its_tasks():
    service, _ = make()
    request = TranslateRequest(
        tenantId=TENANT,
        RequestInfo=SIGN_IN,
        subject=NETS,
        target={"hierarchyType": "WATER", "boundaryType": "WATER_SCHEME"},
        recordsKind="tasks",
    )
    result = service.translate(request)
    shares = {row["code"]: row["shareOfSubjectInUnit"] for row in result["units"]}
    # tasks: V01 10 (scheme A only), V02 8 (A 7 and B 14), V04 9 (A only); V05 and V07 unplaced
    assert shares["SCHEME_A"] == round((10 + 8 / 3 + 9) / 40, 4)
    assert shares["SCHEME_B"] == round((16 / 3) / 40, 4)
    assert result["unplaced"]["records"] == 13


def test_tasks_need_a_project_or_campaign_and_pass_the_same_gate():
    service, source = make(source_type=CheckedSource)
    with pytest.raises(CrosswalkError, match="tasks belong to projects") as error:
        footprint(service, {"hierarchyType": "HEALTH", "code": "HF_BIRCH"})
    assert error.value.status == 422
    with pytest.raises(CrosswalkError) as error:
        footprint(service, NETS, token="mapper")
    assert (error.value.status, error.value.code) == (403, "RECORDS_NOT_ALLOWED")
    off, _ = make({"RECORDS_ENABLED": "false"})
    with pytest.raises(CrosswalkError, match="switched off"):
        footprint(off, NETS)
