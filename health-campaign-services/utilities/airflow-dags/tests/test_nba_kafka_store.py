"""The insights engine's results as recommendation-engine cards: one card per facility and rule, ranked, with each
carré's own count kept and fixed ids; our run log sent last. Kafka and Postgres are stand-ins."""
import datetime as dt
import json
import sys
from types import ModuleType
from types import SimpleNamespace as NS

import pytest

RUN = "11111111-1111-1111-1111-111111111111"


@pytest.fixture
def store(monkeypatch):
    """A KafkaStore with a stand-in producer and stand-in reads; returns (store, campaign, sent messages)."""
    sent = []

    class Producer:
        def __init__(self, config):
            self.config = config

        def produce(self, topic, value, key, on_delivery=None):
            sent.append((topic, key.decode(), json.loads(value)))

        def poll(self, _):
            return 0

        def flush(self, _):
            return 0
    kafka = ModuleType("confluent_kafka")
    kafka.Producer = Producer
    monkeypatch.setitem(sys.modules, "confluent_kafka", kafka)
    from supervisor_next_best_action import kafka_store
    monkeypatch.setattr(kafka_store, "CHUNK", 2)
    reads = NS(yesterday=lambda c, r: {}, changed_without_new_version=lambda c, r: False)
    s = kafka_store.KafkaStore(RUN, reads, "AZT", "kafka:9092")
    c = NS(tenant="t", number="CMP", day=dt.date(2026, 12, 22), campaign_day=3,
           meeting_at=dt.datetime(2026, 12, 22, 17, tzinfo=dt.UTC),
           boundaries={"C1": {"code": "C1", "name": "Lake", "facilityCode": "IN_X_1_1", "facilityName": "CS One"},
                       "C2": {"code": "C2", "name": "Hill", "facilityCode": "IN_X_1_1", "facilityName": "CS One"},
                       "C3": {"code": "C3", "name": "Town", "facilityCode": "IN_X_1_2", "facilityName": "CS Two"}},
           assignments={"team_1": "C1", "team_2": "C2", "team_3": "C3"})
    s.start(c)
    return s, c, sent, kafka_store


def check(area, facility="IN_X_1_1", fired=True, days=1, subject="", cleared=False, value="12"):
    return {"boundary_code": area, "facility_code": facility, "subject_key": subject, "team": "T", "locality": area,
            "triggered": fired, "days_flagged": days if fired else 0, "cleared": cleared, "value": value, "issue": f"refusals in {area}",
            "evidence_summary": "12 refused", "evidence_unit": "children", "evidence_threshold": "from 10",
            "evidence_context": "", "action": "Send a mobiliser"}


def rule(rid, severity="MEDIUM", version=1):
    return {"ruleId": rid, "version": version, "severity": severity}


def publish(s, rules=None, status="SUCCESS"):
    s.finish(RUN, status)
    return s.publish()


def cards_of(sent):
    return [card for _, _, m in sent for card in m["recommendations"]]


def test_fired_checks_of_one_facility_become_one_card(store):
    s, c, sent, _ = store
    s.save_rule(RUN, c, rule("R03"), "OK", found=[check("C1", days=2), check("C2"), check("C3", "IN_X_1_2", fired=False)])
    publish(s, [rule("R03")])
    [card] = cards_of(sent)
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
    s, c, sent, _ = store
    s.save_rule(RUN, c, rule("R03", "MEDIUM"), "OK", found=[check("C1")])
    s.save_rule(RUN, c, rule("R01", "CRITICAL"), "OK", found=[check("C1")])
    s.save_rule(RUN, c, rule("R05", "HIGH"), "OK", found=[check("C3", "IN_X_1_2")])
    publish(s, [rule("R01"), rule("R03"), rule("R05")])
    ranks = {(k["facility"], k["rule_id"]): k["rank"] for k in cards_of(sent)}
    assert ranks == {("IN_X_1_1", "R01"): 1, ("IN_X_1_1", "R03"): 2, ("IN_X_1_2", "R05"): 1}


