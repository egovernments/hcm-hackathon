"""insight_refresh: recompute insight cards and check threshold alerts.

Runs on REPORT_INSIGHT_CRON (every six hours by default) and calls the service once per tenant
in REPORT_INSIGHT_TENANTS. The service computes the cards of each campaign and area, and tells
the recipients of an alert when its threshold is crossed (reporting/docs/DESIGN.md section 10).
Safe to repeat: a card is replaced only when its figures change and an alert fires once per crossing.

Without tenants or the Airflow Connection report_service, the DAG skips instead of failing.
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

    @task(task_id="refresh_tenants")
    def refresh_tenants() -> None:
        if not SETTINGS.refresh_tenants:
            raise AirflowSkipException("REPORT_INSIGHT_TENANTS is not set; nothing refreshed")
        try:
            conn = Connection.get(CONN_ID)
        except AirflowNotFoundException:
            raise AirflowSkipException(f"the Airflow Connection {CONN_ID} is not set; nothing refreshed") from None
        try:
            client = ReportServiceClient.from_connection(conn, SETTINGS)
        except ValueError as exc:
            raise AirflowFailException(str(exc)) from None
        failed: list[ServiceError] = []
        for number, tenant in enumerate(SETTINGS.refresh_tenants, start=1):
            try:
                computed, stale = client.refresh_insights(tenant, get_current_context()["dag_run"].run_id)
                log.info("tenant %d: %d card(s), %d stale", number, computed, stale)
            except ServiceError as exc:
                log.error("tenant %d: %s", number, exc)
                failed.append(exc)
        if failed:
            if any(exc.retryable for exc in failed):
                raise failed[0]
            raise AirflowFailException(str(failed[0]))

    refresh_tenants()


insight_refresh()
