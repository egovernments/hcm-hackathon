"""Runs one report: calls the service's execute endpoint and waits until the run is terminal."""
from __future__ import annotations

import re
from datetime import datetime

from airflow.exceptions import AirflowFailException
from airflow.sdk import dag, task
from airflow.sensors.base import PokeReturnValue

from report_service_client import post, request_info, retry_args, var

RUN_ID = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
TENANT_ID = re.compile(r"^[a-z][a-z0-9.]{0,63}$")
TERMINAL = {"COMPLETED", "FAILED", "CANCELLED"}


def validate(conf: dict | None) -> tuple[str, str]:
    conf = conf or {}
    run_id, tenant_id = conf.get("runId"), conf.get("tenantId")
    if not isinstance(run_id, str) or not RUN_ID.fullmatch(run_id):
        raise AirflowFailException("conf.runId must be a uuid")
    if not isinstance(tenant_id, str) or not TENANT_ID.fullmatch(tenant_id):
        raise AirflowFailException("conf.tenantId must be a short tenant id")
    return run_id, tenant_id


def execute_once(conf: dict | None, workflow_run_id: str) -> str:
    run_id, tenant_id = validate(conf)
    body = {
        "RequestInfo": request_info("report-generate-dag"),
        "tenantId": tenant_id,
        "runId": run_id,
        "workflowRunId": workflow_run_id,
    }
    status = post("/internal/runs/_execute", body)["run"]["status"]
    print(f"run {run_id} status {status}")
    if status == "FAILED":
        raise AirflowFailException(f"run {run_id} failed")
    return status


def poke(conf: dict | None, workflow_run_id: str) -> PokeReturnValue:
    return PokeReturnValue(is_done=execute_once(conf, workflow_run_id) in TERMINAL)


@dag(
    dag_id="report_generate",
    schedule=None,
    start_date=datetime(2026, 1, 1),
    catchup=False,
    is_paused_upon_creation=False,
    max_active_runs=var("report_generate_max_active_runs", 4),
    default_args=retry_args(),
)
def report_generate():
    @task.sensor(
        mode="reschedule",
        poke_interval=var("report_generate_poll_interval_s", 15),
        timeout=var("report_generate_timeout_s", 7200),
        silent_fail=False,
    )
    def execute_and_wait(**context) -> PokeReturnValue:
        return poke(context["dag_run"].conf, context["dag_run"].run_id)

    execute_and_wait()


report_generate()
