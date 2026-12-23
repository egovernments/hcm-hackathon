"""The insights engine's store, writing through Kafka: egov-persister puts the rows in Postgres.

The engine (health-campaign-services/insights-engine/engine/run.py) takes its store as an argument, so the engine
itself is used as it is. Reads it needs (yesterday's flags, "rule changed without a new version") still come
from Postgres, through the engine's own Store.

Topics (persister: airflow-dags/persister/supervisor-nba-insights-persister.yml):
  insights-rule        per rule of a run: the run header, the rule as used, and its checks, 500 checks a
                       message, so a big campaign stays under Kafka's 1 MB message limit. Every chunk
                       repeats the run and rule headers; the persister inserts each message in one transaction, so no
                       message depends on another.
  insights-run-finish  one message per run, sent by the DAG only after every rule message is in Postgres.
Every row is inserted once (ON CONFLICT DO NOTHING) and ids are derived from the run, so a message read twice,
or a retried task with the same run_id, changes nothing.
"""
from __future__ import annotations

import json
import os
import uuid
from datetime import UTC, datetime

RULE_TOPIC = "insights-rule"
FINISH_TOPIC = "insights-run-finish"
CHUNK = 500                      # checks per message: ~1.1 KB each, so ~0.55 MB, under Kafka's 1 MB
PRODUCER = {"acks": "all", "enable.idempotence": True, "compression.type": "lz4", "message.timeout.ms": 30000}


def _now() -> str:
    return datetime.now(UTC).isoformat()


LEVELS = ("level_one_code", "level_two_code", "level_three_code", "level_four_code", "level_five_code", "level_six_code", "level_seven_code", "level_eight_code", "level_nine_code")


def levels(c, boundary_code: str) -> dict:
    """The carré's level codes from the campaign file (boundaries[].levelCodes). The engine does not need them;
    they are saved so Superset and the app can filter and roll up by region, district, CS and carré.
    If not given, the carré goes in at the campaign's carreLevel (default 5) and its CS one level above."""
    b = c.boundaries.get(boundary_code, {})
    given = b.get("levelCodes") or {}
    out = {k: given.get(k) for k in LEVELS}
    carre = c.settings["carreLevel"] - 1         # place in LEVELS
    if carre > 0:
        out[LEVELS[carre - 1]] = out[LEVELS[carre - 1]] or b.get("facilityCode")
    out[LEVELS[carre]] = out[LEVELS[carre]] or boundary_code
    return out


def _json(value):
    """Kafka needs text: uuids and times as strings."""
    return json.loads(json.dumps(value, default=str))


class KafkaStore:
    def __init__(self, pg_url: str, run_id: str, bootstrap: str | None = None):
        from confluent_kafka import Producer
        from engine.store import Store  # the engine's store, for reads only

        self.reads = Store(pg_url)
        self.run_id = run_id
        self.run = None
        self.final = None                          # (status, error, placement), sent later by the DAG
        self.sent, self.rules, self.checks, self.failed = 0, 0, 0, []
        self.producer = Producer({"bootstrap.servers": bootstrap or os.environ["KAFKA_BOOTSTRAP"], **PRODUCER})

    # ---- called by engine.run.run ------------------------------------------------------------
    def start(self, c):
        self.run = {"run_id": self.run_id, "tenant_id": c.tenant, "campaign_number": c.number, "campaign_day": c.campaign_day,
                    "started_at": _now(), "meeting_at": c.meeting_at.isoformat(), "status": "RUNNING"}
        return self.run_id

    def finish(self, run_id, status, error=None, placement=None):
        self.final = {"status": status, "error": error, "placement": placement}

    def yesterday(self, c, rule_id):
        return self.reads.yesterday(c, rule_id)

    def changed_without_new_version(self, c, rule):
        return self.reads.changed_without_new_version(c, rule)

    def save_rule(self, run_id, c, rule, status, message=None, found=()):
        rule_id = str(rule.get("ruleId"))
        checks = [{"id": str(uuid.uuid5(uuid.UUID(str(run_id)), f"{rule_id}|{f['boundary_code']}|{f['subject_key']}")),
                   "run_id": str(run_id), "tenant_id": c.tenant, "campaign_number": c.number, "campaign_day": c.campaign_day,
                   "generated_at": _now(), **f, **levels(c, f["boundary_code"])} for f in found]
        head = {"run": self.run,
                "rule": {"run_id": str(run_id), "rule_id": rule_id, "rule_version": rule.get("version"), "status": status,
                         "message": message, "rule": rule}}
        for n, start in enumerate(range(0, max(len(checks), 1), CHUNK)):
            self._send(RULE_TOPIC, f"{run_id}|{rule_id}|{n}", {**head, "insights": checks[start:start + CHUNK]})
        self.rules += 1
        self.checks += len(checks)

    # ---- called by the DAG -------------------------------------------------------------------
    def flush(self) -> int:
        left = self.producer.flush(60)
        if self.failed or left:
            raise RuntimeError(f"Kafka: {len(self.failed) + left} of {self.sent} messages not saved {self.failed[:1]}")
        return self.sent

    def _send(self, topic, key, msg):
        self.producer.produce(topic, json.dumps(_json(msg), ensure_ascii=False).encode(), key.encode(),
                              on_delivery=lambda err, m: err and self.failed.append(str(err)))
        self.producer.poll(0)
        self.sent += 1


def send_finish(run_id: str, status: str, error=None, placement=None, bootstrap: str | None = None) -> dict:
    """The run's last message: from now on the app and Superset show this run."""
    from confluent_kafka import Producer

    msg = {"finish": {"run_id": run_id, "finished_at": _now(), "status": status, "error": error, "placement": placement}}
    failed = []
    p = Producer({"bootstrap.servers": bootstrap or os.environ["KAFKA_BOOTSTRAP"], **PRODUCER})
    p.produce(FINISH_TOPIC, json.dumps(msg).encode(), run_id.encode(), on_delivery=lambda err, m: err and failed.append(str(err)))
    if p.flush(30) or failed:
        raise RuntimeError(f"Kafka: run finish message not saved {failed[:1]}")
    return msg
