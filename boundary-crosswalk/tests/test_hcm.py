import json
import logging

import httpx
import pytest

from app.errors import CrosswalkError
from app.hcm import HcmSource
from app.settings import load_settings

SIGN_IN = {"authToken": "made-up-token", "userInfo": {"uuid": "u-1"}}


def source(handler):
    settings = load_settings({"HCM_URL": "https://<hcm-host>"})
    client = httpx.Client(base_url=settings.hcm_url, transport=httpx.MockTransport(handler))
    return HcmSource(settings, client), settings


def test_definitions_search_forwards_the_callers_sign_in():
    seen = {}

    def handler(request):
        seen["path"] = request.url.path
        seen["body"] = json.loads(request.content)
        return httpx.Response(200, json={"BoundaryHierarchy": [{"hierarchyType": "T"}]})

    hcm, settings = source(handler)
    assert hcm.hierarchy_definitions("demo", SIGN_IN) == [{"hierarchyType": "T"}]
    assert seen["path"] == settings.definitions_path
    assert seen["body"]["RequestInfo"] == SIGN_IN
    assert seen["body"]["BoundaryTypeHierarchySearchCriteria"]["tenantId"] == "demo"


def test_relationships_search_asks_for_the_whole_tree_in_one_call():
    seen = {}

    def handler(request):
        seen.update(dict(request.url.params))
        node = {"code": "R", "boundaryType": "TOP", "children": []}
        return httpx.Response(200, json={"TenantBoundary": [{"boundary": [node]}]})

    hcm, _ = source(handler)
    assert hcm.relationships("demo", "T", SIGN_IN)[0]["code"] == "R"
    assert seen == {"tenantId": "demo", "hierarchyType": "T", "includeChildren": "true"}


def test_an_empty_tree_is_not_found():
    hcm, _ = source(lambda request: httpx.Response(200, json={"TenantBoundary": []}))
    with pytest.raises(CrosswalkError) as error:
        hcm.relationships("demo", "T", SIGN_IN)
    assert error.value.status == 404


def test_no_call_is_made_without_a_token():
    def handler(request):
        raise AssertionError("HCM must not be called")

    hcm, _ = source(handler)
    with pytest.raises(CrosswalkError) as error:
        hcm.hierarchy_definitions("demo", {})
    assert error.value.status == 401


@pytest.mark.parametrize("status,expected", [(401, 401), (403, 403), (400, 502), (500, 502)])
def test_hcm_errors_are_passed_on_without_their_body(status, expected, caplog):
    secret = "body-that-must-not-leak"
    hcm, _ = source(lambda request: httpx.Response(status, text=secret))
    with caplog.at_level(logging.DEBUG), pytest.raises(CrosswalkError) as error:
        hcm.hierarchy_definitions("demo", SIGN_IN)
    assert error.value.status == expected
    assert secret not in error.value.message
    assert secret not in caplog.text
    assert SIGN_IN["authToken"] not in caplog.text


def test_a_connection_failure_does_not_log_the_address(caplog):
    def handler(request):
        raise httpx.ConnectError("cannot connect to https://<hcm-host>")

    hcm, _ = source(handler)
    with caplog.at_level(logging.DEBUG), pytest.raises(CrosswalkError) as error:
        hcm.hierarchy_definitions("demo", SIGN_IN)
    assert error.value.status == 502
    assert "hcm-host" not in caplog.text


def test_access_to_a_tree_is_confirmed_with_a_small_call_that_can_be_refused():
    seen = {}

    def handler(request):
        seen.update(dict(request.url.params))
        roots = [] if seen.get("empty") else [{"code": "R", "boundaryType": "TOP"}]
        body = {"TenantBoundary": [{"boundary": roots}]}
        return httpx.Response(403 if seen.get("refuse") else 200, json=body)

    hcm, _ = source(handler)
    hcm.confirm_access("demo", "T", "TOP", SIGN_IN)
    assert seen == {
        "tenantId": "demo",
        "hierarchyType": "T",
        "includeChildren": "false",
        "boundaryType": "TOP",
    }
    seen["empty"] = True
    with pytest.raises(CrosswalkError, match="no tree") as error:
        hcm.confirm_access("demo", "T", "TOP", SIGN_IN)
    assert error.value.status == 403
    seen["refuse"] = True
    with pytest.raises(CrosswalkError) as error:
        hcm.confirm_access("demo", "T", None, SIGN_IN)
    assert error.value.status == 403


