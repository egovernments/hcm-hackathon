"""Which campaigns of HCM run on a day, and whose rules a campaign uses. Made-up campaigns only."""
import copy
import json
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

from engine import campaigns, mdms, ruleset

BASE = json.loads(Path("mdms/rules/azt-default.json").read_text())
ZONE = ZoneInfo("Asia/Kolkata")
SHARED = {"HCM_BASE_URL": "http://hcm/console", "HCM_USERNAME": "u", "HCM_PASSWORD": "p", "HCM_TENANT_ID": "kb"}


def camp(number, start="2026-03-02T00:00", end="2026-03-05T23:59", **more):
    ms = lambda text: int(datetime.fromisoformat(text).replace(tzinfo=ZONE).timestamp() * 1000)
    return {"campaignNumber": number, "projectType": "AZT", "startDate": ms(start), "endDate": ms(end), "status": "created", "isActive": True, **more}


class Hcm:
    """Answers like HCM: the login, the campaign search in pages, and the rules in MDMS."""
    def __init__(self, found, *rules):
        self.found, self.rules, self.asked = found, rules, []

    def __call__(self, url, body, headers=None):
        if url.endswith("/oauth/token"):
            return {"access_token": "t"}
        if "/mdms-v2/v2/_search" in url:
            return {"mdms": [{"data": copy.deepcopy(r)} for r in self.rules]}
        assert url == "http://hcm/project-factory/v1/project-type/search"         # nothing else is called, so nothing is written
        asked = body["CampaignDetails"]; self.asked.append(asked)
        found = [c for c in self.found if asked.get("campaignNumber", c["campaignNumber"]) == c["campaignNumber"]]
        page = asked["pagination"]
        return {"CampaignDetails": found[page["offset"]:page["offset"] + page["limit"]]}


@pytest.fixture
def hcm(monkeypatch):
    def start(found, *rules):
        h = Hcm(found, *rules); monkeypatch.setattr(mdms, "post", h)
        return h, mdms.Mdms(SHARED)
    return start


def test_first_and_last_day_count_and_other_days_do_not(hcm):
    _, m = hcm([camp("c1"), camp("late", "2026-03-05T04:30", "2026-03-09T04:29"), camp("off", isActive=False)])
    got = {d: campaigns.running(m, date(2026, 3, d), ZONE) for d in (1, 2, 5, 9, 10)}
    assert got == {1: [], 2: ["c1"], 5: ["c1", "late"], 9: ["late"], 10: []}


def test_all_pages_are_read_and_a_number_counts_once(hcm, monkeypatch):
    monkeypatch.setattr(mdms, "PAGE", 2)
    h, m = hcm([camp("c1"), camp("c2"), camp("c2"), camp("c3")])
    assert campaigns.running(m, date(2026, 3, 3), ZONE) == ["c1", "c2", "c3"]
    assert [a["pagination"]["offset"] for a in h.asked] == [0, 2, 4] and h.asked[0]["status"] == ["created"] and h.asked[0]["campaignsIncludeDates"]


def test_own_rules_come_first(hcm):
    own = {**BASE, "code": "AZT.c1", "campaignNumber": "c1", "startDate": "2026-03-02", "plannedDays": 4, "previousRounds": [], "version": 9}
    h, m = hcm([camp("c1")], BASE, own)
    assert campaigns.rules("c1", m) == (own, "mdms") and h.asked == []


def test_a_campaign_without_rules_uses_the_default_ones_of_its_type(hcm):
    before = {**BASE, "code": "AZT.old", "campaignNumber": "old", "startDate": "2026-01-05", "plannedDays": 4, "previousRounds": []}
    _, m = hcm([camp("c1"), camp("c10")], BASE, before)
    rules, source = campaigns.rules("c1", m)
    assert source == "mdms default" and rules["rules"] == BASE["rules"]
    assert (rules["code"], rules["startDate"], rules["plannedDays"], rules["previousRounds"]) == ("AZT.c1", "2026-03-02", 4, [["2026-01-05", "2026-01-15"]])


@pytest.mark.parametrize("found,rules,why", [
    ([], [BASE], "HCM has no live campaign"), ([camp("c1", projectType="OTHER")], [BASE], "no default rules for campaign type OTHER"),
    ([camp("c1")], [{**BASE, "campaignNumber": "c1"}] * 2, "2 active rule records")])
def test_no_list_with_unclear_rules(hcm, found, rules, why):
    _, m = hcm(found, *rules)
    with pytest.raises(ruleset.RuleError, match=why):
        campaigns.rules("c1", m)


def test_a_local_mdms_knows_no_campaigns_of_hcm(monkeypatch):
    monkeypatch.setattr(mdms, "post", lambda url, body, headers=None: {"mdms": []})
    with pytest.raises(ruleset.RuleError, match="no live campaign"):
        campaigns.rules("c9", mdms.Mdms({"MDMS_URL": "http://x", "HCM_TENANT_ID": "kb"}))
