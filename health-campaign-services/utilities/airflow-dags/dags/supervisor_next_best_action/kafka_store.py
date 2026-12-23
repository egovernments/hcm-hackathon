"""The insights engine's store: its cards and its run log go into our own tables (insights-engine/schema.sql).

The engine (health-campaign-services/insights-engine/engine/run.py) takes its store as an argument, so it is used as it is.
  recommendation      one card per facility and rule: the carrés (areas) and teams (workers) where the rule fired, and
                      one card with cleared = true for the carrés where it fired yesterday and not today. Same columns
                      as the recommendation engine's card table, except areas, area_names and workers are plain
                      comma-separated text ("C28, C29"), not text[] lists.
  insights_run        our run log: one row per run
  insights_run_rule   one row per rule of a run: OK, DISABLED, BLOCKED or FAILED and why, and the rule as used;
                      the next run reads it to catch a rule changed without a new version (nba_reads)
  insights_run_finish one row when the run is finished: the readiness log, and the mark that the day is saved
egov-persister inserts them (persister/supervisor-nba-recommendation-persister.yml). Insert-only: no UPDATE, no DELETE.

One Kafka topic, every message of a run keyed by its run_id, so Kafka keeps them in order:
  card messages   up to CHUNK cards each
  last message    the run log. insights_run_finish is written last, so a day counts as saved only when its cards are in.
Card ids are fixed by campaign, day, facility, rule and version, so a second run of the same day adds nothing:
the first finished run of a day is the one kept.
"""
from __future__ import annotations

import json
import os
import uuid
from datetime import UTC, datetime

TOPIC = "nba-recommendation"
CHUNK = 200                      # cards per message: a card holds one facility's carrés, so this stays under 1 MB
PRODUCER = {"acks": "all", "enable.idempotence": True, "compression.type": "lz4", "message.timeout.ms": 30000}
NS = uuid.UUID("2b6f0d1e-4c3a-5e8f-9a1b-7c6d5e4f3a2b")
SEVERITY = ("critical", "high", "medium", "low")
LEVELS = ("level_two_code", "level_three_code", "level_four_code", "level_five_code")   # state, LGA, ward, facility
LOG = ("insightsRuns", "insightsRunRules", "insightsRunFinish")   # the run log: in the last message only
CHILDREN_RULES = {"R03", "R04", "R08"}   # rules whose value is a number of children (refusals, missed children)


def _now() -> str:
    return datetime.now(UTC).isoformat()


def levels(facility: str) -> dict:
    """The areas above a facility, cut from its code, as the recommendation engine does (its store.levels):
    IN_X_1_1 -> state IN_X, LGA IN_X_1, ward IN_X_1_1, facility IN_X_1_1. So both engines' cards filter alike."""
    parts = facility.split("_")
    return {name: "_".join(parts[:n]) if len(parts) >= n else None for n, name in enumerate(LEVELS, 2)}


def joined(values) -> str:
    """A list as plain text for people reading the table: "C28, C29"."""
    return ", ".join(str(v) for v in values)


def card_id(c, facility: str, rule_id: str, version, cleared: bool = False) -> str:
    """A rule can fire in one carré and clear in another of the same facility on the same day: two cards, two ids."""
    key = [c.tenant, c.number, c.day.isoformat(), facility, rule_id, version] + (["cleared"] if cleared else [])
    return str(uuid.uuid5(NS, json.dumps(key)))


def number(text) -> float:
    try:
        return float(str(text).replace(",", "").rstrip("%"))
    except ValueError:
        return 0


