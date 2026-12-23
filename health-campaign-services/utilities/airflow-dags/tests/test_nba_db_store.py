"""The insights engine's results as rows of the nba tables: one card per facility and rule, ranked, with each carré's own
count kept and fixed ids; the run log in the same transaction. Postgres is a stand-in here; the same rows go into a real
one, and out through the app and the Superset view, in recommendation-engine/tests/test_insights_job.py."""
import datetime as dt
import json
import sys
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
            self.db.tables[sql.split()[2]] = rows
    psycopg = ModuleType("psycopg")
    psycopg.connect = lambda **_: Db()
    monkeypatch.setitem(sys.modules, "psycopg", psycopg)
    from supervisor_next_best_action import db_store
    reads = NS(yesterday=lambda c, r: {}, recent=lambda c: set(), changed_without_new_version=lambda c, r: False)
    s = db_store.DbStore(RUN, reads, "AZT", {"host": "stand-in"})
    c = NS(tenant="t", number="CMP", zone=dt.UTC, data={"startDate": "2026-12-20"}, day=dt.date(2026, 12, 22), campaign_day=3,
           meeting_at=dt.datetime(2026, 12, 22, 17, tzinfo=dt.UTC),
           boundaries={"C1": {"code": "C1", "name": "Lake", "facilityCode": "IN_X_1_1", "facilityName": "CS One"},
                       "C2": {"code": "C2", "name": "Hill", "facilityCode": "IN_X_1_1", "facilityName": "CS One"},
                       "C3": {"code": "C3", "name": "Town", "facilityCode": "IN_X_1_2", "facilityName": "CS Two"}},
           assignments={"team_1": "C1", "team_2": "C2", "team_3": "C3"})
    s.start(c)
    return s, c, saved, db_store


def check(area, facility="IN_X_1_1", fired=True, days=1, subject="", cleared=False, value="12"):
    return {"boundary_code": area, "facility_code": facility, "subject_key": subject, "team": "T", "locality": area,
            "triggered": fired, "days_flagged": days if fired else 0, "cleared": cleared, "over_threshold": fired, "value": value, "issue": f"refusals in {area}",
            "evidence_summary": "12 refused", "evidence_unit": "children", "evidence_threshold": "from 10",
            "evidence_context": "", "action": "Send a mobiliser"}


def rule(rid, severity="MEDIUM", version=1):
    return {"ruleId": rid, "version": version, "severity": severity}


def save(s, status="SUCCESS"):
    s.finish(RUN, status)
    return s.save()


def cards_of(saved):
    return [{**r, "evidence": json.loads(r["evidence"])} for tables in saved for r in tables.get("nba.recommendation", [])]


def test_fired_checks_of_one_facility_become_one_card(store):
    s, c, saved, _ = store
    s.save_rule(RUN, c, rule("R03"), "OK", found=[check("C1", days=2), check("C2"), check("C3", "IN_X_1_2", fired=False)])
    save(s)
    [card] = cards_of(saved)
    assert card["facility"] == "IN_X_1_1" and card["areas"] == ["C1", "C2"] and card["area_names"] == ["Lake", "Hill"]
    assert card["workers"] == ["team_1", "team_2"]          # boundary rule: the teams of those carrés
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


def test_cards_and_run_log_are_saved_in_one_transaction(store):
    s, c, saved, _ = store
    s.save_rule(RUN, c, rule("R01", version=4), "OK", found=[check("C1", days=2)])
    s.save_rule(RUN, c, rule("R09"), "FAILED", "bad query")
    s.save_rule(RUN, c, rule("R02"), "BLOCKED", "no zones")
    out = save(s, "PARTIAL")
    [tables] = saved
    assert list(tables) == ["nba.run", "nba.signal", "nba.facility_day", "nba.recommendation"]
    [run] = tables["nba.run"]
    kept = json.loads(run["rules"])
    assert (run["run_id"], run["status"], run["day"], run["meeting_at"]) == (RUN, "partial", "2026-12-22", c.meeting_at)
    assert (run["facilities"], run["actions"], run["rule_version"], run["error"]) == (2, 1, 4, "R09: bad query")
    assert [(r["ruleId"], r["status"], r["message"]) for r in kept["results"]] == \
        [("R01", "OK", ""), ("R09", "FAILED", "bad query"), ("R02", "BLOCKED", "no zones")]      # every rule, not only the good ones
    assert kept["startDate"] == "2026-12-20" and [r["ruleId"] for r in kept["rules"]] == ["R01", "R09", "R02"]
    [signal] = tables["nba.signal"]
    assert (signal["facility"], signal["rule_id"], signal["area"], signal["worker_id"], signal["days_in_a_row"]) == ("IN_X_1_1", "R01", "C1", "", 2)
    assert out == {"status": "PARTIAL", "cards": 1, "checks": 1}   # goes into an XCom: text and numbers only, no dates


