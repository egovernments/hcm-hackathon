import pytest

from app.errors import CrosswalkError
from app.schemas import CompareRequest, FootprintRequest, TranslateRequest
from tests.conftest import TENANT
from tests.test_service import CheckedSource, make

BEDNETS = {
    "kind": "campaign",
    "rootProjectId": "bn-root",
    "hierarchyType": "HEALTH",
    "label": "nets",
}
MALARIA = {
    "kind": "campaign",
    "rootProjectId": "smc-root",
    "hierarchyType": "LOGISTICS",
    "label": "smc",
}
SCHOOL = {"kind": "project", "projectId": "sch-river", "label": "school"}


def compare(service, subjects, token="administrator", **extra):
    request = {"tenantId": TENANT, "RequestInfo": {"authToken": token}, "subjects": subjects}
    return service.compare(CompareRequest(**request, **extra))


def footprint(service, subject, token="administrator"):
    request = FootprintRequest(
        tenantId=TENANT, RequestInfo={"authToken": token}, subject=subject, includeAtoms=True
    )
    return service.footprint(request)


def zones(result):
    return {tuple(z["subjects"]): z for z in result["zones"]}


def test_two_campaigns_from_different_trees_share_units_and_days():
    service, _ = make()
    result = compare(service, [BEDNETS, MALARIA])
    both = zones(result)[("nets", "smc")]
    # nets: V01..V09 by facility; smc: hubs 1 and 2 = V01 V02 V03 V04 V05 V07 V08
    assert both["units"] == 7
    assert (both["overlapDays"], both["overlapFrom"], both["overlapTo"]) == (
        12,
        "2026-03-20",
        "2026-03-31",
    )
    assert zones(result)[("nets",)]["overlapDays"] == 31
    (row,) = result["matrix"]
    assert (row["sharedUnits"], row["shareOfBInA"], row["overlapDays"]) == (7, 1.0, 12)
    assert {f["kind"]: f["count"] for f in result["findings"]} == {"gap": 5}
    assert [f["count"] for f in result["findings"]] == [3, 5]


def test_any_mix_of_boundary_project_and_campaign_is_compared():
    service, _ = make()
    district = {"hierarchyType": "HEALTH", "code": "D_EAST", "label": "district"}
    result = compare(service, [district, BEDNETS, SCHOOL])
    everyone = zones(result)[("district", "nets", "school")]
    assert (everyone["units"], everyone["datedSubjects"], everyone["overlapDays"]) == (2, 2, 0)
    assert zones(result)[("district", "nets")]["datedSubjects"] == 1
    kinds = [s["kind"] for s in result["subjects"]]
    assert kinds == ["boundary", "campaign", "project"]


def test_a_window_drops_dated_subjects_outside_it_and_clips_the_overlap():
    service, _ = make()
    district = {"hierarchyType": "HEALTH", "code": "D_EAST", "label": "district"}
    window = {"from": "2026-03-25", "to": "2026-04-30"}
    result = compare(service, [district, BEDNETS, MALARIA, SCHOOL], window=window)
    assert result["outsideWindow"] == ["school"]
    assert [s["label"] for s in result["subjects"]] == ["district", "nets", "smc"]
    assert zones(result)[("district", "nets", "smc")]["overlapDays"] == 7
    assert result["window"] == window
    with pytest.raises(CrosswalkError, match="after window.to"):
        compare(service, [BEDNETS, MALARIA], window={"from": "2026-04-01", "to": "2026-03-01"})


def test_the_hierarchy_type_is_inferred_only_when_one_tree_holds_the_boundary():
    service, _ = make()
    inferred = footprint(service, {"kind": "project", "projectId": "bn-birch"})
    assert inferred["subject"]["hierarchyType"] == "HEALTH"
    assert inferred["subject"]["hierarchyTypeFrom"].startswith("inferred")
    assert inferred["atoms"] == ["V04", "V05", "V06"]
    named = footprint(
        service, {"kind": "project", "projectId": "bn-birch", "hierarchyType": "HEALTH"}
    )
    assert named["subject"]["hierarchyTypeFrom"] == "request"
    # the country code is in all three trees: never guessed
    with pytest.raises(CrosswalkError, match="HEALTH, LOGISTICS, SCHOOLS") as error:
        footprint(service, {"kind": "project", "projectId": "bn-root"})
    assert error.value.status == 422
    # with its descendants, only one tree holds every boundary
    whole = footprint(service, {"kind": "campaign", "rootProjectId": "bn-root"})
    assert (whole["subject"]["hierarchyType"], whole["units"]) == ("HEALTH", 9)


