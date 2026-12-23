"""The supervisor reads a team's login name, and the AI never does. Made-up data only."""
import json

from conftest import data, worker
from test_flow import app, go  # noqa: F401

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
