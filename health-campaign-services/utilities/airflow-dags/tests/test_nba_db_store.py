"""The insights engine's results as recommendation-engine cards: one card per facility and rule, ranked, with each
carré's own count kept and fixed ids; our run log in the same transaction. Postgres is a stand-in."""
import datetime as dt
import json
import re
import sys
from pathlib import Path
from types import ModuleType
from types import SimpleNamespace as NS

import pytest

RUN = "11111111-1111-1111-1111-111111111111"


@pytest.fixture
def store(monkeypatch):
    """A DbStore with a stand-in Postgres and stand-in reads; returns (store, campaign, saved transactions, module).
    A transaction, {table: rows}, is added to saved only when its connection block ends without an error."""
    saved = []

    class Db:
        def __enter__(self):
            self.tables = {}
            return self

        def __exit__(self, error, *_):
            if not error and self.tables:
                saved.append(self.tables)

        def cursor(self):
            return Cursor(self)

    class Cursor:
        def __init__(self, db):
            self.db = db

        def __enter__(self):
            return self

        def __exit__(self, *_):
            pass

        def executemany(self, sql, rows):
            assert "ON CONFLICT DO NOTHING" in sql
            self.db.tables[sql.split()[2]] = rows
    psycopg = ModuleType("psycopg")
    psycopg.connect = lambda **_: Db()
    monkeypatch.setitem(sys.modules, "psycopg", psycopg)
    from supervisor_next_best_action import db_store
    reads = NS(yesterday=lambda c, r: {}, changed_without_new_version=lambda c, r: False)
    s = db_store.DbStore(RUN, reads, "AZT", {"host": "stand-in"})
    c = NS(tenant="t", number="CMP", day=dt.date(2026, 12, 22), campaign_day=3,
           meeting_at=dt.datetime(2026, 12, 22, 17, tzinfo=dt.UTC),
           boundaries={"C1": {"code": "C1", "name": "Lake", "facilityCode": "IN_X_1_1", "facilityName": "CS One"},
                       "C2": {"code": "C2", "name": "Hill", "facilityCode": "IN_X_1_1", "facilityName": "CS One"},
                       "C3": {"code": "C3", "name": "Town", "facilityCode": "IN_X_1_2", "facilityName": "CS Two"}},
           assignments={"team_1": "C1", "team_2": "C2", "team_3": "C3"})
    s.start(c)
    return s, c, saved, db_store


def check(area, facility="IN_X_1_1", fired=True, days=1, subject="", cleared=False, value="12"):
    return {"boundary_code": area, "facility_code": facility, "subject_key": subject, "team": "T", "locality": area,
            "triggered": fired, "days_flagged": days if fired else 0, "cleared": cleared, "value": value, "issue": f"refusals in {area}",
            "evidence_summary": "12 refused", "evidence_unit": "children", "evidence_threshold": "from 10",
            "evidence_context": "", "action": "Send a mobiliser"}


def rule(rid, severity="MEDIUM", version=1):
    return {"ruleId": rid, "version": version, "severity": severity}


def save(s, status="SUCCESS"):
    s.finish(RUN, status)
    return s.save()


def cards_of(saved):
    return [{**r, "evidence": json.loads(r["evidence"])} for tables in saved for r in tables.get("insights_recommendation", [])]


def test_fired_checks_of_one_facility_become_one_card(store):
    s, c, saved, _ = store
    s.save_rule(RUN, c, rule("R03"), "OK", found=[check("C1", days=2), check("C2"), check("C3", "IN_X_1_2", fired=False)])
    save(s)
    [card] = cards_of(saved)
    assert card["facility"] == "IN_X_1_1" and card["areas"] == "C1, C2" and card["area_names"] == "Lake, Hill"
    assert card["workers"] == "team_1, team_2"          # boundary rule: the teams of those carrés
    assert card["days_in_a_row"] == 2 and card["severity"] == "medium" and card["campaign_type"] == "AZT"
    assert [(k["area"], k["days"]) for k in card["evidence"]["checks"]] == [("C1", 2), ("C2", 1)]
    assert (card["level_two_code"], card["level_four_code"], card["level_five_code"]) == ("IN_X", "IN_X_1_1", None)


def test_levels_are_cut_from_the_facility_code_as_the_recommendation_engine_does(store):
    _, _, _, ks = store
    assert ks.levels("IN_X_1_1_7") == {"level_two_code": "IN_X", "level_three_code": "IN_X_1",
                                      "level_four_code": "IN_X_1_1", "level_five_code": "IN_X_1_1_7"}


