"""The daily start: when it runs, for which campaigns, and that one broken campaign never stops the others."""
import json
from datetime import date, datetime, time
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from conftest import DAY, FAC, data

from engine import daily, facts

ZONE = ZoneInfo("Asia/Kolkata")
AT = [time(17, 30), time(17, 50)]


class Stop(BaseException):
    """Ends the endless loop of the service in a test."""


@pytest.fixture
def service(monkeypatch):
    ran = []

    def main(argv):
        ran.append(argv)
        if argv[1] == "bad":
            raise RuntimeError("no delivery records")
    monkeypatch.setattr(daily.run, "main", main); monkeypatch.setattr(daily, "Mdms", lambda: None); monkeypatch.setenv("NBA_TIMEZONE", "Asia/Kolkata")
    monkeypatch.setattr(daily.campaigns, "running", lambda mdms, day, zone: ["bad", "good"])
    return ran


@pytest.mark.parametrize("now,then", [("2026-12-23 09:00", "2026-12-23 17:30"), ("2026-12-23 17:30", "2026-12-23 17:50"), ("2026-12-31 17:50", "2027-01-01 17:30")])
def test_the_next_start_is_the_first_time_that_is_not_over(now, then):
    assert daily.next_start(datetime.fromisoformat(now).replace(tzinfo=ZONE), AT) == datetime.fromisoformat(then).replace(tzinfo=ZONE)


def test_once_makes_the_list_of_today_for_every_campaign_and_says_when_one_failed(service, capsys):
    with pytest.raises(SystemExit) as end:
        daily.main(["--once", "--ai-model", "claude-opus-5-6", "--ai-top", "10"])
    today = str(datetime.now(ZONE).date())
    assert end.value.code == 1 and [a[1] for a in service] == ["bad", "good"]
    assert service[1] == ["--campaign", "good", "--from", today, "--to", today, "--ai-model", "claude-opus-5-6", "--ai-top", "10"]
    assert "bad: NO list: RuntimeError: no delivery records" in capsys.readouterr().err


def test_the_service_goes_on_when_hcm_does_not_answer(service, monkeypatch, capsys):
    waits = []

    def sleep(seconds):
        waits.append(seconds)
        if len(waits) == 3:
            raise Stop
        monkeypatch.setattr(daily.campaigns, "running", lambda *a: (_ for _ in ()).throw(OSError("HCM is down")) if len(waits) == 1 else ["good"])
    monkeypatch.setattr(daily.time, "sleep", sleep)
    with pytest.raises(Stop):
        daily.main([])
    assert [a[1] for a in service] == ["good"] and all(0 <= w <= 86400 for w in waits)
    assert "NO lists: OSError: HCM is down" in capsys.readouterr().err


@pytest.mark.parametrize("args", [["--ai-modell", "x"], ["--at", "half past five"], ["--rules", "mdms/rules/azt-default.json"]])
def test_a_wrong_argument_stops_the_service_at_the_start(service, args):
    with pytest.raises(SystemExit) as end:
        daily.main(args)
    assert end.value.code and service == []


def test_the_time_zone_must_be_set(service, monkeypatch):
    monkeypatch.delenv("NBA_TIMEZONE")
    with pytest.raises(KeyError, match="NBA_TIMEZONE"):
        daily.main(["--once"])


def test_a_campaign_without_own_rules_gets_a_list_in_postgres(pg, monkeypatch):
    base = json.loads(Path("mdms/rules/azt-default.json").read_text())
    ms = lambda day: int(datetime.fromisoformat(day + "T12:00:00+05:30").timestamp() * 1000)
    camp = {"campaignNumber": "c1", "projectType": "AZT", "startDate": ms("2026-02-12"), "endDate": ms("2026-02-15"), "status": "created"}

    def post(url, body, headers=None):              # HCM: the login, the campaign search, and MDMS with the default rules only
        return {"access_token": "t"} if "oauth" in url else {"CampaignDetails": [camp]} if "project-type" in url else {"mdms": [{"data": base}]}
    monkeypatch.setattr("engine.mdms.post", post)
    for name in ("HCM_BASE_URL", "HCM_USERNAME", "HCM_PASSWORD", "HCM_TENANT_ID"):
        monkeypatch.setenv(name, "x")
    monkeypatch.delenv("MDMS_URL", raising=False)
    monkeypatch.setattr(facts, "ClickHouse", lambda: None); monkeypatch.setattr(facts, "load", lambda *a: data(given=100))
    assert daily.one_round(date.fromisoformat(DAY), ZONE, []) == 0
    assert pg.execute("SELECT campaign_number, status, rules_source FROM nba.run").fetchall() == [{"campaign_number": "c1", "status": "success", "rules_source": "mdms default"}]
    assert "COVERAGE_BELOW_PLAN" in {r["rule_id"] for r in pg.execute("SELECT rule_id FROM nba.action_list WHERE facility = %s", (FAC,)).fetchall()}
