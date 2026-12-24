import httpx
import pytest
from fastapi.testclient import TestClient

import app.main as main
from app.hcm import HcmSource
from app.settings import load_settings
from tests.conftest import TENANT

# One seed folder here: the second, on by default, has its own tests.
LIVE = {"HCM_URL": "https://<hcm-host>", "RECORDS_ENABLED": "true", "SEED_DIR_EXTRA": ""}
PAIR = [
    {"hierarchyType": "HEALTH", "code": "HF_BIRCH", "label": "facility"},
    {"hierarchyType": "LOGISTICS", "code": "HUB_1", "label": "hub"},
]


@pytest.fixture
def hcm_calls(monkeypatch):
    """HCM as a stand-in that refuses everyone, recording which tenants it was asked about."""
    asked = []

    def handler(request):
        asked.append(request.url.params.get("tenantId") or "body")
        return httpx.Response(401, json={})

    real = HcmSource.__init__

    def with_stand_in(self, settings, client=None):
        transport = httpx.MockTransport(handler)
        real(self, settings, httpx.Client(base_url=settings.hcm_url, transport=transport))

    monkeypatch.setattr(main.HcmSource, "__init__", with_stand_in)
    return asked


def client(**env):
    return TestClient(main.create_app(load_settings({**LIVE, **env})))


def test_the_seed_tenant_is_out_of_reach_with_hcm_unless_the_setting_is_on(hcm_calls):
    off = client()
    assert off.get("/health").json()["seedTenants"] == []
    refused = off.post("/compare", json={"tenantId": TENANT, "subjects": PAIR})
    assert refused.status_code == 401 and refused.json()["error"]["code"] == "NOT_SIGNED_IN"


def test_with_the_setting_on_the_seed_tenant_is_answered_from_the_seed_files_with_no_sign_in(
    hcm_calls,
):
    on = client(SEED_WITH_HCM="true")
    answer = on.post("/compare", json={"tenantId": TENANT, "subjects": PAIR})
    assert answer.status_code == 200 and answer.json()["matrix"][0]["sharedUnits"] == 1
    by_records = on.post("/compare", json={"tenantId": TENANT, "subjects": PAIR, "mode": "records"})
    assert by_records.status_code == 200 and by_records.json()["source"] == "records"
    assert hcm_calls == []  # HCM was never asked about the seed tenant
    health = on.get("/health").json()
    assert health["seedTenants"] == ["demo"] and health["dataFrom"] == "hcm and seed"


def test_a_real_tenant_without_a_sign_in_is_still_refused_when_the_setting_is_on(hcm_calls):
    on = client(SEED_WITH_HCM="true")
    for sign_in in ({}, {"RequestInfo": {}}, {"RequestInfo": {"authToken": ""}}):
        refused = on.post("/compare", json={"tenantId": "real", "subjects": PAIR, **sign_in})
        assert refused.status_code == 401
        assert refused.json()["error"]["code"] == "NOT_SIGNED_IN"
    assert hcm_calls == []  # refused before HCM was asked
    with_token = {"RequestInfo": {"authToken": "made-up"}}
    refused = on.post("/compare", json={"tenantId": "real", "subjects": PAIR, **with_token})
    assert refused.status_code == 401 and refused.json()["error"]["code"] == "NOT_AUTHORISED"
    assert hcm_calls == ["real"]  # a token goes to HCM, which decides


def test_every_other_tenant_behaves_the_same_with_the_setting_on_or_off(hcm_calls):
    bodies = [
        ("/footprint", {"tenantId": "real", "subject": PAIR[0], "RequestInfo": {"authToken": "t"}}),
        ("/locate", {"tenantId": "real", "code": "V01", "hierarchyTypes": ["HEALTH"]}),
    ]
    for path, body in bodies:
        answers = [client(SEED_WITH_HCM=flag).post(path, json=body) for flag in ("false", "true")]
        assert answers[0].status_code == answers[1].status_code
        assert answers[0].json() == answers[1].json()


def test_a_copied_tenant_keeps_its_own_route_and_its_check(hcm_calls):
    copy = {
        "DATABASE_URL": "postgresql://<database-host>/records",
        "DATABASE_TENANTS": '{"copied": "schema_one"}',
        "ACCESS_HOME_TENANT": "home",
    }
    on = client(SEED_WITH_HCM="true", **copy)
    assert on.get("/health").json()["dataFrom"] == "hcm and database and seed"
    body = {"tenantId": "copied", "subject": PAIR[0], "RequestInfo": {"authToken": "made-up"}}
    refused = on.post("/footprint", json=body)
    assert refused.status_code == 403 and hcm_calls == ["home"]


MARK = "made up: seed data for demonstration, no real place, project, person or count"


def test_every_answer_about_a_seed_tenant_says_the_data_is_made_up(hcm_calls):
    on = client(SEED_WITH_HCM="true")
    target = {"hierarchyType": "LOGISTICS", "boundaryType": "DISTRIBUTION_HUB"}
    requests = [
        ("/footprint", {"subject": PAIR[0]}),
        ("/footprint", {"subject": PAIR[0], "mode": "geometry"}),
        ("/footprint", {"subject": PAIR[0], "mode": "records"}),
        ("/compare", {"subjects": PAIR}),
        ("/locate", {"code": "V05", "hierarchyTypes": ["HEALTH"]}),
        ("/locate", {"latitude": 1.991, "longitude": 1.994, "hierarchyTypes": ["HEALTH"]}),
        ("/translate", {"subject": PAIR[0], "target": target}),
    ]
    for path, body in requests:
        answer = on.post(path, json={"tenantId": TENANT, **body})
        assert answer.status_code == 200, path
        assert next(iter(answer.json().items())) == ("dataIs", MARK)  # the first thing said


def test_the_marker_is_there_without_hcm_too_and_never_on_another_tenant(hcm_calls):
    seed_only = TestClient(main.create_app(load_settings({})))
    answer = seed_only.post("/compare", json={"tenantId": TENANT, "subjects": PAIR})
    assert answer.json()["dataIs"] == MARK
    on = client(SEED_WITH_HCM="true")
    refused = on.post("/compare", json={"tenantId": "real", "subjects": PAIR})
    assert "dataIs" not in refused.text
    off = client()
    assert "dataIs" not in off.post("/compare", json={"tenantId": TENANT, "subjects": PAIR}).text
