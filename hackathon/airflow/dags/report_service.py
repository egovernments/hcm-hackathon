"""Client for the report service's internal endpoints, shared by the report DAGs.

The report service does the work: it resolves scope, runs the query, writes and stores the
files, and keeps the run's state. Airflow only starts runs, waits on them and dispatches due
schedules (reporting/docs/DESIGN.md sections 5, 7 and 13). So the DAGs pass run ids and
timestamps, never report data.

This module imports nothing from Airflow, so it can be tested on its own.

The endpoint paths and bodies are a proposal until the OpenAPI contract
(reporting/openapi/report-service.yaml) defines them; the paths can be changed with
environment variables. See ../README.md, "Internal endpoints".
"""
from __future__ import annotations

import enum
import logging
import os
import re
import time
from collections.abc import Callable, Mapping
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from typing import Any

import requests

log = logging.getLogger("airflow.task")

RUN_STATUSES = ("QUEUED", "RUNNING", "COMPLETED", "FAILED", "CANCELLED")
STAGES = ("QUERYING", "WRITING", "PACKAGING", "UPLOADING", "SUMMARISING")

RUN_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$")
TENANT_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$")
# Characters Airflow accepts in a DAG run id.
WORKFLOW_RUN_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.~:+-]{0,249}$")
# Catalogue error codes only: never free text from a response.
ERROR_CODE_RE = re.compile(r"^[A-Z][A-Z0-9_]{0,63}$")

# Keys a run request may carry. Anything else is refused, so no report data reaches Airflow.
CONF_KEYS = ("runId", "tenantId", "triggeredAtMs", "expectedRows", "expectedSeconds")

RETRY_STATUSES = frozenset({408, 425, 429})

DISPATCH_LIMIT_MAX = 1000


# ---------------------------------------------------------------- settings

def _env_int(env: Mapping[str, str], name: str, default: int, minimum: int = 1) -> int:
    raw = env.get(name, "").strip()
    if not raw:
        return default
    try:
        value = int(raw)
    except ValueError:
        raise ValueError(f"{name} must be a whole number") from None
    if value < minimum:
        raise ValueError(f"{name} must be at least {minimum}")
    return value


def _env_path(env: Mapping[str, str], name: str, default: str) -> str:
    path = env.get(name, "").strip() or default
    if not path.startswith("/") or "://" in path or " " in path:
        raise ValueError(f"{name} must be a path that starts with /")
    return path


@dataclass(frozen=True)
class Settings:
    """Timeouts, retries and paths, from environment variables (names in ../.env.example)."""

    timeout_seconds: int = 30
    http_attempts: int = 3
    backoff_seconds: int = 2
    start_retries: int = 3
    poll_seconds: int = 30
    run_timeout_minutes: int = 120
    max_run_attempts: int = 3
    max_active_runs: int = 2
    dispatch_cron: str = "*/5 * * * *"
    dispatch_limit: int = 100
    execute_path: str = "/internal/reports/_execute"
    status_path: str = "/internal/reports/_status"
    dispatch_path: str = "/internal/schedules/_dispatch"
    refresh_path: str = "/internal/insights/_refresh"
    refresh_cron: str = "15 */6 * * *"
    refresh_timeout_seconds: int = 900
    refresh_tenants: tuple[str, ...] = ()

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> Settings:
        env = os.environ if env is None else env
        d = cls()
        cron = env.get("REPORT_DISPATCH_CRON", "").strip() or d.dispatch_cron
        if len(cron.split()) != 5 and not cron.startswith("@"):
            raise ValueError("REPORT_DISPATCH_CRON must be a cron expression with five fields")
        refresh_cron = env.get("REPORT_INSIGHT_CRON", "").strip() or d.refresh_cron
        if len(refresh_cron.split()) != 5 and not refresh_cron.startswith("@"):
            raise ValueError("REPORT_INSIGHT_CRON must be a cron expression with five fields")
        tenants = tuple(t.strip() for t in env.get("REPORT_INSIGHT_TENANTS", "").split(",") if t.strip())
        if not all(TENANT_ID_RE.match(t) for t in tenants):
            raise ValueError("REPORT_INSIGHT_TENANTS must be tenant ids separated by commas")
        dispatch_limit = _env_int(env, "REPORT_DISPATCH_LIMIT", d.dispatch_limit)
        if dispatch_limit > DISPATCH_LIMIT_MAX:
            raise ValueError(f"REPORT_DISPATCH_LIMIT must be at most {DISPATCH_LIMIT_MAX}")
        return cls(
            timeout_seconds=_env_int(env, "REPORT_SERVICE_TIMEOUT_SECONDS", d.timeout_seconds),
            http_attempts=_env_int(env, "REPORT_SERVICE_HTTP_ATTEMPTS", d.http_attempts),
            backoff_seconds=_env_int(env, "REPORT_SERVICE_BACKOFF_SECONDS", d.backoff_seconds, 0),
            start_retries=_env_int(env, "REPORT_START_RETRIES", d.start_retries, 0),
            poll_seconds=_env_int(env, "REPORT_RUN_POLL_SECONDS", d.poll_seconds),
            run_timeout_minutes=_env_int(env, "REPORT_RUN_TIMEOUT_MINUTES", d.run_timeout_minutes),
            max_run_attempts=_env_int(env, "REPORT_RUN_MAX_ATTEMPTS", d.max_run_attempts),
            max_active_runs=_env_int(env, "REPORT_GENERATE_MAX_ACTIVE_RUNS", d.max_active_runs),
            dispatch_cron=cron,
            dispatch_limit=dispatch_limit,
            execute_path=_env_path(env, "REPORT_SERVICE_EXECUTE_PATH", d.execute_path),
            status_path=_env_path(env, "REPORT_SERVICE_STATUS_PATH", d.status_path),
            dispatch_path=_env_path(env, "REPORT_SERVICE_DISPATCH_PATH", d.dispatch_path),
            refresh_path=_env_path(env, "REPORT_SERVICE_REFRESH_PATH", d.refresh_path),
            refresh_cron=refresh_cron,
            refresh_timeout_seconds=_env_int(env, "REPORT_INSIGHT_TIMEOUT_SECONDS", d.refresh_timeout_seconds),
            refresh_tenants=tenants,
        )


