"""Supervisor next best action, daily: runs the insights engine for every live campaign before the evening meeting.

    discover_campaigns -> check_rules -> run_engine -> run_summary   (mapped per campaign)

- Engine: health-campaign-services/insights-engine, used as it is (python package `engine`).
  Rules: MDMS schema HCM-INSIGHTS.Ruleset, one record per campaign, else the DEFAULT record.
  sqlgen.py turns each rule into a ClickHouse query.
- Results: one card per facility and rule in our table insights_recommendation (same columns as the recommendation engine's
  card table), and our run log in insights_run, insights_run_rule and insights_run_finish. All in our own tables
  (supervisor_next_best_action/tables.sql), inserted by run_engine straight into Postgres in one transaction
  (supervisor_next_best_action/db_store.py, which keeps the earlier Kafka way as comments). Insert-only. Card ids are fixed per campaign,
  day, facility, rule and version: the first finished run of a day is the one kept, and a saved day is not run again.
- Campaigns: one JSON file per campaign in supervisor_next_best_action/campaigns/ (the engine's campaign file plus
  campaignType, e.g. AZT).
- Schedule: every hour (UTC). Each campaign is picked by its own time zone and meeting time: in the two hours before
  its meetingTime, on one of its days, if today's list is not saved yet (supervisor_next_best_action/campaigns.py).
  A failed run is tried again the next hour. A campaign file without a timeZone uses NBA_DEFAULT_TIMEZONE, else UTC.
- ClickHouse: a busy or unreachable server is retried after 15, 30 and 60 s before a rule fails.
- A rule with a mistake fails alone (run ends PARTIAL); the run fails only when no rule could run.
- Manual run: trigger with conf {"campaign_number": "CMP-...", "day": "2026-12-22"}: no meeting-time window.

Settings (env, see supervisor_next_best_action/.env.example): MDMS_SEARCH_URL, CLICKHOUSE_URL, CLICKHOUSE_USER,
CLICKHOUSE_PASSWORD, CLICKHOUSE_DATABASE; Postgres (reads and inserts, tables insights_*):
INSIGHTS_DB_HOST, INSIGHTS_DB_PORT, INSIGHTS_DB_NAME, INSIGHTS_DB_USER, INSIGHTS_DB_PASSWORD, or one INSIGHTS_DATABASE_URL; optional
INSIGHTS_DB_SCHEMA (not set = nba, empty = the database's default), NBA_DEFAULT_TIMEZONE.
The engine folder is deployed at /opt/airflow/insights-engine.
Pool ch_analytics (made once): the team may run 4 ClickHouse queries at a time; the engine runs one at a time.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import sys
import uuid
from pathlib import Path

import pendulum
from airflow.sdk import Param, dag, get_current_context, task

try:  # Airflow 3 task SDK
    from airflow.sdk.exceptions import AirflowFailException
except ImportError:  # pragma: no cover
    from airflow.exceptions import AirflowFailException

ENGINE_PATH = "/opt/airflow/insights-engine"            # health-campaign-services/insights-engine, deployed here
CAMPAIGNS_DIR = Path(__file__).parent / "supervisor_next_best_action" / "campaigns"   # one JSON file per campaign
MDMS_SCHEMA_CODE = "HCM-INSIGHTS.Ruleset"
SCHEDULE = "0 * * * *"            # every hour, UTC: each campaign is picked by its own time zone and meeting time
LEAD_MINUTES = 120                # run each campaign in the two hours before its own meetingTime


def _database() -> dict:
    """The Postgres to read from and insert into, with a clear error when a setting is missing."""
    from supervisor_next_best_action.db_store import connection

    try:
        return connection(os.environ)
    except ValueError as exc:
        raise AirflowFailException(str(exc)) from exc


def _reads():
    from supervisor_next_best_action.nba_reads import NbaReads

    return NbaReads(_database())


def _engine():
    if ENGINE_PATH not in sys.path:
        sys.path.insert(0, ENGINE_PATH)
    os.environ["MDMS_SCHEMA_CODE"] = MDMS_SCHEMA_CODE   # the engine reads it from the environment


def _campaign(c: dict):
    """The engine's campaign for the day; a file without a timeZone gets NBA_DEFAULT_TIMEZONE (default UTC)."""
    _engine()
    from engine.campaign import Campaign
    from supervisor_next_best_action.campaigns import with_defaults

    data = with_defaults(json.loads(Path(c["file"]).read_text(encoding="utf8")))
    return Campaign(data, dt.date.fromisoformat(c["day"]))


