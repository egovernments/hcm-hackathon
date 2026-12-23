"""team_names is the name of one worker, as plain text: for filters in Superset and in the app. Made-up data."""
import copy
import json

import psycopg
from conftest import DAY, RULES, data, worker
from test_action_list import AFTER, BEFORE
from test_flow import app, go  # noqa: F401
from test_rules import evening

from engine import facts, run, store

NAMES = {f"{c * 8}-1": f"team_0{i}" for i, c in enumerate("abc", 1)}
TEAMS = [{"worker": w, "login": name} for w, name in NAMES.items()]


def busy(*workers):
    """These workers made many records in few minutes, all in the same community."""
    return data(given=390, teams=TEAMS, worker_day=[worker(worker=w, burst_minutes=6, burst_records=30) for w in workers])


def names(pg, day=DAY):
    return pg.execute('SELECT "Team", status FROM nba.action_list WHERE day = %s AND rule_id = \'MANY_ENTRIES_PER_MINUTE\' ORDER BY 1', (day,)).fetchall()


def test_three_workers_with_one_problem_are_three_rows(go, app, pg):  # noqa: F811
    go(busy(*NAMES))
    assert [r["Team"] for r in names(pg)] == ["team_01", "team_02", "team_03"] == sorted(c["team"] for c in app.cards())
    assert {type(r["team_names"]) for r in pg.execute("SELECT team_names FROM nba.recommendation").fetchall()} == {str}


def test_the_problem_of_one_worker_is_solved_also_when_a_neighbour_still_has_it(go, pg):  # noqa: F811
    go(busy(*NAMES), BEFORE)
    go(busy("aaaaaaaa-1"))
    assert [tuple(r.values()) for r in names(pg)] == [("team_01", "repeated"), ("team_02", "solved"), ("team_03", "solved")]
    go(busy(), AFTER)
    solved = pg.execute("SELECT team_names, solved_next_day FROM nba.penalty_input WHERE day = %s ORDER BY 1", (BEFORE,)).fetchall()
    assert [(r["team_names"], r["solved_next_day"]) for r in solved] == [(["team_01"], False), (["team_02"], True), (["team_03"], True)]


def test_a_row_about_several_teams_has_no_name_but_the_ai_still_never_reads_one(results, monkeypatch):
    late = {**evening(synced=1, waiting=0), "teams": TEAMS}
    late["team_sync"] += [{"worker": w, "project_id": "p", "last_sync": BEFORE} for w in list(NAMES)[:2]]
    monkeypatch.setattr(facts, "load", lambda *a: copy.deepcopy(late))
    run.run_day(None, results, RULES, "file", DAY, f"{DAY} 18:00:00")
    r = results.pg.execute("SELECT r.team_names, r.action, p.team_names AS hidden, f.sheet FROM nba.recommendation r JOIN nba.penalty_input p USING (recommendation_id) JOIN nba.facility_day f ON f.facility = r.facility WHERE r.rule_id = 'TEAMS_NOT_SYNCED'").fetchone()
    assert r["team_names"] == "" and "team_01" in r["action"] and r["hidden"] == ["team_01", "team_02"] and "team_0" not in json.dumps(r["sheet"])


def test_a_table_with_the_old_list_is_changed_once_and_keeps_its_names(go, pg):  # noqa: F811
    go(busy("aaaaaaaa-1"))
    pg.execute("DROP VIEW nba.penalty_input, nba.action_list")
    pg.execute("ALTER TABLE nba.recommendation ALTER team_names DROP DEFAULT, ALTER team_names TYPE text[] USING ARRAY[team_names, 'team_09'], ALTER team_names SET DEFAULT '{}'")
    store.setup(pg); store.setup(pg)
    assert [r["Team"] for r in names(pg)] == ["team_01, team_09"]
    go(busy("aaaaaaaa-1"))
    assert [r["Team"] for r in names(pg)] == ["team_01"]
    with psycopg.connect(pg.info.dsn) as c:
        assert c.execute("SELECT column_default FROM information_schema.columns WHERE table_schema = 'nba' AND column_name = 'team_names' AND table_name = 'recommendation'").fetchone()[0] == "''::text"