def base_url(host: str | None, scheme: str | None = None, port: int | None = None,
             base_path: str | None = None) -> str:
    """The service's base address from an Airflow Connection's parts.

    As in Airflow's HTTP hook, "schema" holds http or https and the host may already
    carry it. The default is https.
    """
    host = (host or "").strip().rstrip("/")
    if not host:
        raise ValueError("the report_service connection has no host")
    if "://" in host:
        url = host
    else:
        scheme = (scheme or "https").strip().lower()
        if scheme not in ("http", "https"):
            raise ValueError("the report_service connection's schema must be http or https")
        url = f"{scheme}://{host}" + (f":{int(port)}" if port else "")
    path = (base_path or "").strip().strip("/")
    return f"{url}/{path}" if path else url


# ---------------------------------------------------------------- errors and states

class ServiceError(Exception):
    """A call to the report service failed.

    The message names the call and the HTTP status or catalogue code, never the service
    address or the response body.
    """

    def __init__(self, message: str, *, status: int | None = None, code: str | None = None,
                 retryable: bool = False) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.retryable = retryable


class InvalidRequest(ValueError):
    """The run request in the DAG run's conf is not usable. Never retried."""


@dataclass(frozen=True)
class RunState:
    run_id: str
    status: str
    stage: str | None = None
    attempt: int | None = None
    failure_code: str | None = None
    retryable: bool = False

    @classmethod
    def from_response(cls, data: Any, run_id: str) -> RunState:
        run = data.get("run") if isinstance(data, Mapping) else None
        if not isinstance(run, Mapping):
            raise ServiceError("run status: response has no run")
        if run.get("id", run.get("runId")) != run_id:
            raise ServiceError("run status: response is for another run")
        status = run.get("status")
        if status not in RUN_STATUSES:
            raise ServiceError("run status: unknown status")
        stage = run.get("stage") if run.get("stage") in STAGES else None
        attempt = run.get("attempt")
        attempt = attempt if isinstance(attempt, int) and not isinstance(attempt, bool) else None
        code = run.get("failureCode")
        code = code if isinstance(code, str) and ERROR_CODE_RE.match(code) else None
        return cls(run_id=run_id, status=status, stage=stage, attempt=attempt,
                   failure_code=code, retryable=run.get("retryable") is True)


class Next(enum.Enum):
    """What the wait step does after reading the run's state."""

    WAIT = "wait"
    DONE = "done"
    CANCELLED = "cancelled"
    RESUBMIT = "resubmit"
    FAILED = "failed"


def next_step(state: RunState, max_attempts: int) -> Next:
    """QUEUED and RUNNING wait; a retryable failure is started again while attempts remain.

    Without an attempt number from the service a failure is final, so a run can never loop.
    """
    if state.status in ("QUEUED", "RUNNING"):
        return Next.WAIT
    if state.status == "COMPLETED":
        return Next.DONE
    if state.status == "CANCELLED":
        return Next.CANCELLED
    if state.retryable and state.attempt is not None and state.attempt < max_attempts:
        return Next.RESUBMIT
    return Next.FAILED


@dataclass(frozen=True)
class RunRequest:
    """The conf report_generate is triggered with."""

    runId: str
    tenantId: str | None = None
    triggeredAtMs: int | None = None
    expectedRows: int | None = None
    expectedSeconds: int | None = None

    def as_dict(self) -> dict[str, Any]:
        return {k: v for k, v in asdict(self).items() if v is not None}


