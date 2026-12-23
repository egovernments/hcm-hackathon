"""The daily Airflow job writes the insights engine's results into our tables. Here its rows go into a real Postgres and come
out through the app's list and the Superset view. Made-up data only."""
import copy
import importlib.util
import json
import sys
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import psycopg
import pytest

from engine import app_api, feedback

SERVICES = Path(__file__).parents[2] / "health-campaign-services"
sys.path.insert(0, str(SERVICES / "utilities/airflow-dags/dags"))
db_store = pytest.importorskip("supervisor_next_best_action.db_store", reason="only in the full repository")
nba_reads = pytest.importorskip("supervisor_next_best_action.nba_reads")
spec = importlib.util.spec_from_file_location("insights_evaluate", SERVICES / "insights-engine/engine/evaluate.py")      # by path: both engines are named `engine`
evaluate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(evaluate)

RULES = {r["ruleId"]: r for r in json.loads((SERVICES / "insights-engine/mdms/default-ruleset.json").read_text())["rules"]}
CS, START = "IN_X_1_1_1", date(2026, 12, 20)
PLACES = {"A": ("Lake", CS, "CS One"), "B": ("Hill", CS, "CS One"), "Z": ("Town", "IN_X_1_1_2", "CS Two")}


def campaign(day):
    return SimpleNamespace(
        tenant="t", number="CMP-1", day=START + timedelta(days=day - 1), campaign_day=day, zone=UTC, data={"startDate": str(START)},
        meeting_at=datetime(2026, 12, 19 + day, 18, tzinfo=UTC), assignments={"team_1": "A", "team_2": "B"}, team_names={"team_1": "Team 1", "team_2": "Team 2"},
        boundaries={k: {"code": k, "name": n, "facilityCode": f, "facilityName": fn} for k, (n, f, fn) in PLACES.items()}, teams_of=lambda b: "Team")


@pytest.fixture
def job(pg):
    """job(day, {rule: {carré: value}}): one run of the daily job. A value may be (value, triggered) for a rule whose precondition is not met."""
    db = {"conninfo": psycopg.conninfo.make_conninfo(**pg.info.get_parameters())}
    reads = nba_reads.NbaReads(db)

    def go(day, found, rules=RULES, failed=()):
        c, store = campaign(day), db_store.DbStore(str(app_api.uuid4()), reads, "AZT", db)
        store.start(c)
        refused = []
        for rule_id, values in found.items():
            rule = rules[rule_id]
            if store.changed_without_new_version(c, rule):
                refused.append(rule_id)
                store.save_rule(None, c, rule, "FAILED", "changed without a new version")
                continue
            rows = []
            for area, value in values.items():
                value, met = value if isinstance(value, tuple) else (value, True)
                over = value >= rule["condition"]["threshold"]
                rows.append({"boundary_code": area, "value": value, "valueToDate": value, "over_threshold": over, "triggered": over and met})
            store.save_rule(None, c, rule, "OK", None, evaluate.insights(rule, rows, c, store.yesterday(c, rule_id))[0])
        for rule_id in failed:
            store.save_rule(None, c, rules[rule_id], "FAILED", "timeout")
        store.finish(None, "FAILED" if not store.found else "PARTIAL" if failed or refused else "SUCCESS", None, "placed by GPS: 9")
        return {**store.save(), "refused": refused}
    yield go
    reads.close()


def shown(pg, day, facility=CS):
    rows = pg.execute("SELECT * FROM nba.action_list WHERE day = %s AND facility = %s ORDER BY severity_rank, rank", (campaign(day).day, facility)).fetchall()
    return {(r["rule_id"], r["Locality"]): r["status"] for r in rows}


@pytest.fixture
def cards(pg, monkeypatch):
    monkeypatch.setenv("HCM_TENANT_ID", "t")
    monkeypatch.setenv("NBA_LOCAL", "1")
    monkeypatch.delenv("HCM_BASE_URL", raising=False)
    return lambda place=CS: app_api.search(app_api.Search(campaignNumber="CMP-1", boundaryCode=place), "supervisor-1")


def test_the_app_shows_the_list_of_the_job(job, cards):
    job(1, {"R03": {"A": 12, "B": 3, "Z": 0}, "R04": {"A": 20, "B": 3}, "R08": {"B": 40}})
    got = cards()
    assert got["campaignDay"] == 1 and [[r["ruleId"] for r in c["rules"]] for c in got["insights"]] == [["R03", "R04"], ["R08"]]      # one group, one place: one card
    first = got["insights"][0]
    assert (first["locality"], first["team"], first["severity"], first["daysFlagged"]) == ("Lake", "team_1", "HIGH", 1)
    assert first["evidence"] == "Lake: 12 refusals today, 12 since day 1 (limit: 10)"
    assert cards("IN_X_1_1_2")["insights"] == []                # a facility without problems has an empty list, not an error


