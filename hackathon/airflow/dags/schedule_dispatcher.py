"""Turns due report schedules into runs by calling the service's dispatch endpoint."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from airflow.sdk import dag, task

from report_service_client import post, request_info, retry_args, var


def dispatch_once() -> dict:
    body = {
        "RequestInfo": request_info("schedule-dispatcher-dag"),
        "dueBefore": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "limit": var("schedule_dispatcher_limit", 100),
    }
    result = post("/internal/schedules/_dispatch", body)
    counts = {key: len(result.get(key, [])) for key in ("dispatched", "ended", "suspended")}
    print(f"dispatched {counts['dispatched']} ended {counts['ended']} suspended {counts['suspended']}")
    return counts


@dag(
    dag_id="schedule_dispatcher",
    schedule=timedelta(seconds=var("schedule_dispatcher_interval_s", 300)),
    start_date=datetime(2026, 1, 1),
    catchup=False,
    is_paused_upon_creation=False,
    max_active_runs=1,
    default_args=retry_args(),
)
def schedule_dispatcher():
    @task
    def dispatch() -> dict:
        return dispatch_once()

    dispatch()


schedule_dispatcher()
