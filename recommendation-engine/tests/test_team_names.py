"""The supervisor reads a team's login name, and the AI never does. Made-up data only."""
import json

from conftest import DAY, RULES, data, worker
from test_flow import app, decision, go, send  # noqa: F401

from engine import feedback, learn

BURST = {"given": 200, "worker_day": [worker(burst_minutes=6, burst_records=30)]}
NAMED = data(**BURST, teams=[{"worker": "aaaaaaaa-1", "login": "team_07"}])


def card(app):  # noqa: F811
    return next(c for c in app.cards() if c["ruleId"] == "MANY_ENTRIES_PER_MINUTE")


def sheets(pg):
    return json.dumps([r["sheet"] for r in pg.execute("SELECT sheet FROM nba.facility_day").fetchall()])


def test_app_and_superset_show_the_login_name(go, app, pg):  # noqa: F811
    go(NAMED)
    got = card(app)
    assert got["team"] == "team_07" and "team_07" in got["issue"] + got["evidence"] + got["action"] and "aaaaaaaa" not in json.dumps(app.cards())
    assert pg.execute("SELECT \"Team\" FROM nba.action_list WHERE rule_id = 'MANY_ENTRIES_PER_MINUTE'").fetchone()["Team"] == "team_07"
    assert "team_07" not in sheets(pg)                       # the facts for the AI


def test_a_login_that_cannot_be_read_becomes_a_short_label(go, app):  # noqa: F811
    go(data(**BURST))
    assert card(app)["team"] == "Team aaaaaaaa"
    assert next(c for c in app.cards() if c["ruleId"] == "COVERAGE_BELOW_PLAN")["team"] == ""      # a problem of a place has no team


def test_a_login_name_in_a_supervisors_words_does_not_reach_the_ai(go, app, pg):  # noqa: F811
    go(NAMED, "2026-02-13")
    assert send(app, decision(card(app)["rules"][0], "REJECTED", reasonCode="OTHER", reason="Team_07 was ill, not team_071")) == ["saved"]
    go(NAMED, DAY)
    assert "a team was ill, not team_071" in sheets(pg) and "eam_07 " not in sheets(pg)


def test_login_names_are_hidden_from_the_learning_step_too():
    rows = [{"rule_id": "LATE_SYNC", "rule_version": rule["version"], "plan_id": "x", "facility": f"F{i}", "decision": "REJECTED", "reason_code": "OTHER", "reason": "Call team_07", "recommended_action": "a",
             "final_action": "Ask team_07 to sync", "solved_next_day": None, "team_names": ["team_07"]} for rule in RULES["rules"] if rule["ruleId"] == "LATE_SYNC" for i in range(20)]
    told = learn.evidence(rows, RULES)["LATE_SYNC"]["examples"][0]
    assert (told["reason"], told["supervisor_suggests"]) == ("Call a team", "Ask a team to sync")


def test_clean_takes_out_only_whole_names():
    assert feedback.clean("a.b(c) and ab", teams={"a.b(c)", "b"}) == "a team and ab"