def _optional_count(conf: Mapping[str, Any], key: str) -> int | None:
    value = conf.get(key)
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise InvalidRequest(f"{key} must be a whole number of at least 0")
    return value


def parse_request(conf: Mapping[str, Any] | None) -> RunRequest:
    """Check the conf: a run id, optionally the tenant, the trigger time and the estimate.

    Errors name the key, never its value.
    """
    conf = conf or {}
    if not isinstance(conf, Mapping):
        raise InvalidRequest("conf must be an object")
    unknown = sorted(k for k in conf if k not in CONF_KEYS)
    if unknown:
        raise InvalidRequest(f"unexpected keys: {', '.join(unknown)}")
    run_id = conf.get("runId")
    if not isinstance(run_id, str) or not RUN_ID_RE.match(run_id):
        raise InvalidRequest("runId is missing or has characters that are not allowed")
    tenant = conf.get("tenantId")
    if tenant is not None and (not isinstance(tenant, str) or not TENANT_ID_RE.match(tenant)):
        raise InvalidRequest("tenantId has characters that are not allowed")
    return RunRequest(
        runId=run_id,
        tenantId=tenant,
        triggeredAtMs=_optional_count(conf, "triggeredAtMs"),
        expectedRows=_optional_count(conf, "expectedRows"),
        expectedSeconds=_optional_count(conf, "expectedSeconds"),
    )


def now_ms() -> int:
    return int(time.time() * 1000)


def seconds_since(triggered_at_ms: int | None, at_ms: int | None = None) -> float | None:
    """Seconds from the trigger to now: the same "stamp once, carry through" timing as the
    custom reports' status events, so each log line shows how far into the run it is."""
    if triggered_at_ms is None:
        return None
    return round(((now_ms() if at_ms is None else at_ms) - triggered_at_ms) / 1000, 1)


def trigger_plan(dispatched: Any, at_ms: int | None = None) -> list[dict[str, Any]]:
    """One report_generate trigger per dispatched run, for TriggerDagRunOperator.expand_kwargs.

    The DAG run id is report__<runId>, so a run that was triggered already is skipped; that
    is why runs the service reports with created false are triggered too. Malformed entries
    are skipped and logged by position only.
    """
    if not isinstance(dispatched, list):
        raise ServiceError("dispatch: response has no dispatched list")
    at_ms = now_ms() if at_ms is None else at_ms
    plan: list[dict[str, Any]] = []
    seen: set[str] = set()
    for i, item in enumerate(dispatched):
        if not isinstance(item, Mapping):
            log.warning("dispatched item %d is not an object; skipped", i)
            continue
        run_id = item.get("runId")
        if not isinstance(run_id, str) or not RUN_ID_RE.match(run_id):
            log.warning("dispatched item %d has no usable runId; skipped", i)
            continue
        tenant = item.get("tenantId")
        if not isinstance(tenant, str) or not TENANT_ID_RE.match(tenant):
            log.warning("dispatched item %d has no usable tenantId; skipped", i)
            continue
        workflow_run_id = f"report__{run_id}"
        if workflow_run_id in seen:
            continue
        seen.add(workflow_run_id)
        conf = {"runId": run_id, "tenantId": tenant, "triggeredAtMs": at_ms}
        plan.append({"trigger_run_id": workflow_run_id, "conf": conf})
    return plan


# ---------------------------------------------------------------- client

def _error_code(response: requests.Response) -> str | None:
    try:
        errors = response.json().get("Errors")
        code = errors[0].get("code")
    except (ValueError, AttributeError, IndexError, KeyError, TypeError):
        return None
    return code if isinstance(code, str) and ERROR_CODE_RE.match(code) else None


def _ids(run_id: str, tenant_id: str | None) -> dict[str, str]:
    return {"runId": run_id, **({"tenantId": tenant_id} if tenant_id else {})}