def test_cards_are_ranked_by_severity_within_a_facility(store):
    s, c, saved, _ = store
    s.save_rule(RUN, c, rule("R03", "MEDIUM"), "OK", found=[check("C1")])
    s.save_rule(RUN, c, rule("R01", "CRITICAL"), "OK", found=[check("C1")])
    s.save_rule(RUN, c, rule("R05", "HIGH"), "OK", found=[check("C3", "IN_X_1_2")])
    save(s)
    ranks = {(k["facility"], k["rule_id"]): k["rank"] for k in cards_of(saved)}
    assert ranks == {("IN_X_1_1", "R01"): 1, ("IN_X_1_1", "R03"): 2, ("IN_X_1_2", "R05"): 1}


def test_cards_and_run_log_are_saved_in_one_transaction_with_the_finish_row_last(store):
    s, c, saved, _ = store
    s.save_rule(RUN, c, rule("R01"), "OK", found=[check("C1")])
    s.save_rule(RUN, c, rule("R09"), "FAILED", "bad query")
    out = save(s)
    [tables] = saved
    assert list(tables) == ["insights_recommendation", "insights_run", "insights_run_rule", "insights_run_finish"]
    [r] = tables["insights_run"]
    assert (r["run_id"], r["campaign_day"], r["status"], r["meeting_at"]) == (RUN, 3, "SUCCESS", "2026-12-22T17:00:00+00:00")
    assert [(r["rule_id"], r["status"], r["message"]) for r in tables["insights_run_rule"]] == \
        [("R01", "OK", ""), ("R09", "FAILED", "bad query")]               # every rule, also failed
    assert json.loads(tables["insights_run_rule"][0]["rule"]) == rule("R01")
    assert [(f["run_id"], f["status"]) for f in tables["insights_run_finish"]] == [(RUN, "SUCCESS")]
    assert out == {"cards": 1, "cleared": 0, "checks": 1}


def test_a_failed_run_still_saves_its_log(store):
    s, c, saved, _ = store
    s.save_rule(RUN, c, rule("R01"), "FAILED", "timeout")
    save(s, status="FAILED")
    [tables] = saved
    assert "insights_recommendation" not in tables and tables["insights_run_finish"][0]["status"] == "FAILED"
    assert tables["insights_run_rule"][0]["message"] == "timeout"


def test_a_database_error_fails_the_run_and_saves_nothing(store, monkeypatch):
    s, c, saved, ks = store
    s.save_rule(RUN, c, rule("R01"), "OK", found=[check("C1")])
    real = ks.insert_sql

    def broken(table, row):
        if table == "insights_run_finish":
            raise OSError("connection lost")
        return real(table, row)
    monkeypatch.setattr(ks, "insert_sql", broken)
    with pytest.raises(OSError, match="connection lost"):
        save(s)
    assert saved == []


def test_a_rule_whose_version_is_not_a_number_does_not_stop_the_save(store):
    s, c, saved, _ = store
    s.save_rule(RUN, c, rule("R01", version="one"), "FAILED", "bad version")
    save(s)
    assert saved[0]["insights_run_rule"][0]["rule_version"] is None


def test_the_database_comes_from_separate_settings_or_one_url(store):
    _, _, _, ks = store
    env = {"INSIGHTS_DB_HOST": "db", "INSIGHTS_DB_NAME": "nba", "INSIGHTS_DB_USER": "u", "INSIGHTS_DB_PASSWORD": "p@:/#"}
    assert ks.connection(env) == {"host": "db", "port": "5432", "dbname": "nba", "user": "u", "password": "p@:/#",
                                   "options": "-c search_path=nba"}
    assert ks.connection({**env, "INSIGHTS_DB_PORT": "6000"})["port"] == "6000"
    assert ks.connection({**env, "INSIGHTS_DATABASE_URL": "postgresql://x"}) == \
        {"conninfo": "postgresql://x", "options": "-c search_path=nba"}
    with pytest.raises(ValueError, match="settings missing: INSIGHTS_DB_NAME, INSIGHTS_DB_PASSWORD"):
        ks.connection({"INSIGHTS_DB_HOST": "db", "INSIGHTS_DB_USER": "u"})