def test_every_facility_has_its_day_also_without_a_problem(store):
    s, c, saved, _ = store
    s.save_rule(RUN, c, rule("R01", "CRITICAL"), "OK", found=[check("C1")])
    s.save_rule(RUN, c, rule("R09"), "FAILED", "bad query")
    save(s, "PARTIAL")
    one, two = saved[0]["nba.facility_day"]
    assert (one["facility_name"], one["summary"]) == ("CS One", "1 to act on: 1 critical. 1 rule(s) could not be checked.")
    assert (two["facility_name"], two["summary"]) == ("CS Two", "Nothing to act on. 1 rule(s) could not be checked.")
    assert json.loads(two["checked"]) == {"R01": "2026-12-22"}          # R09 was not checked


def test_a_failed_run_saves_only_its_log_so_that_the_day_can_be_tried_again(store):
    s, c, saved, _ = store
    s.save_rule(RUN, c, rule("R01"), "FAILED", "timeout")
    save(s, status="FAILED")
    [tables] = saved
    assert list(tables) == ["nba.run"] and (tables["nba.run"][0]["status"], tables["nba.run"][0]["error"]) == ("failed", "R01: timeout")


def test_a_database_error_fails_the_run_and_saves_nothing(store, monkeypatch):
    s, c, saved, ks = store
    s.save_rule(RUN, c, rule("R01"), "OK", found=[check("C1")])
    real = ks.insert_sql

    def broken(table, row):
        if table == "nba.recommendation":
            raise OSError("connection lost")
        return real(table, row)
    monkeypatch.setattr(ks, "insert_sql", broken)
    with pytest.raises(OSError, match="connection lost"):
        save(s)
    assert saved == []


def test_a_rule_with_a_mistake_does_not_stop_the_save(store):
    s, c, saved, _ = store
    s.save_rule(RUN, c, {**rule("R01", version="one"), "params": None}, "FAILED", "bad version")
    s.save_rule(RUN, c, {"version": 2}, "FAILED", "no id")
    save(s, "PARTIAL")
    assert saved[0]["nba.run"][0]["rule_version"] == 2


def test_the_database_comes_from_separate_settings_or_one_url(store):
    _, _, _, ks = store
    env = {"INSIGHTS_DB_HOST": "db", "INSIGHTS_DB_NAME": "nba", "INSIGHTS_DB_USER": "u", "INSIGHTS_DB_PASSWORD": "p@:/#"}
    assert ks.connection(env) == {"host": "db", "port": "5432", "dbname": "nba", "user": "u", "password": "p@:/#"}
    assert ks.connection({**env, "INSIGHTS_DB_PORT": "6000"})["port"] == "6000"
    assert ks.connection({**env, "INSIGHTS_DATABASE_URL": "postgresql://x"}) == {"conninfo": "postgresql://x"}
    with pytest.raises(ValueError, match="settings missing: INSIGHTS_DB_NAME, INSIGHTS_DB_PASSWORD"):
        ks.connection({"INSIGHTS_DB_HOST": "db", "INSIGHTS_DB_USER": "u"})


def test_values_are_bound_never_put_in_the_sql(store):
    _, _, _, ks = store
    row = {"rule_id": "R1'); DROP TABLE x; --", "rule": {"a": 1}, "areas": ["C1"]}
    assert ks.insert_sql("t", row) == "INSERT INTO t (rule_id, rule, areas) VALUES (%(rule_id)s, %(rule)s, %(areas)s)"
    assert ks.bound(row) == {"rule_id": row["rule_id"], "rule": '{"a": 1}', "areas": ["C1"]}


def test_a_card_id_depends_on_the_day_facility_rule_and_version_not_on_the_run(store):
    s, c, saved, ks = store
    a = ks.card_id(c, "IN_X_1_1", "R03", 1)
    assert a == ks.card_id(c, "IN_X_1_1", "R03", 1) and a != ks.card_id(c, "IN_X_1_1", "R03", 2)
    s.save_rule(RUN, c, rule("R03"), "OK", found=[check("C1")])
    save(s)
    assert cards_of(saved)[0]["recommendation_id"] == a


def test_team_rules_list_the_teams_that_fired(store):
    s, c, saved, _ = store
    s.save_rule(RUN, c, rule("R12"), "OK", found=[check("C1", subject="team_9")])
    save(s)
    assert cards_of(saved)[0]["workers"] == ["team_9"]


