"""schedule_dispatcher: turn due report schedules into report runs.

Runs on REPORT_DISPATCH_CRON (every 5 minutes by default).

1. fetch_due_runs           sends the service dueBefore, the end of this DAG run's interval
                            in UTC. The service turns each schedule due before then into one
                            run, unique per schedule and due time, and answers with the
                            dispatched runs and the schedules it ended or suspended
                            (reporting/docs/DESIGN.md sections 5 and 13). Safe to repeat.
2. trigger_report_generate  triggers report_generate once per dispatched run, including runs
                            that already existed. The DAG run id is report__<runId>, so a run
                            that was triggered already is skipped.

Without the Airflow Connection report_service, the DAG skips instead of failing, so a deploy
before the service exists stays quiet.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

from airflow.exceptions import AirflowFailException, AirflowNotFoundException, AirflowSkipException
from airflow.providers.standard.operators.trigger_dagrun import TriggerDagRunOperator
from airflow.sdk import Connection, dag, get_current_context, task

from report_service import ReportServiceClient, ServiceError, Settings, now_ms, trigger_plan

log = logging.getLogger("airflow.task")

CONN_ID = "report_service"
SETTINGS = Settings.from_env()


@dag(
    dag_id="schedule_dispatcher",
    description="Turn due report schedules into report_generate runs",
    schedule=SETTINGS.dispatch_cron,
    start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
    catchup=False,
    max_active_runs=1,
    # The sandbox forgets paused flags on every restart.
    is_paused_upon_creation=False,
    dagrun_timeout=timedelta(minutes=10),
    default_args={"owner": "unifyhack", "retries": 2, "retry_delay": timedelta(minutes=1)},
    tags=["unifyhack", "reporting"],
    doc_md=__doc__,
)
def schedule_dispatcher():

    @task(task_id="fetch_due_runs")
    def fetch_due_runs() -> list[dict]:
        context = get_current_context()
        try:
            conn = Connection.get(CONN_ID)
        except AirflowNotFoundException:
            raise AirflowSkipException(f"the Airflow Connection {CONN_ID} is not set; nothing dispatched") from None
        try:
            client = ReportServiceClient.from_connection(conn, SETTINGS)
        except ValueError as exc:
            raise AirflowFailException(str(exc)) from None

        # The service takes times strictly before dueBefore, so the interval end would miss a schedule due exactly then.
        due_before = datetime.now(timezone.utc)
        try:
            dispatched = client.dispatch(due_before, SETTINGS.dispatch_limit, context["dag_run"].run_id)
        except ServiceError as exc:
            if exc.retryable:
                raise  # Airflow retries this task
            raise AirflowFailException(str(exc)) from None
        plan = trigger_plan(dispatched, now_ms())
        log.info("%d dispatched run(s) from the service, %d to trigger", len(dispatched), len(plan))
        return plan

    TriggerDagRunOperator.partial(
        task_id="trigger_report_generate",
        trigger_dag_id="report_generate",
        wait_for_completion=False,
        skip_when_already_exists=True,
    ).expand_kwargs(fetch_due_runs())


schedule_dispatcher()