def test_the_run_log_comes_last_in_one_message_on_one_key(store):
    s, c, sent, ks = store
    for n in range(3):
        s.save_rule(RUN, c, rule(f"R0{n}"), "OK", found=[check("C1")])
    s.save_rule(RUN, c, rule("R09"), "FAILED", "bad query")
    out = publish(s)
    assert [len(m["recommendations"]) for _, _, m in sent] == [2, 1, 0]        # chunks of 2, then the last message
    assert all(not m[k] for _, _, m in sent[:-1] for k in ks.LOG)              # card messages carry no run log
    last = sent[-1][2]
    assert set(last) == {"recommendations", *ks.LOG}                         # cards and run log only
    [r] = last["insightsRuns"]
    assert (r["run_id"], r["campaign_day"], r["status"], r["meeting_at"]) == (RUN, 3, "SUCCESS", "2026-12-22T17:00:00+00:00")
    assert [(r["rule_id"], r["status"], r["message"]) for r in last["insightsRunRules"]] == \
        [("R00", "OK", ""), ("R01", "OK", ""), ("R02", "OK", ""), ("R09", "FAILED", "bad query")]   # every rule, also failed
    assert [(f["run_id"], f["status"]) for f in last["insightsRunFinish"]] == [(RUN, "SUCCESS")]
    assert {(t, k) for t, k, _ in sent} == {(ks.TOPIC, RUN)} and out == {"cards": 3, "cleared": 0, "checks": 3, "messages": 3}


def test_a_failed_run_still_sends_its_log(store):
    s, c, sent, _ = store
    s.save_rule(RUN, c, rule("R01"), "FAILED", "timeout")
    publish(s, status="FAILED")
    last = sent[-1][2]
    assert last["recommendations"] == [] and last["insightsRunFinish"][0]["status"] == "FAILED"
    assert last["insightsRunRules"][0]["message"] == "timeout"


def test_a_card_id_depends_on_the_day_facility_rule_and_version_not_on_the_run(store):
    s, c, sent, ks = store
    a = ks.card_id(c, "IN_X_1_1", "R03", 1)
    assert a == ks.card_id(c, "IN_X_1_1", "R03", 1) and a != ks.card_id(c, "IN_X_1_1", "R03", 2)
    s.save_rule(RUN, c, rule("R03"), "OK", found=[check("C1")])
    publish(s, [rule("R03")])
    assert cards_of(sent)[0]["recommendation_id"] == a


def test_lists_are_plain_comma_separated_text(store):
    _, _, _, ks = store
    assert ks.joined([]) == ""
    assert ks.joined(["Carré 28", "Carré 29"]) == "Carré 28, Carré 29"


def test_team_rules_list_the_teams_that_fired(store):
    s, c, sent, _ = store
    s.save_rule(RUN, c, rule("R12"), "OK", found=[check("C1", subject="team_9")])
    publish(s, [rule("R12")])
    assert cards_of(sent)[0]["workers"] == "team_9"


def test_a_card_carries_the_limit_and_counts_children_only_for_rules_about_children(store):
    s, c, sent, _ = store
    s.save_rule(RUN, c, rule("R03"), "OK", found=[check("C1", value="12"), check("C2", value="1,005")])
    s.save_rule(RUN, c, rule("R10"), "OK", found=[check("C1", value="7")])          # minutes, not children
    publish(s, [rule("R03"), rule("R10")])
    cards = {k["rule_id"]: k for k in cards_of(sent)}
    assert cards["R03"]["rule_limit"] == "from 10" and cards["R03"]["children"] == 1017
    assert cards["R10"]["children"] == 0 and not cards["R03"]["cleared"]


def test_a_check_that_cleared_today_is_its_own_card_after_the_actions(store):
    s, c, sent, ks = store
    s.save_rule(RUN, c, rule("R03", "CRITICAL"), "OK",
                found=[check("C1"), check("C2", fired=False, cleared=True), check("C3", "IN_X_1_2", fired=False)])
    out = publish(s, [rule("R03")])
    fired, solved = sorted(cards_of(sent), key=lambda k: k["cleared"])
    assert (fired["areas"], fired["rank"], fired["cleared"]) == ("C1", 1, False)
    assert (solved["areas"], solved["rank"], solved["cleared"], solved["days_in_a_row"]) == ("C2", 2, True, 0)
    assert solved["recommendation_id"] == ks.card_id(c, "IN_X_1_1", "R03", 1, cleared=True) != fired["recommendation_id"]
    assert out["cards"] == 1 and out["cleared"] == 1
