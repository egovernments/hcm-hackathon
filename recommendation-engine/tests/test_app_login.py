"""Who may use the app service. In a shared place only the DIGIT login counts, never what the phone says about itself."""
import uuid

import pytest
from fastapi.testclient import TestClient

from engine import app_api

LIST = {"campaignNumber": "camp-1", "day": "2026-02-14", "facility": "F"}


@pytest.fixture
def app(pg, monkeypatch):
    monkeypatch.setenv("USER_URL", "http://user"); monkeypatch.delenv("NBA_LOCAL", raising=False)

    def details(url, body):
        if not url.endswith("access_token=good"):
            raise OSError("401")
        return {"uuid": "u-1", "roles": [{"code": "SUPERVISOR"}, {"code": "DISTRIBUTOR"}]}
    monkeypatch.setattr(app_api, "post", details)
    with TestClient(app_api.app) as c:
        yield c


@pytest.mark.parametrize("headers", [{}, {"X-User-Id": "supervisor-1"}, {"Authorization": "Bearer "}, {"Authorization": "Bearer wrong"}])
def test_without_a_valid_login_nothing_is_read_or_saved(app, headers):
    assert app.get("/nba/v1/recommendations", params=LIST, headers=headers).status_code == 401
    assert app.post("/nba/v1/decisions", json=[], headers=headers).status_code == 401


def test_the_name_on_a_decision_comes_from_the_login(app, pg):
    rid = str(uuid.uuid4())
    pg.execute("INSERT INTO nba.recommendation (recommendation_id, tenant_id, campaign_number, campaign_type, day, campaign_day, facility, rule_id, rule_version, severity, rank, areas, area_names, workers, children, issue, detail, evidence, "
               "action, standard_action, score_parts, action_by, source, plan_id, penalty, days_in_a_row, run_id) VALUES (%s, 'kb', 'camp-1', 'AZT', '2026-02-14', 3, 'F', 'R', 1, 'high', 1, '{}', '{}', '{}', 0, 'i', 'd', '{}', 'a', 'a', '{}', 'rule', 'rule', 'p', 0, 1, %s)", (rid, rid))
    item = {"decisionId": str(uuid.uuid4()), "recommendationId": rid, "decision": "ACCEPTED", "shownAction": "a", "decidedAt": "2026-02-14T18:30:00+05:30", "decidedBy": "somebody else"}
    r = app.post("/nba/v1/decisions", json=[item], headers={"Authorization": "Bearer good", "X-User-Id": "somebody else"})
    assert r.json()[0]["status"] == "saved"
    assert tuple(pg.execute("SELECT decided_by, decided_by_role FROM nba.decision").fetchone().values()) == ("u-1", "DISTRIBUTOR,SUPERVISOR")


def test_the_service_does_not_start_without_a_login_check(pg, monkeypatch):
    monkeypatch.delenv("USER_URL", raising=False); monkeypatch.delenv("NBA_LOCAL", raising=False)
    with pytest.raises(RuntimeError, match="USER_URL"), TestClient(app_api.app):
        pass
