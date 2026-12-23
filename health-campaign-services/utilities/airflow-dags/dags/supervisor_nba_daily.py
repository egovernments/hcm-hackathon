"""Supervisor Next Best Action: daily recommendation run.

    resolve_run ──> load_rules_mdms ──┐
                └─> extract_clickhouse ┴─> evaluate_rules ─> store_recommendations ─> mark_ready
        (NBA_SINK=kafka: publish_kafka instead of store_recommendations -> topic ->
         persister -> Postgres; mark_ready waits until the persister wrote the rows)

Schedule: 17:00 India time (11:30 UTC), one hour before the 18:00 meeting.
Manual run: trigger with conf {"campaign_day": "2026-04-23"} to replay a day.
With no campaign_day, the run uses campaign.yaml's replay_day (snapshot data),
else today in the campaign's local time.

NBA_ENGINE=recommendation-engine runs recommendation-engine/ (repository root) as one step
instead of the steps above, for the campaign in its rules. Settings: NBA_ENGINE_DIR (that
folder), NBA_ENGINE_PYTHON (a Python with its requirements.txt), NBA_ENGINE_ARGS (more
arguments for engine.run, e.g. "--rules file.json"), NBA_REPLAY_DAY, and its own CH_*
and NBA_PG.
"""
from __future__ import annotations

import datetime as dt
import os

import pendulum
from airflow.sdk import Param, dag, get_current_context, task

try:  # Airflow 3 task SDK
    from airflow.sdk.exceptions import AirflowFailException, AirflowSkipException
except ImportError:  # pragma: no cover
    from airflow.exceptions import AirflowFailException, AirflowSkipException


def _record_failure(context):
    """Any task failing marks the run log FAILED with the step name."""
    from supervisor_nba.engine import mark_failed

    run = context["ti"].xcom_pull(task_ids="resolve_run")
    if run:
        exc = context.get("exception")
        reason = f"{type(exc).__name__}: {exc}" if exc else "task failed; see the task log in Airflow"
        mark_failed(run["run_id"], context["ti"].task_id, reason)


# Chosen when the DAG file is parsed: the graph shows the step that will really run.
SINK = os.environ.get("NBA_SINK", "postgres").lower()
if SINK not in ("postgres", "kafka"):
    raise ValueError(f"NBA_SINK must be 'postgres' or 'kafka', got '{SINK}'")
# Optional Claude wording step after the rules (nba/advisor.py); off unless NBA_CLAUDE=on.
CLAUDE = os.environ.get("NBA_CLAUDE", "off").lower() == "on"
ENGINE = os.environ.get("NBA_ENGINE", "supervisor_nba")
if ENGINE not in ("supervisor_nba", "recommendation-engine"):
    raise ValueError(f"NBA_ENGINE must be 'supervisor_nba' or 'recommendation-engine', got '{ENGINE}'")

DEFAULT_ARGS = {
    "retries": 2,
    "retry_delay": dt.timedelta(minutes=2),
    "execution_timeout": dt.timedelta(minutes=10),
    "on_failure_callback": _record_failure,
}


