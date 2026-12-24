"""Who may use the app service. In a shared place only the DIGIT login counts, never what the phone says about itself."""
import uuid
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient

from engine import access, app_api, mdms

LIST = {"campaignNumber": "camp-1", "boundaryCode": "F"}


class Hcm:
    """Answers like HCM: only our own login may ask who a phone's login belongs to, and it knows only the phone login 'good'."""
    def __init__(self):
        self.down, self.logins, self.asked = False, 0, []
        self.roles, self.projects = ["HEALTH_FACILITY_SUPERVISOR", "DISTRIBUTOR"], [("camp-1", "F")]      # projects of this supervisor: (campaign, boundary)
        self.home, self.apis, self.may = "kb", {}, []                       # tenant of the roles; the gateway's list: number -> API, and (number, role)
        self.campaigns, self.kind = {"camp-1"}, "AZT"                       # campaign numbers that HCM knows, and the type of the projects

    def __call__(self, url, body, headers=None):
        fail = lambda code: HTTPError(url, code, "", None, None)
        if self.down:
            raise URLError("no network")
        if url.endswith("/user/oauth/token"):
            self.logins += 1
            return {"access_token": f"service-{self.logins}"}
        if body["RequestInfo"]["authToken"] != f"service-{self.logins}":
            raise fail(401)
        if "/mdms-v2/" in url:
            asked = body["MdmsCriteria"]["moduleDetails"][0]
            lists = {"actions-test": [{"id": i, "url": a} for i, a in self.apis.items()], "roleactions": [{"actionid": str(i), "rolecode": r} for i, r in self.may]}
            return {"MdmsRes": {asked["moduleName"]: {k: v for k, v in lists.items() if k == asked["masterDetails"][0]["name"]}}}
        if "/project/" in url:                                              # one page, as HCM does
            asked = {k: int(v[0]) for k, v in parse_qs(urlsplit(url).query).items() if k in ("limit", "offset")}
            page = lambda rows: rows[asked["offset"]:asked["offset"] + asked["limit"]]
        if "/project/staff/" in url:
            return {"ProjectStaff": page([{"projectId": str(i)} for i, _ in enumerate(self.projects) if body["ProjectStaff"]["staffId"] == ["u-1"]])}
        if "/project/v1/" in url and "referenceID" in body["Projects"][0]:
            return {"Project": page([{"referenceID": p["referenceID"]} for p in body["Projects"] if p["referenceID"] in self.campaigns])}
        if "/project/v1/" in url:
            return {"Project": page([{"referenceID": self.projects[int(p["id"])][0], "projectType": self.kind, "address": {"boundary": self.projects[int(p["id"])][1]}} for p in body["Projects"]])}
        self.asked.append(url)
        if "access_token=good&" not in url:
            raise fail(400)
        return {"uuid": "u-1", "tenantId": "kb", "roles": [{"code": r, "tenantId": self.home} for r in self.roles]}


@pytest.fixture
def hcm(monkeypatch):
    h = Hcm()
    for k, v in {"HCM_BASE_URL": "http://hcm/console/", "HCM_USERNAME": "engine", "HCM_PASSWORD": "p", "HCM_TENANT_ID": "kb"}.items():
        monkeypatch.setenv(k, v)
    monkeypatch.delenv("NBA_LOCAL", raising=False)
    monkeypatch.setattr(app_api, "OWN", {}); monkeypatch.setattr(access, "SEEN", {}); monkeypatch.setattr(app_api, "post", h); monkeypatch.setattr(mdms, "post", h)
    return h


@pytest.fixture
def app(pg, hcm):
    with TestClient(app_api.app) as c:
        yield c


def ask(app, phone="good", path="_search", headers=None, **k):
    r = app.post(f"/insights/v1/{path}", json={"RequestInfo": {"authToken": phone, "userInfo": {"uuid": "somebody else"}}, **(k or LIST)}, headers=headers or {})
    return r.status_code, (r.json().get("Errors") or [{"code": "ok"}])[0]["code"]


def add_card(pg, facility):
    rid = str(uuid.uuid4())
    pg.execute("INSERT INTO nba.recommendation (recommendation_id, tenant_id, campaign_number, campaign_type, day, campaign_day, facility, rule_id, rule_version, severity, rank, areas, area_names, workers, children, issue, detail, evidence, "
               "action, standard_action, score_parts, action_by, source, plan_id, penalty, days_in_a_row, run_id) VALUES (%s, 'kb', 'camp-1', 'AZT', '2026-02-14', 3, %s, 'R', 1, 'high', 1, %s, '{}', '{}', 0, 'i', 'd', '{}', 'a', 'a', '{}', 'rule', 'rule', 'p', 0, 1, %s)", (rid, facility, [facility + "_1"], rid))
    return rid


@pytest.fixture
def card(pg):
    return add_card(pg, "F")


@pytest.mark.parametrize("token", [None, "", "wrong", "x&access_token=good&"])
def test_without_a_valid_login_nothing_is_read_or_saved(app, card, token):
    calls = [("_search", LIST), ("decision/_create", {"insightId": card, "decision": "ACCEPTED"}), ("suggestion/_create", {"id": card, "insightId": card, "suggestion": "x"})]
    assert [ask(app, token, path, {"X-User-Id": "supervisor-1"}, **body) for path, body in calls] == [(401, "UNAUTHORIZED")] * 3


