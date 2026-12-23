import copy
import json
from pathlib import Path

import pytest

from engine import autofill, ruleset
from engine.mdms import Mdms

BASE = json.loads(Path("mdms/rules/azt-default.json").read_text())
MS = lambda day: int(__import__("datetime").datetime.fromisoformat(day + "T00:00:00+05:30").timestamp() * 1000)


class Fake:                 # same calls as engine.mdms.Mdms
    def __init__(self, *data):
        self.data = list(data)

    def records(self, **f):
        return [{"data": copy.deepcopy(d)} for d in self.data if all(d.get(k) == v for k, v in f.items())]

    def may_write(self):
        pass

    def save(self, d):
        self.data = [x for x in self.data if x["campaignNumber"] != d["campaignNumber"]] + [d]
        return "saved"


def camp(i="c1", start="2026-03-02", end="2026-03-05", kind="AZT", **more):
    return {"id": f"id-{i}", "campaignNumber": i, "projectType": kind, "startDate": MS(start), "endDate": MS(end), "status": "created", "isActive": True, **more}


def test_new_campaign_gets_a_copy_with_its_own_dates():
    m = Fake(BASE)
    assert autofill.fill(m, camp()).startswith("copied")
    own = m.records(campaignNumber="c1")[0]["data"]
    assert (own["startDate"], own["plannedDays"], own["version"], own["copiedFromVersion"], own["previousRounds"]) == ("2026-03-02", 4, 1, BASE["version"], [])
    assert own["rules"] == BASE["rules"] and m.records(campaignNumber="DEFAULT")[0]["data"] == BASE
    autofill.fill(m, camp("c2", "2026-09-01", "2026-09-04"))
    assert m.records(campaignNumber="c2")[0]["data"]["previousRounds"] == [["2026-03-02", "2026-03-12"]]


def test_managers_edits_stay_when_dates_change():
    m = Fake(BASE)
    autofill.fill(m, camp())
    own = m.data[-1]
    own["rules"][0]["severity"], own["rules"][0]["planOfAction"] = "high", "Manager's plan"
    assert autofill.fill(m, camp()) == "own rules are there already"
    autofill.fill(m, camp(end="2026-03-07"))
    now = m.records(campaignNumber="c1")[0]["data"]
    assert (now["plannedDays"], now["version"], now["rules"][0]["planOfAction"]) == (6, 2, "Manager's plan")
    assert BASE["rules"][0]["planOfAction"] != "Manager's plan"


def test_copy_made_by_the_console_gets_dates_and_earlier_rounds():
    m = Fake(BASE)
    autofill.fill(m, camp("old", "2026-01-01", "2026-01-04"))
    mine = {**copy.deepcopy(BASE), "code": "AZT.c1", "campaignNumber": "c1", "startDate": "2026-03-02", "plannedDays": 4, "previousRounds": [], "campaignDates": {}, "version": 1}
    mine["rules"][0]["severity"] = "low"
    m.save(ruleset.check(mine)); autofill.fill(m, camp())
    now = m.records(campaignNumber="c1")[0]["data"]
    assert now["previousRounds"] == [["2026-01-01", "2026-01-11"]] and now["rules"] == mine["rules"] and now["version"] == 2


def test_spare_team_only_where_it_is_known():
    d = copy.deepcopy(BASE)
    next(r for r in d["rules"] if r["ruleId"] == "COVERAGE_BELOW_PLAN")["planOfAction"] = "Ask {spare_team} to help."
    with pytest.raises(ruleset.RuleError):
        ruleset.check(d)


def test_code_must_fit_the_campaign():
    with pytest.raises(ruleset.RuleError):
        ruleset.check({**BASE, "code": "AZT.other"})


def test_edit_of_a_live_campaign_keeps_the_managers_rules():
    """HCM gives an edit a new id and the same number, and sends the old version once more after the edit is live."""
    m = Fake(BASE)
    autofill.fill(m, camp())
    m.data[-1]["rules"][0]["planOfAction"] = "Manager's plan"
    edit = camp(end="2026-03-07", id="id-edit", parentId="id-c1")
    for status in ("drafted", "creating", "failed"):
        assert autofill.fill(m, {**edit, "status": status}).startswith("waiting")
    assert m.data[-1]["plannedDays"] == 4
    autofill.fill(m, edit)
    assert autofill.fill(m, camp(isActive=False)).startswith("skipped")
    now = m.records(campaignNumber="c1")
    assert len(m.data) == 2 and (now[0]["data"]["plannedDays"], now[0]["data"]["previousRounds"], now[0]["data"]["rules"][0]["planOfAction"]) == (6, [], "Manager's plan")


def test_only_finished_live_campaigns_are_earlier_rounds():
    m = Fake(BASE)
    autofill.fill(m, camp("done", "2026-03-02", "2026-03-05"))
    autofill.fill(m, camp("still-running", "2026-04-01", "2026-12-31"))
    autofill.fill(m, camp("never-live", "2026-05-01", "2026-05-04", status="drafted"))
    autofill.fill(m, camp("new", "2026-06-01", "2026-06-04", status="drafted"))
    rounds = lambda: m.records(campaignNumber="new")[0]["data"]["previousRounds"]
    assert rounds() == [["2026-03-02", "2026-03-12"]]
    autofill.fill(m, camp("never-live", "2026-05-27", "2026-05-30"))                      # goes live after the draft was copied
    autofill.fill(m, camp("new", "2026-06-01", "2026-06-04"))
    assert rounds() == [["2026-05-27", "2026-05-31"], ["2026-03-02", "2026-03-12"]]       # its extra week stops before the new start


def test_drafts_and_unknown_types_are_left_alone():
    m = Fake(BASE)
    assert autofill.fill(m, {**camp(), "startDate": None}).startswith("waiting")
    assert autofill.fill(m, camp(kind="OTHER")).startswith("no default")
    assert len(m.data) == 1


def test_only_a_local_mdms_may_be_written(monkeypatch):
    monkeypatch.setattr("engine.mdms.post", lambda *a, **k: {"access_token": "t"})
    env = {"HCM_BASE_URL": "http://x", "HCM_USERNAME": "u", "HCM_PASSWORD": "p", "HCM_TENANT_ID": "t"}
    with pytest.raises(PermissionError):
        Mdms(env).write("/v2/_create/x")


def test_campaign_without_rules_is_an_error(monkeypatch):
    monkeypatch.setattr("engine.mdms.post", lambda *a, **k: {"mdms": []})
    with pytest.raises(ruleset.RuleError):
        ruleset.from_mdms("c9", {"MDMS_URL": "http://x", "HCM_TENANT_ID": "t"})
