"""Who may use the app service. In a shared place only the DIGIT login counts, never what the phone says about itself."""
import uuid
from urllib.error import HTTPError, URLError

import pytest
from fastapi.testclient import TestClient

from engine import app_api, mdms

LIST = {"campaignNumber": "camp-1", "boundaryCode": "F"}


class Hcm:
    """Answers like HCM: only our own login may ask who a phone's login belongs to, and it knows only the phone login 'good'."""
    def __init__(self):
        self.down, self.logins, self.asked = False, 0, []
        self.roles, self.projects = ["HEALTH_FACILITY_SUPERVISOR", "DISTRIBUTOR"], [("camp-1", "F")]      # projects of this supervisor: (campaign, boundary)

    def __call__(self, url, body, headers=None):
        fail = lambda code: HTTPError(url, code, "", None, None)
        if self.down:
            raise URLError("no network")
        if url.endswith("/user/oauth/token"):
            self.logins += 1
            return {"access_token": f"service-{self.logins}"}
        if body["RequestInfo"]["authToken"] != f"service-{self.logins}":
            raise fail(401)
        if "/project/staff/" in url:
            return {"ProjectStaff": [{"projectId": str(i)} for i, _ in enumerate(self.projects) if body["ProjectStaff"]["staffId"] == ["u-1"]]}
        if "/project/v1/" in url:
            return {"Project": [{"referenceID": self.projects[int(p["id"])][0], "address": {"boundary": self.projects[int(p["id"])][1]}} for p in body["Projects"]]}
        self.asked.append(url)
        if "access_token=good&" not in url:
            raise fail(400)
        return {"uuid": "u-1", "tenantId": "kb", "roles": [{"code": r} for r in self.roles]}


@pytest.fixture
def hcm(monkeypatch):
    h = Hcm()
    for k, v in {"HCM_BASE_URL": "http://hcm/console/", "HCM_USERNAME": "engine", "HCM_PASSWORD": "p", "HCM_TENANT_ID": "kb"}.items():
        monkeypatch.setenv(k, v)
    monkeypatch.delenv("NBA_LOCAL", raising=False)
    monkeypatch.setattr(app_api, "OWN", {}); monkeypatch.setattr(app_api, "post", h); monkeypatch.setattr(mdms, "post", h)
    return h


@pytest.fixture
def app(pg, hcm):
    with TestClient(app_api.app) as c:
        yield c


def ask(app, phone="good", path="_search", headers=None, **k):
    r = app.post(f"/insights/v1/{path}", json={"RequestInfo": {"authToken": phone, "userInfo": {"uuid": "somebody else"}}, **(k or LIST)}, headers=headers or {})
    return r.status_code, (r.json().get("Errors") or [{"code": "ok"}])[0]["code"]


@pytest.fixture
def card(pg):
    rid = str(uuid.uuid4())
    pg.execute("INSERT INTO nba.recommendation (recommendation_id, tenant_id, campaign_number, campaign_type, day, campaign_day, facility, rule_id, rule_version, severity, rank, areas, area_names, workers, children, issue, detail, evidence, "
               "action, standard_action, score_parts, action_by, source, plan_id, penalty, days_in_a_row, run_id) VALUES (%s, 'kb', 'camp-1', 'AZT', '2026-02-14', 3, 'F', 'R', 1, 'high', 1, '{F_1}', '{}', '{}', 0, 'i', 'd', '{}', 'a', 'a', '{}', 'rule', 'rule', 'p', 0, 1, %s)", (rid, rid))
    return rid


@pytest.mark.parametrize("token", [None, "", "wrong", "x&access_token=good&"])
def test_without_a_valid_login_nothing_is_read_or_saved(app, card, token):
    calls = [("_search", LIST), ("decision/_create", {"insightId": card, "decision": "ACCEPTED"}), ("suggestion/_create", {"id": card, "insightId": card, "suggestion": "x"})]
    assert [ask(app, token, path, {"X-User-Id": "supervisor-1"}, **body) for path, body in calls] == [(401, "UNAUTHORIZED")] * 3


def test_the_name_on_a_decision_comes_from_the_login(app, pg, card):
    assert ask(app, path="decision/_create", headers={"X-User-Id": "somebody else"}, insightId=card, decision="ACCEPTED", decidedBy="somebody else") == (200, "ok")
    assert tuple(pg.execute("SELECT decided_by, decided_by_role FROM nba.decision").fetchone().values()) == ("u-1", "DISTRIBUTOR,HEALTH_FACILITY_SUPERVISOR")


@pytest.mark.parametrize("change", [{"roles": ["DISTRIBUTOR"]}, {"projects": []}, {"projects": [("other campaign", "F")]}, {"projects": [("camp-1", "G")]}])
def test_wrong_role_campaign_or_facility(app, hcm, pg, card, change):
    vars(hcm).update(change)
    calls = [("_search", LIST), ("decision/_create", {"insightId": card, "decision": "ACCEPTED"}), ("suggestion/_create", {"id": card, "insightId": card, "suggestion": "x"})]
    assert [ask(app, path=path, **body) for path, body in calls] == [(403, "FORBIDDEN")] * 3 and pg.execute("SELECT * FROM nba.decision").fetchall() == []


def test_a_project_of_one_community_opens_only_its_cards(app, hcm, card):
    hcm.projects = [("camp-1", "F_1")]
    assert ask(app, path="decision/_create", insightId=card, decision="ACCEPTED") == (200, "ok") and ask(app) == (403, "FORBIDDEN") and ask(app, campaignNumber="camp-1", boundaryCode="F_1") == (200, "ok")


def test_the_service_renews_its_own_login_and_says_when_hcm_is_down(app, hcm):
    assert [ask(app), ask(app)] == [(200, "ok")] * 2 and hcm.logins == 1
    hcm.logins = 5                                                          # HCM no longer takes our old login
    assert ask(app) == (200, "ok") and hcm.logins == 6
    assert all(u.startswith("http://hcm/user/_details?") and u.endswith("&tenantId=kb") for u in hcm.asked)
    hcm.down = True
    assert ask(app) == (503, "SERVICE_UNAVAILABLE")                         # not 401: the app must not log the user out


def test_the_service_does_not_start_without_a_login_check(pg, monkeypatch):
    monkeypatch.delenv("HCM_BASE_URL", raising=False); monkeypatch.delenv("NBA_LOCAL", raising=False)
    with pytest.raises(RuntimeError, match="HCM_BASE_URL"), TestClient(app_api.app):
        pass
