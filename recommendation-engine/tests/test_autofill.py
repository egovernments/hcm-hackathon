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

    def save(self, d):
        self.data = [x for x in self.data if x["campaignId"] != d["campaignId"]] + [d]
        return "saved"


def camp(i="c1", start="2026-03-02", end="2026-03-05", kind="AZT"):
    return {"id": i, "campaignNumber": "CMP-1", "projectType": kind, "startDate": MS(start), "endDate": MS(end)}


def test_new_campaign_gets_a_copy_with_its_own_dates():
    m = Fake(BASE)
    assert autofill.fill(m, camp()).startswith("copied")
    own = m.records(campaignId="c1")[0]["data"]
    assert (own["startDate"], own["plannedDays"], own["version"], own["copiedFromVersion"], own["previousRounds"]) == ("2026-03-02", 4, 1, BASE["version"], [])
    assert own["rules"] == BASE["rules"] and m.records(campaignId="DEFAULT")[0]["data"] == BASE
    autofill.fill(m, camp("c2", "2026-09-01", "2026-09-04"))
    assert m.records(campaignId="c2")[0]["data"]["previousRounds"] == [["2026-03-02", "2026-03-12"]]


def test_managers_edits_stay_when_dates_change():
    m = Fake(BASE)
    autofill.fill(m, camp())
    own = m.data[-1]
    own["rules"][0]["severity"], own["rules"][0]["planOfAction"] = "high", "Manager's plan"
    assert autofill.fill(m, camp()) == "own rules are there already"
    autofill.fill(m, camp(end="2026-03-07"))
    now = m.records(campaignId="c1")[0]["data"]
    assert (now["plannedDays"], now["version"], now["rules"][0]["planOfAction"]) == (6, 2, "Manager's plan")
    assert BASE["rules"][0]["planOfAction"] != "Manager's plan"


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