def test_a_campaign_can_be_a_set_of_project_ids():
    service, _ = make()
    subject = {"kind": "campaign", "projectIds": ["smc-hub1", "smc-hub2", "smc-hub1"]}
    result = footprint(service, subject)
    assert (result["units"], result["subject"]["projects"]) == (7, 2)
    assert result["subject"]["hierarchyType"] == "LOGISTICS"


@pytest.mark.parametrize(
    "subject,status,text",
    [
        ({"kind": "project", "projectId": "nope"}, 404, "1 of 1 projects were not found"),
        ({"kind": "campaign", "projectIds": ["bn-birch", "nope"]}, 404, "1 of 2"),
        ({"kind": "campaign", "rootProjectId": "nope"}, 404, "not found"),
        ({"kind": "project", "projectId": "bn-birch", "hierarchyType": "SCHOOLS"}, 404, "SCHOOLS"),
    ],
)
def test_subjects_that_cannot_be_resolved_say_why(subject, status, text):
    service, _ = make()
    with pytest.raises(CrosswalkError) as error:
        footprint(service, subject)
    assert (error.value.status, text in error.value.message) == (status, True)


def test_a_caller_who_cannot_list_hierarchy_types_must_name_one():
    service, _ = make(source_type=CheckedSource)
    with pytest.raises(CrosswalkError, match="name the hierarchy type") as error:
        footprint(service, {"kind": "project", "projectId": "bn-birch"}, token="distributor")
    assert error.value.status == 401
    named = {"kind": "project", "projectId": "bn-birch", "hierarchyType": "HEALTH"}
    assert footprint(service, named, token="distributor")["units"] == 3


def test_a_campaign_is_restated_in_another_trees_units():
    service, _ = make()
    request = TranslateRequest(
        tenantId=TENANT,
        subject=MALARIA,
        target={"hierarchyType": "HEALTH", "boundaryType": "DISTRICT"},
    )
    result = service.translate(request)
    assert {u["code"]: u["sharedUnits"] for u in result["units"]} == {"D_EAST": 5, "D_WEST": 2}
    assert result["subject"]["activeFrom"] == "2026-03-20"


def test_a_campaign_needs_exactly_one_of_root_or_ids():
    for subject in ({"kind": "campaign"}, {**BEDNETS, "projectIds": ["bn-birch"]}):
        with pytest.raises(ValueError, match="either rootProjectId or projectIds"):
            FootprintRequest(tenantId=TENANT, subject=subject)


def test_a_campaign_cannot_list_more_project_ids_than_the_setting_allows():
    service, source = make({"MAX_CAMPAIGN_PROJECT_IDS": "2"}, source_type=CheckedSource)
    source.projects = None  # any project search would fail the test: the check comes first
    subject = {"kind": "campaign", "projectIds": ["a", "b", "c"], "hierarchyType": "HEALTH"}
    with pytest.raises(CrosswalkError, match="at most 2 project ids") as error:
        footprint(service, subject)
    assert error.value.status == 422
    for bad in ("", "x" * 129):
        with pytest.raises(ValueError):
            FootprintRequest(tenantId=TENANT, subject={"kind": "campaign", "projectIds": [bad]})


def test_a_root_with_more_projects_than_the_setting_allows_is_refused():
    service, _ = make({"MAX_CAMPAIGN_PROJECTS": "5"})
    with pytest.raises(CrosswalkError, match="has 6 projects and at most 5") as error:
        footprint(service, BEDNETS)
    assert error.value.status == 422
    smaller = {"kind": "campaign", "rootProjectId": "bn-east", "hierarchyType": "HEALTH"}
    assert footprint(service, smaller)["units"] == 6
