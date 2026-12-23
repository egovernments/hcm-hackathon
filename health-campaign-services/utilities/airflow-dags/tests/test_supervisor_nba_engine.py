"""Rules, days and roll-ups of the supervisor_nba engine. Made-up data only; no database, ClickHouse or HCM."""
import datetime as dt
import sys
from types import SimpleNamespace as NS

import pytest
from supervisor_nba import engine

RULE = {"ruleId": "R1", "version": 1, "campaignNumber": "*", "enabled": True, "severity": "HIGH", "level": 5, "metric": "refused_today", "operator": ">=", "threshold": 5,
        "evidenceTemplate": "{refused_today} refusals, limit {threshold}", "action": "Visit them"}
UP = {**RULE, "ruleId": "R2", "level": 3, "metric": "flagged_l5_pct", "threshold": 50, "severity": "CRITICAL", "evidenceTemplate": "{flagged_l5} of {units_l5} facilities"}


def row(code, lga, refused):
    r = {"carre_code": code, "carre_name": code, "target": 100, "visits_today": 50, "kids_today": 40, "kids_to_date": 40, "refused_today": refused, "refused_to_date": refused}
    for k, v in enumerate(("N", "N_S", f"N_S_{lga}", f"N_S_{lga}_W", code), 1):
        r[f"l{k}_code"] = r[f"l{k}_name"] = v
    engine.add_derived(r, 2, 4)
    return r


def test_the_campaigns_own_rule_replaces_the_general_one():
    own = {**RULE, "campaignNumber": "c1", "threshold": 9}
    for records in ([RULE, own], [own, RULE]):
        assert [r["threshold"] for r in engine.choose_rules(records, "c1", "test")] == [9]
        assert [r["threshold"] for r in engine.choose_rules(records, "c2", "test")] == [5]
    with pytest.raises(engine.ConfigError, match="No active rules"):
        engine.choose_rules([own], "c2", "test")


@pytest.mark.parametrize("change", [{"metric": "colour"}, {"operator": "!="}, {"severity": "URGENT"}, {"level": 0}, {"evidenceTemplate": "{village}"}, {"metric": "flagged_l5_pct"}])
def test_a_wrong_rule_is_an_error(change):
    with pytest.raises(engine.ConfigError, match="R1"):
        engine.validate_rule({**RULE, **change})


def test_a_higher_level_counts_what_was_found_below():
    got = engine.evaluate([row("A", "L1", 7), row("B", "L1", 5), row("C", "L2", 4)], [UP, RULE])
    assert [(r["rule_id"], r["boundary_code"], r["evidence"]) for r in got] == [("R1", "A", "7 refusals, limit 5"), ("R1", "B", "5 refusals, limit 5"), ("R2", "N_S_L1", "2 of 2 facilities")]


def test_a_day_outside_every_cycle_is_not_guessed():
    c = {"campaign_number": "c1", "cycle_days_with_mopup": 6, "cycles": {1: "2026-02-27", 2: "2026-03-26"}}
    assert engine.cycle_for_day(c, dt.date(2026, 3, 4)) == (1, 6) and engine.cycle_for_day(c, dt.date(2026, 3, 26)) == (2, 1)
    with pytest.raises(engine.NoCycleError):
        engine.cycle_for_day(c, dt.date(2026, 3, 5))


def test_the_address_of_hcm_comes_only_from_the_settings(monkeypatch):
    asked = []
    answer = NS(status_code=200, raise_for_status=lambda: None, json=lambda: {"mdms": [{"data": RULE}]})
    monkeypatch.setitem(sys.modules, "requests", NS(post=lambda url, **k: asked.append(url) or answer))
    monkeypatch.delenv("HCM_URL", raising=False); monkeypatch.delenv("BOUNDARY_URL", raising=False)
    with pytest.raises(engine.ConfigError, match="HCM_URL is not set"):
        engine.load_rules("c1")
    monkeypatch.setenv("HCM_URL", "http://hcm/")
    assert engine.load_rules("c1") == [RULE] and asked == ["http://hcm/mdms-v2/v2/_search"]
    assert engine.platform_url("BOUNDARY_URL") == "http://hcm"
    monkeypatch.setenv("BOUNDARY_URL", "http://boundary")
    assert engine.platform_url("BOUNDARY_URL") == "http://boundary"