class ReportServiceClient:
    """POST calls with RequestInfo to the internal endpoints, with retries and backoff.

    Retries timeouts, lost connections, 5xx and 408/425/429. Any other 4xx fails at once.
    """

    def __init__(self, base: str, token: str | None, settings: Settings, *,
                 session: requests.Session | None = None,
                 sleep: Callable[[float], None] = time.sleep) -> None:
        if not base.startswith(("http://", "https://")):
            raise ValueError("the report service address must start with http:// or https://")
        if not token:
            raise ValueError("the report_service connection has no password (the service credential)")
        self._base = base.rstrip("/")
        self._token = token
        self._settings = settings
        self._session = session or requests.Session()
        self._sleep = sleep

    @classmethod
    def from_connection(cls, conn: Any, settings: Settings) -> ReportServiceClient:
        """From an Airflow Connection: host, schema (http or https), port, password (the
        service credential) and extra {"base_path": ...}."""
        extra = getattr(conn, "extra_dejson", None) or {}
        url = base_url(conn.host, conn.schema, conn.port, extra.get("base_path"))
        return cls(url, conn.password, settings)

    def _post(self, call: str, path: str, body: Mapping[str, Any], correlation_id: str,
              timeout: int | None = None) -> Any:
        payload = {
            "RequestInfo": {"apiId": "airflow", "ver": "1.0", "ts": now_ms(), "msgId": correlation_id},
            **body,
        }
        headers = {
            "Authorization": f"Bearer {self._token}",
            "X-Correlation-Id": correlation_id,
        }
        attempts = self._settings.http_attempts
        timeout = timeout or self._settings.timeout_seconds
        last: ServiceError | None = None
        for attempt in range(1, attempts + 1):
            error: ServiceError | None = None
            try:
                response = self._session.post(self._base + path, json=payload, headers=headers,
                                              timeout=timeout)
            except requests.Timeout:
                error = ServiceError(f"{call}: no answer within {timeout} s", retryable=True)
            except requests.RequestException:
                error = ServiceError(f"{call}: connection failed", retryable=True)
            else:
                status = response.status_code
                if 200 <= status < 300:
                    if not response.content:
                        return {}
                    try:
                        return response.json()
                    except ValueError:
                        raise ServiceError(f"{call}: response is not JSON", status=status) from None
                code = _error_code(response)
                retryable = status >= 500 or status in RETRY_STATUSES
                error = ServiceError(f"{call}: HTTP {status}" + (f" {code}" if code else ""),
                                     status=status, code=code, retryable=retryable)
                if not retryable:
                    raise error
            last = error
            if attempt < attempts:
                delay = self._settings.backoff_seconds * 2 ** (attempt - 1)
                log.warning("%s (attempt %d of %d); trying again in %d s", error, attempt, attempts, delay)
                self._sleep(delay)
        assert last is not None
        raise last

    def execute(self, run_id: str, workflow_run_id: str, tenant_id: str | None = None) -> bool:
        """Ask the service to start the run, or start it again after a retryable failure.

        Repeating the call for the same run is safe. Returns False on 409: the run cannot
        start any more (cancelled or finished), and the wait step reads its final state.
        """
        try:
            self._post("start run", self._settings.execute_path,
                       {**_ids(run_id, tenant_id), "workflowRunId": workflow_run_id}, workflow_run_id)
        except ServiceError as exc:
            if exc.status == 409:
                return False
            raise
        return True

    def status(self, run_id: str, correlation_id: str, tenant_id: str | None = None) -> RunState:
        data = self._post("run status", self._settings.status_path, _ids(run_id, tenant_id), correlation_id)
        return RunState.from_response(data, run_id)

    def dispatch(self, due_before: datetime, limit: int, correlation_id: str) -> list[Any]:
        """Due schedules become runs in the service, one per schedule and due time, so
        repeating the call creates nothing new. Returns the dispatched items; schedules
        the service ended or suspended are only counted in the log."""
        if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= DISPATCH_LIMIT_MAX:
            raise ValueError(f"dispatch limit must be between 1 and {DISPATCH_LIMIT_MAX}")
        due_before_utc = datetime.fromtimestamp(due_before.timestamp(), tz=timezone.utc)
        data = self._post("dispatch", self._settings.dispatch_path,
                          {"dueBefore": due_before_utc.isoformat(timespec="seconds").replace("+00:00", "Z"),
                           "limit": limit},
                          correlation_id)
        lists = {key: data.get(key) if isinstance(data, Mapping) else None
                 for key in ("dispatched", "ended", "suspended")}
        for key, value in lists.items():
            if not isinstance(value, list):
                raise ServiceError(f"dispatch: response has no {key} list")
        log.info("dispatch: %d dispatched, %d ended, %d suspended",
                 len(lists["dispatched"]), len(lists["ended"]), len(lists["suspended"]))
        return lists["dispatched"]

    def refresh_insights(self, tenant_id: str, correlation_id: str) -> tuple[int, int]:
        """Recompute the insight cards of a tenant's campaigns and check its alerts. Safe to repeat.
        Returns how many cards were written and how many of them are stale."""
        data = self._post("refresh insights", self._settings.refresh_path, {"tenantId": tenant_id}, correlation_id,
                          self._settings.refresh_timeout_seconds)
        counts = [data.get(key) if isinstance(data, Mapping) else None for key in ("computed", "stale")]
        if any(isinstance(n, bool) or not isinstance(n, int) for n in counts):
            raise ServiceError("refresh insights: response has no counts")
        return counts[0], counts[1]
