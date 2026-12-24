import json

import httpx
import pytest
from fastapi.testclient import TestClient

import app.main as main
from app.hcm import HcmSource
from app.settings import load_settings

# One seed folder here: the second, on by default, has its own tests.
ONE_FOLDER = {"SEED_DIR_EXTRA": ""}
COPIES = {
    **ONE_FOLDER,
    "HCM_URL": "https://<hcm-host>",
    "DATABASE_URL": "postgresql://<database-host>/records",
    "DATABASE_TENANTS": '{"copy-one": "schema_one", "copy-two": "schema_two"}',
    "ACCESS_HOME_TENANT": "home",
    "RECORDS_ENABLED": "true",
    "SEED_WITH_HCM": "true",
    "SIGNIN_ENABLED": "true",
}


@pytest.fixture
def hcm(monkeypatch):
    """HCM as a stand-in: the household search is allowed for the token "allowed" only."""
    asked = []

    def handler(request):
        token = json.loads(request.content)["RequestInfo"].get("authToken")
        asked.append((request.url.path, request.url.params.get("tenantId")))
        return httpx.Response(200 if token == "allowed" else 401, json={"Households": []})

    real = HcmSource.__init__

    def with_stand_in(self, settings, client=None):
        transport = httpx.MockTransport(handler)
        real(self, settings, httpx.Client(base_url=settings.hcm_url, transport=transport))

    monkeypatch.setattr(main.HcmSource, "__init__", with_stand_in)
    return asked


def tenants(client, token=None):
    body = {"RequestInfo": {"authToken": token}} if token else {}
    answer = client.post("/tenants", json=body)
    assert answer.status_code == 200
    return answer.json()


def kinds(answer):
    return {tenant["id"]: tenant["kind"] for tenant in answer["tenants"]}


def test_on_seed_data_alone_the_seed_tenant_is_listed_and_no_sign_in_is_offered():
    answer = tenants(TestClient(main.create_app(load_settings(ONE_FOLDER))))
    assert answer["tenants"] == [
        {
            "id": "demo",
            "kind": "seed",
            "signIn": "not needed",
            "answeredFrom": "made-up seed data",
            "modes": ["shared codes", "geometry", "records"],
        }
    ]
    assert answer["signInAvailable"] is False and answer["maxSubjects"] == 12
    assert "signInAccepted" not in answer


def test_without_a_sign_in_only_the_seed_tenant_is_named(hcm):
    answer = tenants(TestClient(main.create_app(load_settings(COPIES))))
    assert kinds(answer) == {"demo": "seed"} and answer["signInAvailable"] is True
    assert hcm == []  # nobody was asked anything
    assert "home" not in json.dumps(answer) and "copy-one" not in json.dumps(answer)


def test_a_sign_in_hcm_accepts_names_the_home_tenant_and_the_copies(hcm):
    answer = tenants(TestClient(main.create_app(load_settings(COPIES))), "allowed")
    assert kinds(answer) == {
        "demo": "seed",
        "home": "home",
        "copy-one": "copied",
        "copy-two": "copied",
    }
    assert answer["signInAccepted"] is True
    by_id = {tenant["id"]: tenant for tenant in answer["tenants"]}
    assert by_id["copy-one"]["modes"] == ["records"] and by_id["home"]["answeredFrom"] == "HCM"
    assert hcm == [(load_settings(COPIES).household_search_path, "home")]


def test_a_sign_in_hcm_refuses_is_shown_nothing_more_than_an_anonymous_caller(hcm):
    answer = tenants(TestClient(main.create_app(load_settings(COPIES))), "made-up")
    assert kinds(answer) == {"demo": "seed"} and answer["signInAccepted"] is False


def test_the_answer_holds_no_schema_name_address_or_other_secret(hcm):
    answer = json.dumps(tenants(TestClient(main.create_app(load_settings(COPIES))), "allowed"))
    for hidden in (
        "schema_one",
        "schema_two",
        "database-host",
        "hcm-host",
        "postgresql",
        "allowed",
    ):
        assert hidden not in answer


def test_sign_in_is_offered_only_where_the_setting_turns_it_on(hcm):
    off = {key: value for key, value in COPIES.items() if key != "SIGNIN_ENABLED"}
    assert tenants(TestClient(main.create_app(load_settings(off))))["signInAvailable"] is False
    assert tenants(TestClient(main.create_app(load_settings(COPIES))))["signInAvailable"] is True