def test_new_repeated_and_solved_in_superset(job, pg):
    job(1, {"R03": {"A": 12, "B": 11}, "R08": {"A": 40}})
    job(2, {"R03": {"A": 15, "B": 2}, "R08": {"A": 5}})
    assert shown(pg, 1) == {("R03", "Lake, Hill"): "new", ("R08", "Lake"): "new"}
    assert shown(pg, 2) == {("R03", "Lake"): "repeated", ("R08", "Lake"): "solved"}
    r = pg.execute("SELECT * FROM nba.action_list WHERE day = '2026-12-21' AND rule_id = 'R03'").fetchone()
    assert r["Team"] == "team_1" and r["also_flagged_yesterday"] and r["days_in_a_row"] == 2 and r["Limit"] == "10" and r["Detail"].endswith("Solved since yesterday: Hill")


@pytest.mark.parametrize("second", [
    {"R08": {"A": (35, False)}},      # still over the limit, only the precondition is not met
    {"R08": {"B": 0}},                # no data for this carré today
])
def test_a_problem_that_is_only_not_known_is_not_called_solved(job, pg, second):
    job(1, {"R08": {"A": 40}})
    job(2, second)
    assert shown(pg, 2) == {}
    job(3, second)                    # the view looks two days back
    assert shown(pg, 3) == {}


def test_a_changed_threshold_does_not_solve_a_problem(job, pg):
    job(1, {"R03": {"A": 12}})
    rules = copy.deepcopy(RULES)
    rules["R03"]["condition"]["threshold"] = 20
    assert job(2, {"R03": {"A": 12}, "R08": {"A": 0}}, rules)["refused"] == ["R03"]
    assert job(3, {"R03": {"A": 12}, "R08": {"A": 0}}, rules)["refused"] == ["R03"]      # still refused the next day
    rules["R03"]["version"] = 2
    assert job(4, {"R03": {"A": 12}}, rules)["refused"] == []
    job(5, {"R03": {"A": 25}}, rules)
    assert [shown(pg, d) for d in (2, 3, 4, 5)] == [{}, {}, {}, {("R03", "Lake"): "new"}]


def test_a_changed_threshold_the_next_day_is_not_a_solved_problem(job, pg):
    job(1, {"R03": {"A": 12}})
    rules = copy.deepcopy(RULES)
    rules["R03"].update(version=2, condition={**rules["R03"]["condition"], "threshold": 20})
    job(2, {"R03": {"A": 12}}, rules)
    assert shown(pg, 2) == {}


def test_a_failed_run_can_be_tried_again_and_a_saved_day_is_kept(job, pg):
    reads = nba_reads.NbaReads({"conninfo": psycopg.conninfo.make_conninfo(**pg.info.get_parameters())})
    job(1, {}, failed=["R03"])
    assert not reads.saved("CMP-1", str(START))
    job(1, {"R03": {"A": 12}}, failed=["R08"])
    assert reads.saved("CMP-1", str(START))
    with pytest.raises(psycopg.errors.UniqueViolation):
        job(1, {"R03": {"A": 50}})
    reads.close()
    runs = pg.execute("SELECT status, error, meeting_at, finished_at >= started_at AS ordered, rules ->> 'placement' AS placed FROM nba.run ORDER BY started_at").fetchall()
    assert [(r["status"], r["error"]) for r in runs] == [("failed", "R03: timeout"), ("partial", "R08: timeout")]      # the refused save left nothing
    assert all(r["ordered"] and r["meeting_at"] == campaign(1).meeting_at and r["placed"] == "placed by GPS: 9" for r in runs)
    assert pg.execute("SELECT detail FROM nba.recommendation").fetchone()["detail"].startswith("Lake: 12 refusals")


def test_an_answer_in_the_app_reaches_the_penalty(job, cards, pg):
    job(1, {"R08": {"A": 40}})
    insight = cards()["insights"][0]["id"]
    app_api.decide(app_api.Decision(insightId=insight, decision="REJECTED", reasonCode="UNSUITABLE_ACTION"), "supervisor-1")
    assert cards()["insights"][0]["rules"][0]["decision"] == "REJECTED"
    settings = {"startGood": 1, "startBad": 0}
    past = feedback.load(pg, "AZT", "2026-12-21", {**json.loads((Path(__file__).parent / "data/rules-for-tests.json").read_text())["penalty"], **settings})
    assert past.suitability("R08", CS, "R08") == 0.5