def test_the_name_on_a_decision_comes_from_the_login(app, pg, card):
    assert ask(app, path="decision/_create", headers={"X-User-Id": "somebody else"}, insightId=card, decision="ACCEPTED", decidedBy="somebody else") == (200, "ok")
    assert tuple(pg.execute("SELECT decided_by, decided_by_role FROM nba.decision").fetchone().values()) == ("u-1", "DISTRIBUTOR,HEALTH_FACILITY_SUPERVISOR")


@pytest.mark.parametrize("change", [{"roles": ["DISTRIBUTOR"]}, {"roles": ["DISTRICT_SUPERVISOR"]}, {"home": "another tenant"}, {"projects": []}, {"projects": [("other campaign", "F")]}, {"projects": [("camp-1", "G")]}])
def test_wrong_role_campaign_or_facility(app, hcm, pg, card, change):
    vars(hcm).update(change)
    calls = [("_search", LIST), ("decision/_create", {"insightId": card, "decision": "ACCEPTED"}), ("suggestion/_create", {"id": card, "insightId": card, "suggestion": "x"})]
    assert [ask(app, path=path, **body) for path, body in calls] == [(403, "FORBIDDEN")] * 3 and pg.execute("SELECT * FROM nba.decision").fetchall() == []


@pytest.mark.parametrize("others", [99, 100, 250])
def test_a_supervisor_with_many_projects_keeps_every_facility(app, hcm, card, others):
    hcm.projects = [("other campaign", f"G{i}") for i in range(others)] + [("camp-1", "F")]
    assert ask(app) == (200, "ok") and ask(app, campaignNumber="camp-1", boundaryCode="G1") == (403, "FORBIDDEN")


def test_a_project_of_one_community_opens_only_its_cards(app, hcm, card):
    hcm.projects = [("camp-1", "F_1")]
    assert ask(app, path="decision/_create", insightId=card, decision="ACCEPTED") == (200, "ok") and ask(app) == (403, "FORBIDDEN") and ask(app, campaignNumber="camp-1", boundaryCode="F_1") == (200, "ok")


@pytest.mark.parametrize("change, status", [({}, 200), ({"campaigns": {"camp-1"}}, 403), ({"kind": "POLIO"}, 403), ({"kind": None}, 403), ({"projects": [("own number", "G")]}, 403)])
def test_an_older_project_has_a_number_of_its_own(app, hcm, card, change, status):
    vars(hcm).update({"projects": [("own number", "F")], "campaigns": set(), **change})
    assert ask(app, path="decision/_create", insightId=card, decision="ACCEPTED")[0] == status


def test_the_search_gives_a_supervisor_only_the_own_facility(app, hcm, pg, monkeypatch):
    run, cards = str(uuid.uuid4()), {f: add_card(pg, f) for f in ("F", "G")}
    pg.execute("INSERT INTO nba.run (run_id, campaign_number, campaign_type, day, as_of, rules_hash, rule_version, rules_source, rules, status, facilities, actions, ai_actions, feedback_rows, error, started_at) "
               "VALUES (%s, 'camp-1', 'AZT', '2026-02-14', '18:00', 'h', 1, 'mdms', '{\"startDate\": \"2026-02-12\"}', 'done', 2, 2, 0, 0, '', now())", (run,))
    for f in cards:
        pg.execute("INSERT INTO nba.facility_day (tenant_id, campaign_number, day, facility, facility_name, summary, summary_by, facts, sheet, sheet_hash, run_id) VALUES ('kb', 'camp-1', '2026-02-14', %s, %s, 's', 'rule', '{}', '{}', 'h', %s)", (f, f, run))
    monkeypatch.setenv("NBA_SKIP_BOUNDARY_CHECK", "1")                      # a setting that was removed: no effect
    seen = lambda code: app.post("/insights/v1/_search", json={"RequestInfo": {"authToken": "good"}, "campaignNumber": "camp-1", "boundaryCode": code})
    for own, other in (("F", "G"), ("G", "F")):
        hcm.projects, hcm.campaigns = [("camp-1", own)], {"camp-1"}
        assert [[c["id"] for c in seen(code).json()["insights"]] for code in (own, own + "_1")] == [[cards[own]]] * 2
        hcm.projects, hcm.campaigns = [("own number", own)], set()          # an older campaign
        assert [c["id"] for c in seen(own).json()["insights"]] == [cards[own]]
        assert [seen(code).status_code for code in (other, other + "_1")] == [403, 403] and cards[other] not in seen(other).text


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


def test_the_list_of_the_gateway_decides_who_may_call(app, hcm, card):
    hcm.apis, hcm.may = {9001: access.SEARCH, 9002: access.DECIDE}, [(9001, "HEALTH_FACILITY_SUPERVISOR"), (9002, "DISTRICT_SUPERVISOR")]
    assert ask(app) == (200, "ok") and ask(app, path="decision/_create", insightId=card, decision="ACCEPTED") == (403, "FORBIDDEN")
