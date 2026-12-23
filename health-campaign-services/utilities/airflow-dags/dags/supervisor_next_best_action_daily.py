"""Supervisor next best action, daily: runs the insights engine for every live campaign before the evening meeting.

    discover_campaigns -> check_rules -> run_engine -> wait_saved -> finish_run -> run_summary   (mapped per campaign)

- Engine: health-campaign-services/insights-engine, used as it is (python package `engine`).
  Rules: MDMS schema HCM-INSIGHTS.Ruleset, one record per campaign, else the DEFAULT record.
  sqlgen.py turns each rule into a ClickHouse query. Results go through Kafka: egov-persister inserts them in Postgres
  (insights_run, insights_run_rule, insights; mapping persister/supervisor-nba-insights-persister.yml). Insert-only.
  After every rule row is in Postgres, finish_run sends the run's last message (insights_run_finish); only then do the
  views insights_current and insights_cards, read by the app and Superset, show the run.
- run_id comes from the DAG run, campaign and day: a retried task sends the same ids, and the persister ignores repeats.
- Campaigns: one JSON file per campaign in supervisor_next_best_action/campaigns/ (the engine's campaign file: start
  date, days, time zone, meeting time, carrés, teams, level codes).
- Schedule: every hour (UTC). Each campaign is picked by its own time zone and meeting time: in the two hours before
  its meetingTime, on one of its days, if today's list is not saved yet (supervisor_next_best_action/campaigns.py).
  So campaigns in UTC+1 and UTC+3 each get their list before their own meeting, and a failed run is tried again the
  next hour. A campaign file without a timeZone uses NBA_DEFAULT_TIMEZONE, else UTC.
- ClickHouse: a busy or unreachable server is retried after 15, 30 and 60 s before a rule fails.
- Kafka: a rule's checks go 500 a message, under Kafka's 1 MB limit.
- A rule with a mistake fails alone (run ends PARTIAL); the run fails only when no rule could run.
- Manual run: trigger with conf {"campaign_number": "CMP-...", "day": "2026-12-22"}: no meeting-time window.

Settings (env, see supervisor_next_best_action/.env.example): MDMS_SEARCH_URL, CLICKHOUSE_URL, CLICKHOUSE_USER,
CLICKHOUSE_PASSWORD, CLICKHOUSE_DATABASE, KAFKA_BOOTSTRAP, INSIGHTS_DATABASE_URL (read only: yesterday's flags and the
saved checks); optional NBA_DEFAULT_TIMEZONE. The engine folder is deployed at /opt/airflow/insights-engine.
Pool ch_analytics (made once): the team may run 4 ClickHouse queries at a time; the engine runs one at a time.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import sys
import time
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
SAVE_WAIT_SECONDS = 600           # how long to wait for egov-persister


def _setting(name: str) -> str:
    """A required setting, with a clear error when it is missing."""
    value = os.environ.get(name)
    if not value:
        raise AirflowFailException(f"setting {name} is missing")
    return value


def _pg():
    import psycopg
    from psycopg.rows import dict_row

    return psycopg.connect(_setting("INSIGHTS_DATABASE_URL"), autocommit=True, row_factory=dict_row)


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
        with _pg() as db:
            def saved(tenant, number, day):
                return db.execute("""SELECT 1 FROM insights_run r JOIN insights_run_finish f USING (run_id)
                                     WHERE r.tenant_id = %s AND r.campaign_number = %s AND r.campaign_day = %s""",
                                  (tenant, number, day)).fetchone() is not None
            try:
                out, skipped = pick(files, dt.datetime.now(dt.UTC), params["campaign_number"], params["day"],
                                    LEAD_MINUTES, saved)
            except Problem as exc:
                raise AirflowFailException(str(exc))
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
        """The engine's daily run: one ClickHouse query per rule; every rule and its checks sent to Kafka."""
        _engine()
        from engine import clickhouse, ruleset
        from engine.run import run
        from supervisor_next_best_action.clickhouse_retry import retrying
        from supervisor_next_best_action.kafka_store import KafkaStore

        campaign = _campaign(c)
        run_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"{get_current_context()['run_id']}|{c['campaign_number']}|{c['day']}"))
        store = KafkaStore(_setting("INSIGHTS_DATABASE_URL"), run_id, _setting("KAFKA_BOOTSTRAP"))
        status = run(campaign, lambda: ruleset.from_mdms(campaign.tenant, campaign.number), retrying(clickhouse.query), store)
        sent = store.flush()
        print(f"run {run_id}: {status}, {store.rules} rules and {store.checks} checks in {sent} Kafka messages")
        if status == "FAILED":
            # the rules are saved so the failure can be read in insights_run_rule; the run is never shown
            raise AirflowFailException(f"{campaign.number} {c['day']}: every rule failed; see insights_run_rule run {run_id}")
        return {**c, "run_id": run_id, "rules_sent": store.rules, "checks_sent": store.checks, **store.final}

    @task(retries=0)
    def wait_saved(c: dict) -> dict:
        """Waits until egov-persister has put every rule and every check of the run in Postgres."""
        deadline = time.monotonic() + SAVE_WAIT_SECONDS
        with _pg() as db:
            while True:
                row = db.execute("""SELECT (SELECT count(*) FROM insights_run_rule WHERE run_id = %(r)s) AS rules,
                                           (SELECT count(*) FROM insights WHERE run_id = %(r)s) AS checked,
                                           (SELECT count(*) FROM insights WHERE run_id = %(r)s AND triggered) AS fired""",
                                 {"r": c["run_id"]}).fetchone()
                if row["rules"] >= c["rules_sent"] and row["checked"] >= c["checks_sent"]:
                    break
                if time.monotonic() > deadline:
                    raise AirflowFailException(
                        f"run {c['run_id']}: {row['rules']} of {c['rules_sent']} rules and {row['checked']} of "
                        f"{c['checks_sent']} checks saved after {SAVE_WAIT_SECONDS}s; is egov-persister reading insights-rule?")
                time.sleep(5)
        print(f"run {c['run_id']}: {row['rules']} rules, {row['checked']} checks, {row['fired']} fired")
        return {**c, "fired": row["fired"], "checked": row["checked"]}

    @task(retries=0)
    def finish_run(c: dict) -> dict:
        """The run's last message; waits until it is in Postgres, so the app shows the new run from now on."""
        from supervisor_next_best_action.kafka_store import send_finish

        send_finish(c["run_id"], c["status"], c["error"], c["placement"])
        deadline = time.monotonic() + SAVE_WAIT_SECONDS
        with _pg() as db:
            while not db.execute("SELECT 1 FROM insights_run_finish WHERE run_id = %s", (c["run_id"],)).fetchone():
                if time.monotonic() > deadline:
                    raise AirflowFailException(f"run {c['run_id']}: finish row not saved after {SAVE_WAIT_SECONDS}s")
                time.sleep(3)
        return c

    @task(trigger_rule="all_done")
    def run_summary(found, done) -> None:
        """Runs even when a campaign failed, and then fails itself, so the DAG run is red whenever a list is missing."""
        if found is None:   # discover_campaigns failed (an asked-for campaign or day not found)
            raise AirflowFailException("discover_campaigns failed; see its log")
        found = [c for c in found if c]
        shown = [c for c in (done or []) if c]
        print(f"{len(shown)} of {len(found)} campaign list(s) ready")
        for c in shown:
            print(f"  {c['campaign_number']} {c['day']} (day {c['campaign_day']}): {c['status']}, {c['fired']} insights fired "
                  f"of {c['checked']} checks, run {c['run_id']}; rules {c['rules']}")
        missing = sorted({c["campaign_number"] for c in found} - {c["campaign_number"] for c in shown})
        if missing:
            raise AirflowFailException(f"no list today for {missing}; see their mapped tasks")

    found = discover_campaigns()
    run_summary(found, finish_run.expand(c=wait_saved.expand(c=run_engine.expand(c=check_rules.expand(c=found)))))


supervisor_next_best_action_daily()
