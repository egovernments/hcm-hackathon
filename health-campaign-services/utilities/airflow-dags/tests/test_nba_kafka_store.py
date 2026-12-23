"""The insights engine's store over Kafka: a rule's checks are split so each message stays under Kafka's limit,
every check carries its level codes, and ids are stable. Kafka and Postgres are replaced by stand-ins."""
import datetime as dt
import json
import sys
from types import ModuleType
from types import SimpleNamespace as NS

import pytest


@pytest.fixture
def store(monkeypatch):
    """A KafkaStore whose producer and Postgres reads are stand-ins; returns (store, sent messages)."""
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
    engine, engine_store = ModuleType("engine"), ModuleType("engine.store")
    engine_store.Store = lambda url: NS(yesterday=lambda c, r: {}, changed_without_new_version=lambda c, r: False)
    monkeypatch.setitem(sys.modules, "confluent_kafka", kafka)
    monkeypatch.setitem(sys.modules, "engine", engine)
    monkeypatch.setitem(sys.modules, "engine.store", engine_store)
    from supervisor_next_best_action import kafka_store
    monkeypatch.setattr(kafka_store, "CHUNK", 2)
    s = kafka_store.KafkaStore("postgresql://stand-in", "11111111-1111-1111-1111-111111111111", "kafka:9092")
    c = NS(tenant="t", number="CMP", campaign_day=3, meeting_at=dt.datetime(2026, 12, 22, 18, tzinfo=dt.UTC),
           settings={"carreLevel": 5},
           boundaries={f"C{i}": {"facilityCode": "CS1", "levelCodes": {"level_one_code": "CTRY"}} for i in range(5)})
    s.start(c)
    return s, c, sent


def check(i):
    return {"boundary_code": f"C{i}", "subject_key": "", "triggered": i == 0}


def test_checks_are_split_into_messages_that_all_carry_the_rule(store):
    s, c, sent = store
    s.save_rule(s.run_id, c, {"ruleId": "R01", "version": 1}, "OK", found=[check(i) for i in range(5)])
    assert [len(m["insights"]) for _, _, m in sent] == [2, 2, 1]
    assert {m["rule"]["rule_id"] for _, _, m in sent} == {"R01"} and all(m["run"]["run_id"] == s.run_id for _, _, m in sent)
    assert len({i["id"] for _, _, m in sent for i in m["insights"]}) == 5      # every check once, stable ids
    assert (s.rules, s.checks, s.sent) == (1, 5, 3)


def test_a_rule_without_checks_still_sends_one_message(store):
    s, c, sent = store
    s.save_rule(s.run_id, c, {"ruleId": "R02", "version": 1}, "BLOCKED", "needs microplan zones")
    assert len(sent) == 1 and sent[0][2]["insights"] == [] and sent[0][2]["rule"]["status"] == "BLOCKED"


def test_each_check_carries_the_level_codes(store):
    s, c, sent = store
    s.save_rule(s.run_id, c, {"ruleId": "R01", "version": 1}, "OK", found=[check(3)])
    row = sent[0][2]["insights"][0]
    assert (row["level_one_code"], row["level_four_code"], row["level_five_code"], row["level_nine_code"]) == \
        ("CTRY", "CS1", "C3", None)


def test_level_codes_follow_the_campaigns_carre_level(store):
    s, c, sent = store
    c.settings["carreLevel"] = 6
    s.save_rule(s.run_id, c, {"ruleId": "R01", "version": 1}, "OK", found=[check(3)])
    row = sent[0][2]["insights"][0]
    assert (row["level_four_code"], row["level_five_code"], row["level_six_code"]) == (None, "CS1", "C3")


def test_the_same_run_sends_the_same_ids_again(store):
    s, c, sent = store
    rule = {"ruleId": "R01", "version": 1}
    s.save_rule(s.run_id, c, rule, "OK", found=[check(1)])
    s.save_rule(s.run_id, c, rule, "OK", found=[check(1)])
    assert sent[0][2]["insights"][0]["id"] == sent[1][2]["insights"][0]["id"]
