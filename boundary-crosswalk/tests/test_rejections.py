import json

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.settings import load_settings
from tests.conftest import TENANT

TOKEN = "tok-9f3c-SECRET-do-not-echo"
LATITUDE, LONGITUDE = 12.3456789, 98.7654321
SIGNED = {"tenantId": TENANT, "RequestInfo": {"authToken": TOKEN, "userInfo": {"uuid": "u-77"}}}
BOUNDARY = {"hierarchyType": "HEALTH", "code": "HF_ALDER"}


@pytest.fixture
def client():
    return TestClient(create_app(load_settings({})))


def rejected(client, path, body):
    response = client.post(path, json={**SIGNED, **body})
    assert response.status_code == 422
    text = response.text
    for secret in (TOKEN, "SECRET", "u-77", str(LATITUDE), str(LONGITUDE), "12.34", "98.76"):
        assert secret not in text
    error = response.json()["error"]
    assert error["code"] == "INVALID_REQUEST" and error["details"]
    for detail in error["details"]:
        assert set(detail) == {"loc", "message", "type"}  # never "input" or "ctx"
    return error["details"]


def test_locate_with_a_code_and_a_position_together_echoes_neither_token_nor_position(client):
    body = {
        "code": "V01",
        "latitude": LATITUDE,
        "longitude": LONGITUDE,
        "hierarchyTypes": ["HEALTH"],
    }
    (detail,) = rejected(client, "/locate", body)
    assert detail["loc"] == ["body"]
    assert detail["message"] == "give either code, or both latitude and longitude"


def test_locate_with_neither_a_code_nor_a_position_echoes_nothing_either(client):
    rejected(client, "/locate", {"hierarchyTypes": ["HEALTH"]})
    half = rejected(client, "/locate", {"latitude": LATITUDE, "hierarchyTypes": ["HEALTH"]})
    assert half[0]["type"] == "value_error"
    far = {"latitude": 912.3456789, "longitude": LONGITUDE, "hierarchyTypes": ["HEALTH"]}
    (detail,) = rejected(client, "/locate", far)
    assert detail["loc"] == ["body", "latitude"] and "912" not in json.dumps(detail)


@pytest.mark.parametrize(
    "path,body",
    [
        ("/footprint", {"subject": {"kind": "campaign", "label": "SECRET-label"}}),
        ("/footprint", {"subject": {"kind": "SECRET-kind", "code": "x"}}),
        ("/footprint", {"subject": BOUNDARY, "pointRadiusMetres": -12.3456789}),
        ("/compare", {"subjects": [BOUNDARY], "mode": "SECRET-mode"}),
        ("/compare", {"subjects": "SECRET-not-a-list"}),
        ("/translate", {"subject": BOUNDARY, "target": {"hierarchyType": "SECRET" * 40}}),
        ("/translate", {"subject": BOUNDARY}),
        ("/locate", {"code": "V01", "hierarchyTypes": "SECRET-types"}),
        ("/locate", {"code": "V01", "hierarchyTypes": ["HEALTH"], "within": {"SECRET-key": 5}}),
    ],
)
def test_a_rejected_request_on_any_call_says_where_and_why_and_repeats_nothing(client, path, body):
    details = rejected(client, path, body)
    assert all(isinstance(detail["message"], str) and detail["message"] for detail in details)


def test_a_key_the_caller_made_up_is_not_repeated_in_the_place_of_the_error(client):
    body = {"code": "V01", "hierarchyTypes": ["HEALTH"], "within": {"SECRET-key": 5}}
    (detail,) = rejected(client, "/locate", body)
    assert detail["loc"] == ["body", "within", "<key>"]


def test_a_body_that_is_not_json_is_rejected_without_being_repeated(client):
    raw = '{"tenantId": "demo", "RequestInfo": {"authToken": "' + TOKEN + '"}, "code": '
    response = client.post("/locate", content=raw, headers={"content-type": "application/json"})
    assert response.status_code == 422 and TOKEN not in response.text
    assert response.json()["error"]["code"] == "INVALID_REQUEST"


def test_an_accepted_request_is_unchanged(client):
    response = client.post("/locate", json={**SIGNED, "code": "V01", "hierarchyTypes": ["HEALTH"]})
    assert response.status_code == 200 and response.json()["trees"][0]["found"] is True
