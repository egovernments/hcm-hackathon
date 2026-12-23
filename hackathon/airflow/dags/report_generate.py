"""report_generate: start one report run in the report service and wait until it ends.

Triggered with the conf {"runId": ..., "tenantId": ..., "triggeredAtMs": ...} by the report
service (reports/_create) or by schedule_dispatcher. The DAG run id is the run's
workflow run id, so the service can read this run's state back from Airflow.

1. check_request  checks the conf. A bad request fails at once, with no retry.
2. start_run      asks the service to start the run. Safe to repeat for the same run, so
                  an unreachable service is retried with backoff.
3. wait_for_run   reads the run's status until it ends, giving back its worker slot
                  between checks. COMPLETED ends the DAG run, CANCELLED skips, FAILED
                  fails, and a retryable failure is started again while attempts remain.

The service holds the run, its files and its status. Airflow holds no report data.
Settings: ../.env.example. Endpoints: ../README.md.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

from airflow.exceptions import AirflowFailException, AirflowNotFoundException, AirflowSkipException
from airflow.sdk import Connection, PokeReturnValue, dag, get_current_context, task

from report_service import (
    InvalidRequest,
    Next,
    ReportServiceClient,
    ServiceError,
    Settings,
    next_step,
    parse_request,
    seconds_since,
)

log = logging.getLogger("airflow.task")

CONN_ID = "report_service"
SETTINGS = Settings.from_env()


def _client() -> ReportServiceClient:
    try:
        conn = Connection.get(CONN_ID)
    except AirflowNotFoundException:
        raise AirflowFailException(f"the Airflow Connection {CONN_ID} is not set") from None
    try:
        return ReportServiceClient.from_connection(conn, SETTINGS)
    except ValueError as exc:
        raise AirflowFailException(str(exc)) from None


def _elapsed(req: dict) -> str:
    since = seconds_since(req.get("triggeredAtMs"))
    return f" (+{since:.0f} s since trigger)" if since is not None else ""


@dag(
    dag_id="report_generate",
    description="Start one report run in the report service and wait until it ends",
    schedule=None,
    start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
    catchup=False,
    max_active_runs=SETTINGS.max_active_runs,
    # The sandbox forgets paused flags on every restart; this DAG only runs when triggered.
    is_paused_upon_creation=False,
    default_args={"owner": "unifyhack", "retries": 0},
    tags=["unifyhack", "reporting"],
    doc_md=__doc__,
)
def report_generate():

    @task(task_id="check_request")
    def check_request() -> dict:
        context = get_current_context()
        try:
            req = parse_request(context["dag_run"].conf)
        except InvalidRequest as exc:
            raise AirflowFailException(f"invalid run request: {exc}") from None
        estimate = ""
        if req.expectedRows is not None:
            estimate += f", about {req.expectedRows} rows"
        if req.expectedSeconds is not None:
            estimate += f", about {req.expectedSeconds} s"
        log.info("run %s, tenant %s%s%s", req.runId, req.tenantId or "-", estimate, _elapsed(req.as_dict()))
        return req.as_dict()

    @task(
        task_id="start_run",
        retries=SETTINGS.start_retries,
        retry_delay=timedelta(minutes=1),
        retry_exponential_backoff=True,
        max_retry_delay=timedelta(minutes=10),
    )
    def start_run(req: dict) -> None:
        workflow_run_id = get_current_context()["dag_run"].run_id
        try:
            started = _client().execute(req["runId"], workflow_run_id, req.get("tenantId"))
        except ServiceError as exc:
            if exc.retryable:
                raise  # Airflow retries this task with backoff
            raise AirflowFailException(str(exc)) from None
        if started:
            log.info("run %s started%s", req["runId"], _elapsed(req))
        else:
            log.info("run %s cannot start any more; reading its final state", req["runId"])

    @task.sensor(
        task_id="wait_for_run",
        poke_interval=SETTINGS.poll_seconds,
        timeout=SETTINGS.run_timeout_minutes * 60,
        mode="reschedule",
    )
    def wait_for_run(req: dict) -> PokeReturnValue:
        workflow_run_id = get_current_context()["dag_run"].run_id
        client = _client()
        run_id = req["runId"]
        try:
            state = client.status(run_id, workflow_run_id, req.get("tenantId"))
        except ServiceError as exc:
            if exc.retryable:
                log.warning("%s; asking again in %d s", exc, SETTINGS.poll_seconds)
                return PokeReturnValue(is_done=False)
            raise AirflowFailException(str(exc)) from None

        log.info("run %s: %s%s, attempt %s%s", run_id, state.status,
                 f" / {state.stage}" if state.stage else "", state.attempt or "-", _elapsed(req))
        step = next_step(state, SETTINGS.max_run_attempts)
        if step is Next.WAIT:
            return PokeReturnValue(is_done=False)
        if step is Next.DONE:
            return PokeReturnValue(is_done=True, xcom_value={"runId": run_id, "status": state.status})
        if step is Next.CANCELLED:
            raise AirflowSkipException(f"run {run_id} was cancelled")
        if step is Next.RESUBMIT:
            log.warning("run %s failed with %s, which can be retried; starting attempt %d of %d",
                        run_id, state.failure_code or "no code", state.attempt + 1, SETTINGS.max_run_attempts)
            try:
                client.execute(run_id, workflow_run_id, req.get("tenantId"))
            except ServiceError as exc:
                if not exc.retryable:
                    raise AirflowFailException(str(exc)) from None
                log.warning("%s; trying again at the next check", exc)
            return PokeReturnValue(is_done=False)
        raise AirflowFailException(f"run {run_id} failed: {state.failure_code or 'no failure code'}")

    req = check_request()
    start_run(req) >> wait_for_run(req)


report_generate()
