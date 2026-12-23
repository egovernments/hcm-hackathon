"""What the daily run reads back: only its own runs count (our run log), and each carré keeps its own count of
days in a row. Postgres is a stand-in that records the query and returns set rows."""
import datetime as dt
from types import SimpleNamespace as NS

import pytest
from supervisor_next_best_action import nba_reads


class Db:
    def __init__(self, rows):
        self.rows, self.calls = rows, []

    def execute(self, sql, params):
        self.calls.append((" ".join(sql.split()), params))
        return self

    def fetchone(self):
        return self.rows[0] if self.rows else None

    def fetchall(self):
        return self.rows


def reads(rows):
    r = nba_reads.NbaReads.__new__(nba_reads.NbaReads)     # no connection: the stand-in takes its place
    r.db = Db(rows)
    return r


C = NS(tenant="t", number="CMP", day=dt.date(2026, 12, 22))


@pytest.mark.parametrize("rows, expected", [([{"?column?": 1}], True), ([], False)])
def test_a_day_is_saved_when_a_run_of_ours_finished_without_failing(rows, expected):
    r = reads(rows)
    assert r.saved("t", "CMP", 3) is expected
    sql, params = r.db.calls[0]
    assert "insights_run_finish" in sql and "<> 'FAILED'" in sql and params == ("t", "CMP", 3)


def test_yesterday_gives_each_carre_and_team_its_own_count():
    r = reads([{"evidence": {"checks": [{"area": "C1", "subject": "", "days": 2}, {"area": "C2", "days": "1"}]}},
               {"evidence": {"checks": [{"area": "C3", "subject": "team_9", "days": 4}]}},
               {"evidence": {}}])
    assert r.yesterday(C, "R03") == {("C1", ""): 2, ("C2", ""): 1, ("C3", "team_9"): 4}
    sql, params = r.db.calls[0]
    assert "insights_run_finish" in sql and "NOT r.cleared" in sql and params == ("t", "CMP", "2026-12-22", "R03")


@pytest.mark.parametrize("saved, expected", [
    (None, False),                                                              # never saved
    ({"rule": {"ruleId": "R03", "version": 1, "severity": "HIGH"}}, False),     # same content
    ({"rule": {"ruleId": "R03", "version": 1, "severity": "LOW"}}, True),       # edited, version not raised
])
def test_a_rule_edited_without_a_new_version_is_noticed(saved, expected):
    r = reads([saved] if saved else [])
    assert r.changed_without_new_version(C, {"ruleId": "R03", "version": 1, "severity": "HIGH"}) is expected
    sql, params = r.db.calls[0]
    assert "insights_run_rule" in sql and params == ("t", "CMP", "R03", 1)
