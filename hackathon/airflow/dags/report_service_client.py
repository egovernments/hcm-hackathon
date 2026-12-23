"""Authenticated calls to the report service's internal endpoints, configured from Airflow only."""
from __future__ import annotations

import os
import uuid
from datetime import timedelta

import requests
from airflow.exceptions import AirflowFailException
from airflow.hooks.base import BaseHook

CONN_ID = "report_service_internal"


def var(name: str, default, cast=int):
    return cast(os.environ.get(f"AIRFLOW_VAR_{name.upper()}", default))


def request_info(api_id: str) -> dict:
    return {"apiId": api_id, "ver": "1.0", "msgId": uuid.uuid4().hex}


def post(path: str, body: dict) -> dict:
    conn = BaseHook.get_connection(CONN_ID)
    base_path = conn.extra_dejson.get("base_path", "")
    url = f"{conn.schema or 'https'}://{conn.host}:{conn.port}{base_path}{path}"
    timeout = (var("report_service_connect_timeout_s", 5), var("report_service_read_timeout_s", 60))
    try:
        response = requests.post(
            url,
            json=body,
            headers={"Authorization": f"Bearer {conn.password}"},
            timeout=timeout,
        )
    except requests.RequestException as error:
        raise RuntimeError(f"report service unreachable: {type(error).__name__}") from None
    if response.status_code >= 500:
        raise RuntimeError(f"report service answered {response.status_code}")
    if response.status_code >= 400:
        raise AirflowFailException(f"report service refused the call: {response.status_code}")
    return response.json()


def retry_args() -> dict:
    return {
        "retries": var("report_service_retries", 5),
        "retry_delay": timedelta(seconds=var("report_service_retry_delay_s", 30)),
        "retry_exponential_backoff": True,
        "max_retry_delay": timedelta(seconds=var("report_service_max_retry_delay_s", 600)),
    }
