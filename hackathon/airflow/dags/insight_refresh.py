"""insight_refresh: recompute insight cards and check threshold alerts.

Runs on REPORT_INSIGHT_CRON (every six hours by default) and calls the service once, without a tenant.
The service computes the cards of each campaign with a completed report run, per area, and tells
the recipients of an alert when its threshold is crossed (reporting/docs/DESIGN.md section 10).
Safe to repeat: a card is replaced only when its figures change and an alert fires once per crossing.

Without the Airflow Connection report_service, the DAG skips instead of failing.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

from airflow.exceptions import AirflowFailException, AirflowNotFoundException, AirflowSkipException
from airflow.sdk import Connection, dag, get_current_context, task

from report_service import ReportServiceClient, ServiceError, Settings

log = logging.getLogger("airflow.task")

CONN_ID = "report_service"
SETTINGS = Settings.from_env()


@dag(
    dag_id="insight_refresh",
    description="Recompute insight cards and check alerts",
    schedule=SETTINGS.refresh_cron,
    start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
    catchup=False,
    max_active_runs=1,
    # The sandbox forgets paused flags on every restart.
    is_paused_upon_creation=False,
    dagrun_timeout=timedelta(hours=2),
    default_args={"owner": "unifyhack", "retries": 1, "retry_delay": timedelta(minutes=5)},
    tags=["unifyhack", "reporting"],
    doc_md=__doc__,
)
def insight_refresh():

    @task(task_id="refresh_insights")
    def refresh_insights() -> None:
        try:
            conn = Connection.get(CONN_ID)
        except AirflowNotFoundException:
            raise AirflowSkipException(f"the Airflow Connection {CONN_ID} is not set; nothing refreshed") from None
        try:
            client = ReportServiceClient.from_connection(conn, SETTINGS)
        except ValueError as exc:
            raise AirflowFailException(str(exc)) from None
        try:
            computed, stale = client.refresh_insights(get_current_context()["dag_run"].run_id)
        except ServiceError as exc:
            log.error("refresh: %s", exc)
            if exc.retryable:
                raise
            raise AirflowFailException(str(exc)) from None
        log.info("refresh: %d card(s), %d stale", computed, stale)

    refresh_insights()


insight_refresh()