def test_an_encrypted_login_is_shown_as_the_name_of_the_team(store):
    s, c, saved, _ = store
    c.team_names = {"123|abc=": "Team 9"}
    s.save_rule(RUN, c, rule("R12"), "OK", found=[check("C1", subject="123|abc="), check("C2", subject="team_2")])
    save(s)
    assert cards_of(saved)[0]["team_names"] == "Team 9, team_2"


def test_a_card_carries_the_limit_and_counts_children_only_for_rules_about_children(store):
    s, c, saved, _ = store
    s.save_rule(RUN, c, rule("R03"), "OK", found=[check("C1", value="12"), check("C2", value="1,005")])
    s.save_rule(RUN, c, rule("R10"), "OK", found=[check("C1", value="7")])          # minutes, not children
    save(s)
    cards = {k["rule_id"]: k for k in cards_of(saved)}
    assert cards["R03"]["rule_limit"] == "from 10" and cards["R03"]["children"] == 1017
    assert cards["R10"]["children"] == 0


def test_a_card_names_the_carres_that_are_solved_while_others_are_not(store):
    s, c, saved, _ = store
    s.save_rule(RUN, c, rule("R03"), "OK", found=[check("C1"), check("C2", fired=False, cleared=True)])
    save(s)
    [card] = cards_of(saved)
    assert card["areas"] == ["C1"] and card["detail"] == "C1: 12 refused. Solved since yesterday: C2"


def test_encrypted_logins_get_the_code_and_plain_ones_stay():
    from supervisor_next_best_action.db_store import TEAM_CODES, name_teams

    asked = {}
    campaign = NS(tenant="kb", number="CMP-1", day=dt.date(2026, 2, 13), data={"startDate": "2026-02-12"},
                               team_names={"team_1": "Team 1", "9|abc": "Team 2"})

    def query(sql, params):
        asked.update(params, sql=sql)
        return [{"login": "9|abc", "code": "TM-AAAAAAAA"}, {"login": "9|new", "code": "TM-BBBBBBBB"}]

    assert name_teams(campaign, query) == 2
    assert campaign.team_names == {"team_1": "Team 1", "9|abc": "TM-AAAAAAAA", "9|new": "TM-BBBBBBBB"}
    assert asked.pop("sql") == TEAM_CODES
    assert asked.pop("logins") == ["9|abc", "team_1"]      # also a team that has no visits yet
    assert asked == {"tenant": "kb", "campaign": "CMP-1", "startDate": "2026-02-12", "day": "2026-02-13"}


def whole_campaign(boundaries=None, assignments=None):
    params = {"tenant": "kb", "campaign": "CMP-1", "startDate": "2026-02-12", "day": "2026-02-13", "carreLevel": 6, "timeZone": "UTC"}
    return NS(number="CMP-1", boundaries=boundaries or {}, assignments=assignments or {}, team_names={"9|abc": "TM-AAAAAAAA"},
              query_params=lambda: params)


def test_a_file_without_areas_covers_every_facility():
    from supervisor_next_best_action.db_store import AREAS, find_areas

    campaign = whole_campaign(assignments={"team_1": "IN_X_1_2_0001"})

    def query(sql, params):
        assert set(params) == {"tenant", "campaign", "startDate", "day", "carreLevel"}      # only what the queries bind
        if sql == AREAS:
            return [{"code": "IN_X_1_1_0001", "facility": ""}, {"code": "IN_X_1_2_0001", "facility": "IN_X_1_2"},
                    {"code": "TOWN", "facility": ""}]
        return [{"login": "9|abc", "area": "IN_X_1_1_0001"}, {"login": "team_1", "area": "TOWN"}, {"login": "team_2", "area": "TOWN"}]

    assert find_areas(campaign, query) is True
    assert {a: b["facilityCode"] for a, b in campaign.boundaries.items()} == \
        {"IN_X_1_1_0001": "IN_X_1_1", "IN_X_1_2_0001": "IN_X_1_2", "TOWN": "TOWN"}
    assert campaign.assignments == {"9|abc": "IN_X_1_1_0001", "team_1": "IN_X_1_2_0001", "team_2": "TOWN"}   # the file wins
    assert campaign.team_names == {"9|abc": "TM-AAAAAAAA", "team_1": "team_1", "team_2": "team_2"}


def test_a_file_with_areas_is_left_as_it_is_and_no_areas_at_all_is_an_error():
    from supervisor_next_best_action.db_store import find_areas

    listed = whole_campaign(boundaries={"C1": {"code": "C1"}})
    assert find_areas(listed, lambda *_: pytest.fail("no query needed")) is False
    assert list(listed.boundaries) == ["C1"] and listed.assignments == {}
    with pytest.raises(ValueError, match="no visits or targets"):
        find_areas(whole_campaign(), lambda *_: [])
