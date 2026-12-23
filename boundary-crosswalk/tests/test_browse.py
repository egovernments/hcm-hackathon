import pytest
from fastapi.testclient import TestClient

from app.errors import CrosswalkError
from app.main import create_app
from app.schemas import BrowseRequest
from app.settings import load_settings
from tests.conftest import TENANT
from tests.test_service import CheckedSource, make


def browse(service, token="administrator", **body):
    request = BrowseRequest(tenantId=TENANT, RequestInfo={"authToken": token}, **body)
    return service.browse(request)


def codes(answer):
    return [child["code"] for child in answer["children"]]


def test_without_a_hierarchy_type_the_tenants_types_are_listed():
    service, _ = make()
    assert browse(service)["hierarchyTypes"] == ["HEALTH", "LOGISTICS", "SCHOOLS", "WATER"]


def test_the_top_of_a_tree_then_one_level_at_a_time():
    service, _ = make()
    top = browse(service, hierarchyType="HEALTH")
    assert top["parent"] is None and top["levels"][0] == "COUNTRY"
    assert top["children"] == [
        {"code": "NOR", "boundaryType": "COUNTRY", "hasChildren": True, "leafUnits": 12}
    ]
    districts = browse(service, hierarchyType="HEALTH", parent="NOR")
    assert codes(districts) == ["D_EAST", "D_WEST"] and districts["total"] == 2
    villages = browse(service, hierarchyType="HEALTH", parent="HF_BIRCH")
    assert codes(villages) == ["V04", "V05", "V06"]
    assert all(
        not child["hasChildren"] and child["leafUnits"] == 1 for child in villages["children"]
    )
    assert [node["code"] for node in villages["parent"]["path"]] == ["NOR", "D_EAST", "HF_BIRCH"]
    assert browse(service, hierarchyType="HEALTH", parent="V04")["children"] == []


def test_children_come_a_page_at_a_time_and_never_more_than_the_setting():
    service, _ = make({"BROWSE_PAGE_MAX": "2"})
    first = browse(service, hierarchyType="LOGISTICS", parent="HUB_3", limit=500)
    assert (codes(first), first["limit"], first["total"], first["more"]) == (
        ["V06", "V09"],
        2,
        5,
        True,
    )
    second = browse(service, hierarchyType="LOGISTICS", parent="HUB_3", offset=2)
    last = browse(service, hierarchyType="LOGISTICS", parent="HUB_3", offset=4)
    assert codes(second) == ["V10", "V11"] and (codes(last), last["more"]) == (["V12"], False)
    assert browse(service, hierarchyType="LOGISTICS", parent="HUB_3", offset=9)["children"] == []


def test_a_search_within_a_node_is_by_the_start_of_the_code_whatever_the_case():
    service, _ = make()
    found = browse(service, hierarchyType="LOGISTICS", parent="HUB_3", prefix="v1")
    assert (codes(found), found["total"]) == (["V10", "V11", "V12"], 3)
    assert browse(service, hierarchyType="HEALTH", parent="D_EAST", prefix="hf_b")["total"] == 1
    assert browse(service, hierarchyType="HEALTH", parent="D_EAST", prefix="zz")["children"] == []


def test_browsing_passes_the_same_gate_as_every_other_call():
    service, source = make(source_type=CheckedSource)
    browse(service, hierarchyType="HEALTH", parent="NOR")  # an administrator fills the cache
    for token in ("supervisor", "made-up", ""):
        with pytest.raises(CrosswalkError) as error:
            browse(service, token=token, hierarchyType="HEALTH", parent="NOR")
        assert error.value.status == 401
        with pytest.raises(CrosswalkError):
            browse(service, token=token)
    assert source.tree_calls == 1
    # a distributor may read a tree but not list the types: the page must ask for one by name
    assert codes(browse(service, token="distributor", hierarchyType="HEALTH", parent="NOR"))
    with pytest.raises(CrosswalkError, match="name the hierarchy type"):
        browse(service, token="distributor")


def test_what_cannot_be_browsed_says_why():
    service, _ = make()
    for body, status in (
        ({"hierarchyType": "ROADS"}, 404),
        ({"hierarchyType": "HEALTH", "parent": "HUB_1"}, 404),
    ):
        with pytest.raises(CrosswalkError) as error:
            browse(service, **body)
        assert error.value.status == status
    for bad in ({"limit": 0}, {"offset": -1}, {"prefix": ""}):
        with pytest.raises(ValueError):
            BrowseRequest(tenantId=TENANT, **bad)


def test_browse_over_http_is_marked_as_made_up_on_the_seed_tenant():
    client = TestClient(create_app(load_settings({})))
    body = {"tenantId": TENANT, "hierarchyType": "WATER", "parent": "WNOR"}
    answer = client.post("/browse", json=body).json()
    assert answer["dataIs"].startswith("made up") and len(answer["children"]) == 2