@dag(
    dag_id="supervisor_nba_daily",
    schedule="30 11 * * *",
    start_date=pendulum.datetime(2026, 12, 1, tz="UTC"),
    catchup=False,
    max_active_runs=1,
    default_args=DEFAULT_ARGS,
    tags=["hackathon", "supervisor-nba"],
    params={
        "campaign_day": Param(None, type=["null", "string"], description="YYYY-MM-DD; empty = replay_day or today"),
        "tenant_id": Param("ko", type="string"),
    },
)
def supervisor_nba_daily():
    @task
    def run_recommendation_engine():
        """Runs in its own Python, because its packages can clash with Airflow's."""
        import shlex
        import subprocess

        ctx = get_current_context()
        day = (ctx["params"]["campaign_day"] or os.environ.get("NBA_REPLAY_DAY")
               or ctx["dag_run"].run_after.astimezone(pendulum.timezone("Asia/Kolkata")).date().isoformat())
        subprocess.run([os.environ["NBA_ENGINE_PYTHON"], "-m", "engine.run", "--from", day, "--to", day,
                        *shlex.split(os.environ.get("NBA_ENGINE_ARGS", ""))],
                       cwd=os.environ["NBA_ENGINE_DIR"], check=True)

    if ENGINE == "recommendation-engine":
        run_recommendation_engine()
        return

    @task
    def resolve_run() -> dict:
        from supervisor_nba.engine import ConfigError, NoCycleError, resolve_run as _resolve

        ctx = get_current_context()
        run_time = ctx["dag_run"].run_after  # Airflow 3: the scheduled (or trigger) time
        try:
            run = _resolve(ctx["params"]["tenant_id"], ctx["params"]["campaign_day"], run_time)
        except NoCycleError as exc:
            raise AirflowSkipException(str(exc))
        except ConfigError as exc:
            raise AirflowFailException(str(exc))
        print(run)
        return run

    @task
    def load_rules_mdms(run: dict) -> list[dict]:
        from supervisor_nba.engine import ConfigError, load_rules, mark_failed

        try:
            rules = load_rules(run["campaign_number"])
        except ConfigError as exc:
            mark_failed(run["run_id"], "load_rules_mdms", str(exc))
            raise AirflowFailException(str(exc))
        print([f"{r['ruleId']}:{r['version']} ({r['campaignNumber']})" for r in rules])
        return rules

    @task
    def load_boundary_levels(run: dict) -> dict:
        """Level names from boundary-service, for the hierarchy the campaign uses."""
        from supervisor_nba.engine import (ConfigError, campaign_hierarchy_type, load_boundary_types,
                                           mark_failed)

        try:
            htype = campaign_hierarchy_type(run)
            types = load_boundary_types(htype)
        except ConfigError as exc:
            mark_failed(run["run_id"], "load_boundary_levels", str(exc))
            raise AirflowFailException(str(exc))
        print(f"hierarchy {htype}: " + " > ".join(f"{k}:{v}" for k, v in types.items()))
        return {"hierarchy_type": htype, "types": {str(k): v for k, v in types.items()}}  # XCom keys are str

    @task
    def extract_clickhouse(run: dict, rules: list[dict]) -> list[dict]:
        from supervisor_nba.engine import extract, load_campaign, pick_base_level

        base = pick_base_level(rules)
        rows = extract(run, load_campaign(run["tenant_id"])["planned_days_per_cycle"], base)
        print(f"{len(rows)} rows at base level {base}")
        return rows

    @task
    def evaluate_rules(run: dict, rows: list[dict], rules: list[dict], levels: dict) -> list[dict]:
        from collections import Counter

        from supervisor_nba.engine import ConfigError, evaluate, mark_failed, pick_base_level, read_yesterday

        types = {int(k): v for k, v in levels["types"].items()}
        try:
            recos = evaluate(rows, rules, read_yesterday(run), pick_base_level(rules), types)
        except ConfigError as exc:
            mark_failed(run["run_id"], "evaluate_rules", str(exc))
            raise AirflowFailException(str(exc))
        by_level = Counter(r["boundary_level"] for r in recos)
        print(f"{len(recos)} recommendations; by level: {dict(sorted(by_level.items()))}")
        return recos

    @task
    def store_recommendations(run: dict, rules: list[dict], recos: list[dict]) -> dict:
        from supervisor_nba.engine import pick_base_level, store

        return store(run, rules, recos, pick_base_level(rules))

    @task
    def word_with_claude(run: dict, recos: list[dict]) -> list[dict]:
        from supervisor_nba.advisor import word_recommendations
        from supervisor_nba.engine import ConfigError, mark_failed, read_yesterday

        try:
            out = word_recommendations(run, recos, read_yesterday(run))
        except ConfigError as exc:
            mark_failed(run["run_id"], "word_with_claude", str(exc))
            raise AirflowFailException(str(exc))
        print(f"Claude worded {len({r['boundary_code'] for r in out})} facility messages")
        return out

    @task
    def publish_kafka(run: dict, rules: list[dict], recos: list[dict]) -> dict:
        from supervisor_nba.engine import pick_base_level, publish

        out = publish(run, rules, recos, pick_base_level(rules))
        print(f"published 1 message ({out['stored']} recommendations) to {out['topic']}")
        return out

    @task
    def mark_ready(run: dict, rows: list[dict], stored: dict) -> dict:
        from supervisor_nba.engine import load_campaign, mark_ready as _ready, wait_persisted

        if stored["sink"] == "kafka":
            print(f"persister wrote {wait_persisted(run['run_id'], stored['stored'])} rows")
        c = load_campaign(run["tenant_id"])
        _ready(run, len(rows), stored, c["meeting_time_local"], c["utc_offset_minutes"])
        return {**run, **stored, "carre_rows": len(rows)}

    run = resolve_run()
    rules = load_rules_mdms(run)
    levels = load_boundary_levels(run)
    rows = extract_clickhouse(run, rules)
    recos = evaluate_rules(run, rows, rules, levels)
    if CLAUDE:
        recos = word_with_claude(run, recos)
    if SINK == "kafka":
        stored = publish_kafka(run, rules, recos)
    else:
        stored = store_recommendations(run, rules, recos)
    mark_ready(run, rows, stored)


supervisor_nba_daily()