def test_the_schema_is_one_setting_and_must_be_a_plain_name(store):
    _, _, _, ks = store
    env = {"INSIGHTS_DATABASE_URL": "postgresql://x"}
    assert ks.connection(env)["options"] == "-c search_path=nba"                                      # not set
    assert ks.connection({**env, "INSIGHTS_DB_SCHEMA": "public"})["options"] == "-c search_path=public"
    assert "options" not in ks.connection({**env, "INSIGHTS_DB_SCHEMA": ""})                          # the database's default
    for bad in ("nba public", "nba,public", "nba -c x=1", "Nba"):
        with pytest.raises(ValueError, match="INSIGHTS_DB_SCHEMA is not a schema name"):
            ks.connection({**env, "INSIGHTS_DB_SCHEMA": bad})


def test_every_column_saved_is_in_tables_sql(store):
    s, c, saved, ks = store
    s.save_rule(RUN, c, rule("R01"), "OK", found=[check("C1")])
    save(s)
    ddl = (Path(ks.__file__).parent / "tables.sql").read_text(encoding="utf8")
    for table, rows in saved[0].items():
        body = ddl.split(f"CREATE TABLE IF NOT EXISTS {table} (")[1].split(");")[0]
        assert [k for k in rows[0] if not re.search(rf"\b{k} (uuid|text|int|date|real|boolean|jsonb|timestamptz)\b", body)] == [], table


def test_values_are_bound_never_put_in_the_sql(store):
    _, _, _, ks = store
    row = {"rule_id": "R1'); DROP TABLE x; --", "rule": {"a": 1}}
    assert ks.insert_sql("t", row) == "INSERT INTO t (rule_id, rule) VALUES (%(rule_id)s, %(rule)s) ON CONFLICT DO NOTHING"
    assert ks.bound(row) == {"rule_id": row["rule_id"], "rule": '{"a": 1}'}


def test_a_card_id_depends_on_the_day_facility_rule_and_version_not_on_the_run(store):
    s, c, saved, ks = store
    a = ks.card_id(c, "IN_X_1_1", "R03", 1)
    assert a == ks.card_id(c, "IN_X_1_1", "R03", 1) and a != ks.card_id(c, "IN_X_1_1", "R03", 2)
    s.save_rule(RUN, c, rule("R03"), "OK", found=[check("C1")])
    save(s)
    assert cards_of(saved)[0]["recommendation_id"] == a


def test_lists_are_plain_comma_separated_text(store):
    _, _, _, ks = store
    assert ks.joined([]) == ""
    assert ks.joined(["Carré 28", "Carré 29"]) == "Carré 28, Carré 29"


def test_team_rules_list_the_teams_that_fired(store):
    s, c, saved, _ = store
    s.save_rule(RUN, c, rule("R12"), "OK", found=[check("C1", subject="team_9")])
    save(s)
    assert cards_of(saved)[0]["workers"] == "team_9"


def test_a_card_carries_the_limit_and_counts_children_only_for_rules_about_children(store):
    s, c, saved, _ = store
    s.save_rule(RUN, c, rule("R03"), "OK", found=[check("C1", value="12"), check("C2", value="1,005")])
    s.save_rule(RUN, c, rule("R10"), "OK", found=[check("C1", value="7")])          # minutes, not children
    save(s)
    cards = {k["rule_id"]: k for k in cards_of(saved)}
    assert cards["R03"]["rule_limit"] == "from 10" and cards["R03"]["children"] == 1017
    assert cards["R10"]["children"] == 0 and not cards["R03"]["cleared"]


def test_a_check_that_cleared_today_is_its_own_card_after_the_actions(store):
    s, c, saved, ks = store
    s.save_rule(RUN, c, rule("R03", "CRITICAL"), "OK",
                found=[check("C1"), check("C2", fired=False, cleared=True), check("C3", "IN_X_1_2", fired=False)])
    out = save(s)
    fired, solved = sorted(cards_of(saved), key=lambda k: k["cleared"])
    assert (fired["areas"], fired["rank"], fired["cleared"]) == ("C1", 1, False)
    assert (solved["areas"], solved["rank"], solved["cleared"], solved["days_in_a_row"]) == ("C2", 2, True, 0)
    assert solved["recommendation_id"] == ks.card_id(c, "IN_X_1_1", "R03", 1, cleared=True) != fired["recommendation_id"]
    assert out["cards"] == 1 and out["cleared"] == 1
