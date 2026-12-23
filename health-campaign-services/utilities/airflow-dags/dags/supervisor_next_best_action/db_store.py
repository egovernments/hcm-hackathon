"""The insights engine's store: its cards and its run log go into our own tables in one schema (tables.sql;
setting INSIGHTS_DB_SCHEMA, default nba).

The engine (health-campaign-services/insights-engine/engine/run.py) takes its store as an argument, so it is used as it is.
  insights_recommendation  one card per facility and rule: the carrés (areas) and teams (workers) where the rule fired, and
                           one card with cleared = true for the carrés where it fired yesterday and not today. Same columns
                           as the recommendation engine's card table, except areas, area_names and workers are plain
                           comma-separated text ("C28, C29"), not text[] lists.
  insights_run             our run log: one row per run
  insights_run_rule        one row per rule of a run: OK, DISABLED, BLOCKED or FAILED and why, and the rule as used;
                           the next run reads it to catch a rule changed without a new version (nba_reads)
  insights_run_finish      one row when the run is finished: the readiness log, and the mark that the day is saved
The DAG inserts them itself, straight into Postgres, all in one transaction: a run is saved whole or not at all, so a
day counts as saved only when its cards are in. Insert-only: no UPDATE, no DELETE.
The earlier way, through Kafka and egov-persister, is kept as comments at the end of this file.
Card ids are fixed by campaign, day, facility, rule and version, so a second run of the same day adds nothing:
the first finished run of a day is the one kept.
"""
from __future__ import annotations

import json
import re
import uuid
from datetime import UTC, datetime

NS = uuid.UUID("2b6f0d1e-4c3a-5e8f-9a1b-7c6d5e4f3a2b")
SEVERITY = ("critical", "high", "medium", "low")
LEVELS = ("level_two_code", "level_three_code", "level_four_code", "level_five_code")   # state, LGA, ward, facility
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


def insert_sql(table: str, row: dict) -> str:
    """Names come from this file's own rows, never from data; every value is a bound parameter."""
    return (f"INSERT INTO {table} ({', '.join(row)}) VALUES ({', '.join(f'%({k})s' for k in row)}) "
            "ON CONFLICT DO NOTHING")


def bound(row: dict) -> dict:
    """The row as query values: a dict or list goes in as JSON text, which Postgres reads into its jsonb column."""
    return {k: json.dumps(v, ensure_ascii=False, default=str) if isinstance(v, (dict, list)) else v for k, v in row.items()}


def connection(env) -> dict:
    """How to reach Postgres, as arguments of psycopg.connect: INSIGHTS_DATABASE_URL if it is set, else the separate
    INSIGHTS_DB_* settings, where a password needs no encoding. The schema of our tables is set here once, as the
    connection's only search_path, so no query names it and a missing table is an error, never one of another schema.
    INSIGHTS_DB_SCHEMA: not set = nba; a name, e.g. public = that schema; empty = the database's own default (public)."""
    schema = env.get("INSIGHTS_DB_SCHEMA", "nba").strip()
    if schema and not re.fullmatch(r"[a-z_][a-z0-9_]*", schema):
        raise ValueError(f"INSIGHTS_DB_SCHEMA is not a schema name: {schema!r}")
    options = {"options": f"-c search_path={schema}"} if schema else {}
    if env.get("INSIGHTS_DATABASE_URL"):
        return {"conninfo": env["INSIGHTS_DATABASE_URL"], **options}
    names = {"host": "INSIGHTS_DB_HOST", "dbname": "INSIGHTS_DB_NAME", "user": "INSIGHTS_DB_USER", "password": "INSIGHTS_DB_PASSWORD"}
    missing = [name for name in names.values() if not env.get(name)]
    if missing:
        raise ValueError(f"settings missing: {', '.join(missing)}")
    return {**{k: env[name] for k, name in names.items()}, "port": env.get("INSIGHTS_DB_PORT") or "5432", **options}