def test_projects_are_searched_by_id_in_batches_with_descendants_on_request():
    calls = []

    def handler(request):
        body = json.loads(request.content)
        calls.append((dict(request.url.params), [p["id"] for p in body["Projects"]]))
        assert body["RequestInfo"] == SIGN_IN
        return httpx.Response(200, json={"Project": [{"id": i} for i in calls[-1][1]]})

    settings = load_settings({"HCM_URL": "https://<hcm-host>", "PROJECT_SEARCH_LIMIT": "2"})
    client = httpx.Client(base_url=settings.hcm_url, transport=httpx.MockTransport(handler))
    hcm = HcmSource(settings, client)
    found = hcm.projects("demo", ["a", "b", "c"], True, SIGN_IN)
    assert [p["id"] for p in found] == ["a", "b", "c"]
    assert [ids for _, ids in calls] == [["a", "b"], ["c"]]
    assert calls[0][0] == {
        "tenantId": "demo",
        "limit": "2",
        "offset": "0",
        "includeDescendants": "true",
    }
    assert hcm.projects("demo", [], False, SIGN_IN) == []
    assert len(calls) == 2


def test_records_access_is_a_household_search_of_one_with_the_callers_sign_in():
    seen = {}

    def handler(request):
        seen["path"], seen["params"] = request.url.path, dict(request.url.params)
        seen["body"] = json.loads(request.content)
        return httpx.Response(seen.get("status", 200), json={"Households": []})

    hcm, settings = source(handler)
    hcm.confirm_records_access("demo", SIGN_IN)  # an empty answer is still a yes
    assert seen["path"] == settings.household_search_path
    assert seen["params"] == {"tenantId": "demo", "limit": "1", "offset": "0"}
    assert seen["body"]["RequestInfo"] == SIGN_IN
    for status, expected in ((401, 403), (403, 403), (500, 502)):
        seen["status"] = status
        with pytest.raises(CrosswalkError) as error:
            hcm.confirm_records_access("demo", SIGN_IN)
        assert error.value.status == expected
    with pytest.raises(CrosswalkError) as error:
        hcm.confirm_records_access("demo", {})
    assert error.value.status == 401


def test_boundary_entities_are_asked_for_by_code_in_batches():
    calls = []

    def handler(request):
        calls.append(dict(request.url.params))
        codes = request.url.params["codes"].split(",")
        return httpx.Response(
            200, json={"Boundary": [{"code": c, "geometry": None} for c in codes]}
        )

    settings = load_settings({"HCM_URL": "https://<hcm-host>", "GEOMETRY_BATCH_CODES": "2"})
    client = httpx.Client(base_url=settings.hcm_url, transport=httpx.MockTransport(handler))
    found = HcmSource(settings, client).boundaries("demo", ["a", "b", "c"], SIGN_IN)
    assert [b["code"] for b in found] == ["a", "b", "c"]
    assert calls == [
        {"tenantId": "demo", "codes": "a,b", "limit": "2", "offset": "0"},
        {"tenantId": "demo", "codes": "c", "limit": "1", "offset": "0"},
    ]


def test_the_http_client_does_not_log_request_lines_with_the_address_or_codes(caplog):
    """httpx logs each request line at INFO: host, path and query. With the service running at
    its default level that put the HCM address, the tenant and boundary codes in the log."""
    from app.main import create_app

    create_app(load_settings({}))  # the app sets what may be logged when it starts

    def handler(request):
        return httpx.Response(200, json={"Boundary": []})

    settings = load_settings({"HCM_URL": "https://<hcm-host>"})
    client = httpx.Client(base_url=settings.hcm_url, transport=httpx.MockTransport(handler))
    with caplog.at_level(logging.INFO):
        HcmSource(settings, client).boundaries("tenant-x", ["CODE_ONE", "CODE_TWO"], SIGN_IN)
        HcmSource(settings, client).confirm_records_access("tenant-x", SIGN_IN)
    for leaked in ("CODE_ONE", "hcm-host", "tenant-x", "HTTP Request", SIGN_IN["authToken"]):
        assert leaked not in caplog.text
    assert logging.getLogger("httpx").getEffectiveLevel() >= logging.WARNING