class KafkaStore:
    def __init__(self, run_id: str, reads, campaign_type: str, bootstrap: str | None = None):
        """reads: the earlier days' answers (supervisor_next_best_action.nba_reads)."""
        from confluent_kafka import Producer

        self.run_id, self.reads, self.campaign_type = run_id, reads, campaign_type
        self.campaign = None
        self.started_at = None
        self.final = None                          # (status, error, placement) from the engine
        self.fired = {}                            # (facility, rule_id, cleared) -> (rule, [checks])
        self.rule_rows = []                        # every rule of the run with its status: insights_run_rule
        self.sent, self.cards, self.checks, self.failed = 0, 0, 0, []
        self.producer = Producer({"bootstrap.servers": bootstrap or os.environ["KAFKA_BOOTSTRAP"], **PRODUCER})

    # ---- called by engine.run.run ------------------------------------------------------------
    def start(self, c):
        self.campaign, self.started_at = c, _now()
        return self.run_id

    def finish(self, run_id, status, error=None, placement=None):
        self.final = {"status": status, "error": error, "placement": placement, "finished_at": _now()}

    def yesterday(self, c, rule_id):
        return self.reads.yesterday(c, rule_id)

    def changed_without_new_version(self, c, rule):
        return self.reads.changed_without_new_version(c, rule)

    def save_rule(self, run_id, c, rule, status, message=None, found=()):
        self.rule_rows.append({"run_id": run_id, "rule_id": str(rule.get("ruleId")), "rule_version": rule.get("version"),
                               "status": status, "message": message or "", "rule": rule})
        self.checks += len(found)
        for f in found:
            if f["triggered"] or f.get("cleared"):
                key = (f["facility_code"], str(rule["ruleId"]), not f["triggered"])
                self.fired.setdefault(key, (rule, []))[1].append(f)

    # ---- called by the DAG -------------------------------------------------------------------
    def publish(self) -> dict:
        """Sends the cards, then the run log last. Call after engine.run.run."""
        cards = [self._card(rule, rows) for (rule, rows) in (self.fired[k] for k in sorted(self.fired))]
        by_facility = {}
        for card in cards:
            by_facility.setdefault(card["facility"], []).append(card)
        for facility_cards in by_facility.values():
            facility_cards.sort(key=lambda k: (k["cleared"], SEVERITY.index(k["severity"]) if k["severity"] in SEVERITY else 9,
                                               -k["days_in_a_row"], -len(k["evidence"]["checks"]), k["rule_id"]))
            for n, card in enumerate(facility_cards, 1):
                card["rank"] = n
        for start in range(0, len(cards), CHUNK):
            self._send({"recommendations": cards[start:start + CHUNK], **{k: [] for k in LOG}})
        self._send({"recommendations": [], **self._log()})
        self.cards = sum(not k["cleared"] for k in cards)
        self.flush()
        return {"cards": self.cards, "cleared": len(cards) - self.cards, "checks": self.checks, "messages": self.sent}

    def flush(self) -> int:
        left = self.producer.flush(60)
        if self.failed or left:
            raise RuntimeError(f"Kafka: {len(self.failed) + left} of {self.sent} messages not saved {self.failed[:1]}")
        return self.sent

    # ---- rows --------------------------------------------------------------------------------
    def _card(self, rule, rows):
        c = self.campaign
        cleared = not rows[0]["triggered"]
        top = max(rows, key=lambda f: f["days_flagged"])
        facility = top["facility_code"]
        rule_id = str(rule["ruleId"])
        areas = sorted({f["boundary_code"] for f in rows})
        workers = sorted({f["subject_key"] for f in rows if f["subject_key"]}
                         or {login for login, b in c.assignments.items() if b in areas})
        return {
            "recommendation_id": card_id(c, facility, rule_id, rule["version"], cleared),
            "tenant_id": c.tenant, "campaign_number": c.number, "campaign_type": self.campaign_type,
            "day": c.day.isoformat(), "campaign_day": c.campaign_day, "facility": facility, **levels(facility),
            "rule_id": rule_id, "rule_version": int(rule["version"]),
            "severity": str(rule["severity"]).lower(), "rank": 0,
            "areas": joined(areas), "area_names": joined(c.boundaries[a]["name"] for a in areas),
            "workers": joined(workers),
            "children": int(sum(number(f["value"]) for f in rows)) if rule_id in CHILDREN_RULES and not cleared else 0,
            "issue": top["issue"],
            "detail": "; ".join(f"{f['locality']}: {f['evidence_summary']}" for f in rows),
            # each carré's own value and days in a row: the next day reads them back (nba_reads.yesterday)
            "evidence": {"unit": top["evidence_unit"], "threshold": top["evidence_threshold"],
                         "checks": [{"area": f["boundary_code"], "subject": f["subject_key"], "team": f["team"],
                                     "value": f["value"], "days": f["days_flagged"], "context": f["evidence_context"]}
                                    for f in rows]},
            "action": top["action"], "standard_action": top["action"], "action_by": "rule",
            "source": "rule", "plan_id": rule_id, "penalty": 0, "score_parts": {},
            "rule_limit": top["evidence_threshold"], "cleared": cleared,
            "days_in_a_row": top["days_flagged"], "run_id": self.run_id,
        }

    def _log(self):
        """Our run log: insights_run first, as insights_run_rule points to it; the persister writes them in this order."""
        c, f = self.campaign, self.final
        return {"insightsRuns": [{"run_id": self.run_id, "tenant_id": c.tenant, "campaign_number": c.number,
                                  "campaign_day": c.campaign_day, "started_at": self.started_at,
                                  "meeting_at": c.meeting_at.isoformat(), "status": f["status"]}],
                "insightsRunRules": self.rule_rows,
                "insightsRunFinish": [{"run_id": self.run_id, "finished_at": f["finished_at"], "status": f["status"],
                                       "error": f["error"], "placement": f["placement"]}]}

    def _send(self, msg):
        self.producer.produce(TOPIC, json.dumps(msg, ensure_ascii=False, default=str).encode(), self.run_id.encode(),
                              on_delivery=lambda err, m: err and self.failed.append(str(err)))
        self.producer.poll(0)
        self.sent += 1