class DbStore:
    def __init__(self, run_id: str, reads, campaign_type: str, db: dict):
        """reads: the earlier days' answers (supervisor_next_best_action.nba_reads). db: see connection()."""
        self.run_id, self.reads, self.campaign_type, self.db = run_id, reads, campaign_type, db
        self.campaign = None
        self.started_at = None
        self.final = None                          # (status, error, placement) from the engine
        self.fired = {}                            # (facility, rule_id, cleared) -> (rule, [checks])
        self.rule_rows = []                        # every rule of the run with its status: insights_run_rule
        self.checks = 0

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
        version = rule.get("version")              # not a number in a rule with a mistake: that must not stop the save
        self.rule_rows.append({"run_id": run_id, "rule_id": str(rule.get("ruleId")),
                               "rule_version": version if isinstance(version, int) else None,
                               "status": status, "message": message or "", "rule": rule})
        self.checks += len(found)
        for f in found:
            if f["triggered"] or f.get("cleared"):
                key = (f["facility_code"], str(rule["ruleId"]), not f["triggered"])
                self.fired.setdefault(key, (rule, []))[1].append(f)

    # ---- called by the DAG -------------------------------------------------------------------
    def save(self) -> dict:
        """Inserts the cards and the run log. Call after engine.run.run."""
        cards = [self._card(rule, rows) for (rule, rows) in (self.fired[k] for k in sorted(self.fired))]
        by_facility = {}
        for card in cards:
            by_facility.setdefault(card["facility"], []).append(card)
        for facility_cards in by_facility.values():
            facility_cards.sort(key=lambda k: (k["cleared"], SEVERITY.index(k["severity"]) if k["severity"] in SEVERITY else 9,
                                               -k["days_in_a_row"], -len(k["evidence"]["checks"]), k["rule_id"]))
            for n, card in enumerate(facility_cards, 1):
                card["rank"] = n
        self._insert({"insights_recommendation": cards, **self._log()})
        fired = sum(not k["cleared"] for k in cards)
        return {"cards": fired, "cleared": len(cards) - fired, "checks": self.checks}

    def _insert(self, tables: dict) -> None:
        """One transaction: committed when the block ends, rolled back when anything in it fails."""
        import psycopg

        with psycopg.connect(**self.db, connect_timeout=10) as db, db.cursor() as cur:
            for table, rows in tables.items():
                if rows:
                    cur.executemany(insert_sql(table, rows[0]), [bound(r) for r in rows])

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
        """Our run log, by table, in the order they are inserted: insights_run first, as insights_run_rule points to it."""
        c, f = self.campaign, self.final
        return {"insights_run": [{"run_id": self.run_id, "tenant_id": c.tenant, "campaign_number": c.number,
                                  "campaign_day": c.campaign_day, "started_at": self.started_at,
                                  "meeting_at": c.meeting_at.isoformat(), "status": f["status"]}],
                "insights_run_rule": self.rule_rows,
                "insights_run_finish": [{"run_id": self.run_id, "finished_at": f["finished_at"], "status": f["status"],
                                       "error": f["error"], "placement": f["placement"]}]}


# ---- not used now: the same rows through Kafka and egov-persister ---------------------------------
# Why Kafka is not used: on the hackathon server we cannot access the core services (Kafka, egov-persister) to add our
# topic and mapping, so the DAG writes to Postgres itself. Writing directly also helps here:
#   - This DAG is the only writer of these tables and sends a few cards per campaign and day, so a queue adds nothing.
#   - Cards and run log are saved in one transaction: whole or not at all. Through Kafka they were separate messages.
#   - A failed save fails the task at once. Through Kafka the task was green even if egov-persister could not save.
#   - Two services less to deploy and run: Kafka and egov-persister.
# When it is worth going back: other services need these cards as events, or Postgres may only be written by egov-persister.
# To use it again: uncomment this block, call publish_rows(self.run_id, {"insights_recommendation": cards, **self._log()}, bootstrap)
# in DbStore.save instead of self._insert(...), set KAFKA_BOOTSTRAP, and register
# persister/supervisor-nba-recommendation-persister.yml with egov-persister (it inserts into the same tables).
#
# TOPIC = "nba-recommendation"
# CHUNK = 200                      # cards per message: a card holds one facility's carrés, so this stays under 1 MB
# PRODUCER = {"acks": "all", "enable.idempotence": True, "compression.type": "lz4", "message.timeout.ms": 30000}
# LOG = {"insightsRuns": "insights_run", "insightsRunRules": "insights_run_rule", "insightsRunFinish": "insights_run_finish"}
#
#
# def publish_rows(run_id: str, tables: dict, bootstrap: str) -> int:
#     """Card messages of up to CHUNK cards, then the run log in the last message, so a day counts as saved only when its
#     cards are in. Every message is keyed by run_id, so Kafka keeps them in order. Returns the number of messages."""
#     from confluent_kafka import Producer
#
#     failed, cards = [], tables["insights_recommendation"]
#     producer = Producer({"bootstrap.servers": bootstrap, **PRODUCER})
#     messages = [{"recommendations": cards[n:n + CHUNK], **{k: [] for k in LOG}} for n in range(0, len(cards), CHUNK)]
#     messages.append({"recommendations": [], **{k: tables[table] for k, table in LOG.items()}})
#     for msg in messages:
#         producer.produce(TOPIC, json.dumps(msg, ensure_ascii=False, default=str).encode(), run_id.encode(),
#                          on_delivery=lambda err, m: err and failed.append(str(err)))
#         producer.poll(0)
#     left = producer.flush(60)
#     if failed or left:
#         raise RuntimeError(f"Kafka: {len(failed) + left} of {len(messages)} messages not saved {failed[:1]}")
#     return len(messages)