@dag(
    dag_id="supervisor_next_best_action_daily",
    schedule=SCHEDULE,
    start_date=pendulum.datetime(2026, 12, 1, tz="UTC"),
    catchup=False,
    max_active_runs=1,
    default_args={"retries": 1, "retry_delay": dt.timedelta(minutes=2), "execution_timeout": dt.timedelta(minutes=30)},
    tags=["hackathon", "supervisor-nba"],
    params={
        "campaign_number": Param(None, type=["null", "string"], description="one campaign only; empty = every live campaign"),
        "day": Param(None, type=["null", "string"], description="YYYY-MM-DD; empty = today in each campaign's time zone"),
    },
)
def supervisor_next_best_action_daily():
    @task
    def discover_campaigns() -> list[dict]:
        """The campaigns this run covers: by meeting time on a scheduled run, or the one campaign / day asked for."""
        from supervisor_next_best_action.campaigns import Problem, pick

        params = get_current_context()["params"]
        files = [(str(p), json.loads(p.read_text(encoding="utf8"))) for p in sorted(Path(CAMPAIGNS_DIR).glob("*.json"))]
        reads = _reads()
        try:
            out, skipped = pick(files, dt.datetime.now(dt.UTC), params["campaign_number"], params["day"],
                                LEAD_MINUTES, reads.saved)
        except Problem as exc:
            raise AirflowFailException(str(exc)) from exc
        finally:
            reads.close()
        for line in skipped:
            print("not now:", line)
        print(f"{len(out)} campaign(s) to run: " + ", ".join(f"{c['campaign_number']} day {c['campaign_day']} ({c['day']})" for c in out))
        return out

    @task
    def check_rules(c: dict) -> dict:
        """The campaign's ruleset from MDMS, and the query of every rule built without running it.
        A rule that cannot be built is reported here and fails alone in run_engine."""
        _engine()
        from engine import ruleset, sqlgen

        campaign = _campaign(c)
        try:
            rules = ruleset.from_mdms(campaign.tenant, campaign.number)["rules"]
        except (OSError, ValueError, KeyError, ruleset.RuleError) as exc:   # MDMS unreachable, bad reply, no ruleset
            raise AirflowFailException(f"ruleset for {campaign.number}: {type(exc).__name__}: {exc}") from exc
        report = {"ok": [], "blocked": [], "failed": [], "inactive": []}
        for rule in rules:
            rid = f"{rule.get('ruleId')} v{rule.get('version')}"
            if not rule.get("isActive", True):
                report["inactive"].append(rid)
                continue
            try:
                sqlgen.build(rule, campaign.query_params())
                report["ok"].append(rid)
            except sqlgen.BlockedMetric as exc:
                report["blocked"].append(f"{rid}: {exc}")
            except (ruleset.RuleError, KeyError, TypeError, ValueError) as exc:   # a rule with a mistake in it
                report["failed"].append(f"{rid}: {type(exc).__name__}: {exc}")
        for k, v in report.items():
            print(f"{k}: {len(v)}" + (f" -> {v}" if v and k != "ok" else ""))
        if not report["ok"]:
            raise AirflowFailException(f"no rule of {campaign.number} can run: {report}")
        return {**c, "rules": {k: len(v) for k, v in report.items()}}

    @task(pool="ch_analytics", retries=0)
    def run_engine(c: dict) -> dict:
        """The engine's daily run: one ClickHouse query per rule; the cards and the run log go into Postgres together."""
        _engine()
        from engine import clickhouse, ruleset
        from engine.run import run
        from supervisor_next_best_action.clickhouse_retry import retrying
        from supervisor_next_best_action.db_store import DbStore

        campaign = _campaign(c)
        run_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"{get_current_context()['run_id']}|{c['campaign_number']}|{c['day']}"))
        reads = _reads()
        try:
            store = DbStore(run_id, reads, campaign.data["campaignType"], _database())
            status = run(campaign, lambda: ruleset.from_mdms(campaign.tenant, campaign.number), retrying(clickhouse.query), store)
        finally:
            reads.close()
        saved = store.save()            # a failed run is saved too: its rule rows say why, for the readiness log
        if status == "FAILED":
            raise AirflowFailException(f"{campaign.number} {c['day']}: every rule failed; see insights_run_rule")
        print(f"run {run_id}: {status}, {saved['cards']} cards from {saved['checks']} checks saved")
        return {**c, "run_id": run_id, **saved, **store.final}

    @task(trigger_rule="all_done")
    def run_summary(found, done) -> None:
        """Runs even when a campaign failed, and then fails itself, so the DAG run is red whenever a list is missing."""
        if found is None:   # discover_campaigns failed (an asked-for campaign or day not found)
            raise AirflowFailException("discover_campaigns failed; see its log")
        found = [c for c in found if c]
        shown = [c for c in (done or []) if c]
        print(f"{len(shown)} of {len(found)} campaign list(s) ready")
        for c in shown:
            print(f"  {c['campaign_number']} {c['day']} (day {c['campaign_day']}): {c['status']}, {c['cards']} cards "
                  f"from {c['checks']} checks, run {c['run_id']}; rules {c['rules']}")
        missing = sorted({c["campaign_number"] for c in found} - {c["campaign_number"] for c in shown})
        if missing:
            raise AirflowFailException(f"no list today for {missing}; see their mapped tasks")

    found = discover_campaigns()
    run_summary(found, run_engine.expand(c=check_rules.expand(c=found)))


supervisor_next_best_action_daily()
