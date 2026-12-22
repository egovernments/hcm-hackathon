"""Saving a delivery to HCM, against a stand-in for HCM. Nothing here touches the real one."""
import json
from dataclasses import replace

import httpx
import pytest
from fastapi.testclient import TestClient

from app import main
from app.hcm import HcmClient


class StandIn:
    """Answers like HCM: sign-in, create calls, and searches that find what was created."""

    def __init__(self, store_tasks=True, fail=None):
        self.calls, self.created, self.store_tasks, self.fail = [], set(), store_tasks, fail

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/user/oauth/token":
            return httpx.Response(200, json={"access_token": "tok-123", "UserRequest": {"id": 1, "uuid": "u", "userName": "x",
                                                                                 "type": "EMPLOYEE", "tenantId": "kb", "roles": []}})
        body = json.loads(request.content)
        self.calls.append((path, body))
        if self.fail and path == self.fail:
            return httpx.Response(400, json={"Errors": [{"code": "BAD", "message": "errorCode=NOPE, authToken=tok-123"}]})
        kind = next(k for k in body if k != "RequestInfo")
        if path.endswith("_create"):
            if not (kind == "Task" and not self.store_tasks):
                self.created.add(body[kind]["clientReferenceId"])
            return httpx.Response(202, json={kind: {"id": "HCM-" + kind}})
        out = {"Individual": "Individual", "ProjectBeneficiary": "ProjectBeneficiaries", "Task": "Tasks"}[kind]
        if "clientReferenceId" in body[kind]:                  # like HCM, this lookup also finds records never stored
            return httpx.Response(200, json={out: [{"id": "x"}]})
        assert body[kind]["projectId"] and "lastChangedSince" in str(request.url)
        return httpx.Response(200, json={out: [{"clientReferenceId": r} for r in self.created]})


@pytest.fixture
def live(monkeypatch):
    """The API with saving switched on, polio linked to a project, and HCM replaced by the stand-in."""
    main.reset_state()
    hcm = StandIn()
    settings = replace(main.settings, hcm_write=True, hcm_url="http://hcm.invalid", hcm_tenant="kb")
    monkeypatch.setattr(main, "settings", settings)
    monkeypatch.setattr(main, "HcmClient", lambda s: HcmClient(s, transport=httpx.MockTransport(hcm)))
    monkeypatch.setattr("app.hcm.time.sleep", lambda _: None)
    polio = main.state.programmes["PRG-POLIO"]
    polio.hcm_project_id, polio.hcm_boundary_code, polio.hcm_variants = "PROJ-POLIO", "KB_CODE_1", {"bOPV": "PVAR-KB-BOPV"}
    api = TestClient(main.app)
    api.post("/requests", json={"programme_id": "PRG-POLIO", "start_date": "2026-12-23", "days": 3}, headers={"X-Programme-Id": "PRG-POLIO"})
    return api, hcm


def first_task(api):
    return next(t for t in api.get("/tasks").json() if t["state"] == "ASSIGNED")


def test_a_delivery_is_saved_against_the_programmes_project_with_the_live_codes(live):
    api, hcm = live
    task = first_task(api)
    done = api.post(f"/tasks/{task['id']}/outcome", json={"status": "ADMINISTRATION_SUCCESS", "date": "2026-12-23"}).json()
    assert done["hcm_stored"] is True and done["hcm_task_id"] == "HCM-Task"
    creates = {path: body for path, body in hcm.calls if path.endswith("_create")}
    assert list(creates) == ["/individual/v1/_create", "/project/beneficiary/v1/_create", "/project/task/v1/_create"]
    person, registration, saved = creates["/individual/v1/_create"]["Individual"], creates["/project/beneficiary/v1/_create"]["ProjectBeneficiary"], creates["/project/task/v1/_create"]["Task"]
    assert registration["projectId"] == saved["projectId"] == "PROJ-POLIO"
    assert registration["beneficiaryClientReferenceId"] == person["clientReferenceId"]
    assert saved["projectBeneficiaryClientReferenceId"] == registration["clientReferenceId"]
    assert saved["status"] == "ADMINISTRATION_SUCCESS" and saved["address"]["locality"]["code"] == "KB_CODE_1"
    assert saved["address"]["clientReferenceId"] != person["address"][0]["clientReferenceId"]     # each record has its own address
    assert saved["resources"][0]["productVariantId"] == "PVAR-KB-BOPV" and saved["resources"][0]["isDelivered"] is True
    assert person["name"]["givenName"] == "Beneficiary" and "mobileNumber" not in person          # nothing personal is sent
    assert all(b["RequestInfo"]["authToken"] == "tok-123" for _, b in hcm.calls)
    assert len([1 for path, _ in hcm.calls if path == "/project/task/v1/_create"]) == 1


def test_a_second_result_does_not_write_to_hcm_again(live):
    api, hcm = live
    task = first_task(api)
    api.post(f"/tasks/{task['id']}/outcome", json={"status": "ADMINISTRATION_SUCCESS"})
    sent = len(hcm.calls)
    assert api.post(f"/tasks/{task['id']}/outcome", json={"status": "ADMINISTRATION_SUCCESS"}).status_code == 409
    assert len(hcm.calls) == sent


def test_a_task_hcm_accepted_but_never_stored_is_reported_as_not_saved(live):
    api, hcm = live
    hcm.store_tasks = False
    done = api.post(f"/tasks/{first_task(api)['id']}/outcome", json={"status": "ADMINISTRATION_SUCCESS"}).json()
    assert done["state"] == "DONE" and done["hcm_stored"] is False


def test_an_hcm_failure_keeps_the_result_here_and_never_leaks_the_token(live):
    api, hcm = live
    hcm.fail = "/project/beneficiary/v1/_create"
    done = api.post(f"/tasks/{first_task(api)['id']}/outcome", json={"status": "ADMINISTRATION_SUCCESS"}).json()
    assert done["state"] == "DONE" and done["hcm_stored"] is False and done["hcm_task_id"] is None
    failures = [e for e in main.state.events if e["kind"] == "hcm_write_failed"]
    assert len(failures) == 1 and "NOPE" in failures[0]["error"] and "tok-123" not in failures[0]["error"]
    assert api.get("/coverage").json()["combined"]["needs_met"]["delivered"] == 1


def test_a_programme_without_a_project_and_a_household_delivery_are_not_sent(live):
    api, hcm = live
    main.state.programmes["PRG-POLIO"].hcm_project_id = None
    sent = len(hcm.calls)
    done = api.post(f"/tasks/{first_task(api)['id']}/outcome", json={"status": "ADMINISTRATION_SUCCESS"}).json()
    assert done["hcm_stored"] is None and len(hcm.calls) == sent
    nets = main.state.programmes["PRG-ITN"]
    nets.hcm_project_id, nets.hcm_variants = "PROJ-ITN", {"ITN": "PVAR-KB-ITN"}
    api.post("/requests", json={"programme_id": "PRG-ITN", "start_date": "2026-12-23", "days": 3}, headers={"X-Programme-Id": "PRG-ITN"})
    net = next(t for t in api.get("/tasks").json() if t["programme_id"] == "PRG-ITN" and t["state"] == "ASSIGNED")
    done = api.post(f"/tasks/{net['id']}/outcome", json={"status": "DELIVERED"}).json()
    assert done["state"] == "DONE" and done["hcm_stored"] is False and len(hcm.calls) == sent     # per-household saving is not built
