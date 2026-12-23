"""Client and rules of dags/report_service.py. No Airflow needed."""
import socket

import pytest

from report_service import (
    InvalidRequest,
    Next,
    ReportServiceClient,
    RunState,
    ServiceError,
    Settings,
    base_url,
    next_step,
    parse_request,
    seconds_since,
    trigger_plan,
)
from stub_service import run

S = Settings()
EXEC, STATUS, DISPATCH = S.execute_path, S.status_path, S.dispatch_path


def client(stub, sleeps=None, **settings):
    return ReportServiceClient(stub.base, "test-token", Settings(**settings),
                               sleep=(sleeps.append if sleeps is not None else lambda s: None))


# ---------------------------------------------------------------- settings

def test_settings_defaults_and_overrides():
    assert Settings.from_env({}) == Settings()
    s = Settings.from_env({"REPORT_RUN_POLL_SECONDS": "5", "REPORT_DISPATCH_CRON": "*/2 * * * *",
                           "REPORT_SERVICE_STATUS_PATH": "/report-service/internal/reports/_get"})
    assert (s.poll_seconds, s.dispatch_cron, s.status_path) == (5, "*/2 * * * *", "/report-service/internal/reports/_get")


@pytest.mark.parametrize("env, message", [
    ({"REPORT_RUN_POLL_SECONDS": "ten"}, "REPORT_RUN_POLL_SECONDS must be a whole number"),
    ({"REPORT_RUN_POLL_SECONDS": "0"}, "REPORT_RUN_POLL_SECONDS must be at least 1"),
    ({"REPORT_SERVICE_EXECUTE_PATH": "https://elsewhere/x"}, "REPORT_SERVICE_EXECUTE_PATH must be a path"),
    ({"REPORT_DISPATCH_CRON": "every five minutes"}, "REPORT_DISPATCH_CRON must be a cron expression"),
    ({"REPORT_DISPATCH_LIMIT": "1001"}, "REPORT_DISPATCH_LIMIT must be at most 1000"),
    ({"REPORT_DISPATCH_LIMIT": "0"}, "REPORT_DISPATCH_LIMIT must be at least 1"),
])
def test_settings_refuse_bad_values(env, message):
    with pytest.raises(ValueError, match=message):
        Settings.from_env(env)


@pytest.mark.parametrize("parts, expected", [
    (("svc.local", None, None, None), "https://svc.local"),
    (("svc.local", "http", 8080, "/report-service/"), "http://svc.local:8080/report-service"),
    (("https://svc.local/", None, 9999, "api"), "https://svc.local/api"),
])
def test_base_url(parts, expected):
    assert base_url(*parts) == expected


def test_base_url_needs_host_and_web_scheme():
    with pytest.raises(ValueError, match="no host"):
        base_url("", "https")
    with pytest.raises(ValueError, match="http or https"):
        base_url("svc.local", "ftp")


def test_client_needs_credential():
    with pytest.raises(ValueError, match="no password"):
        ReportServiceClient("https://svc.local", "", S)


# ---------------------------------------------------------------- calls

def test_execute_sends_credential_request_info_and_ids(stub):
    stub.script(EXEC, (202, {"ResponseInfo": {}}))
    assert client(stub).execute("RUN-1", "report__RUN-1") is True
    path, headers, body = stub.requests[0]
    assert path == EXEC
    assert headers["Authorization"] == "Bearer test-token"
    assert headers["X-Correlation-Id"] == "report__RUN-1"
    assert body["runId"] == "RUN-1" and body["workflowRunId"] == "report__RUN-1"
    assert body["RequestInfo"]["msgId"] == "report__RUN-1" and body["RequestInfo"]["apiId"] == "airflow"


def test_execute_409_means_run_cannot_start(stub):
    stub.script(EXEC, (409, {"Errors": [{"code": "RUN_NOT_EXECUTABLE"}]}))
    assert client(stub).execute("RUN-1", "report__RUN-1") is False
    assert len(stub.calls(EXEC)) == 1


def test_retries_server_errors_with_backoff(stub):
    stub.script(EXEC, (503, {}), (502, {}), (202, {}))
    sleeps = []
    assert client(stub, sleeps, http_attempts=3, backoff_seconds=2).execute("RUN-1", "w") is True
    assert sleeps == [2, 4]
    assert len(stub.calls(EXEC)) == 3


def test_gives_up_after_attempts_and_marks_retryable(stub):
    stub.script(STATUS, (429, {}))
    with pytest.raises(ServiceError) as err:
        client(stub, http_attempts=2).status("RUN-1", "w")
    assert err.value.retryable and err.value.status == 429
    assert len(stub.calls(STATUS)) == 2


def test_client_error_is_not_retried_and_keeps_only_the_code(stub):
    stub.script(EXEC, (400, {"Errors": [{"code": "INVALID_RUN", "message": "secret detail from host 10.0.0.1"}]}))
    with pytest.raises(ServiceError) as err:
        client(stub).execute("RUN-1", "w")
    assert not err.value.retryable and err.value.code == "INVALID_RUN"
    assert str(err.value) == "start run: HTTP 400 INVALID_RUN"
    assert len(stub.calls(EXEC)) == 1


def test_free_text_error_code_is_dropped(stub):
    stub.script(EXEC, (403, {"Errors": [{"code": "not a code; see http://x"}]}))
    with pytest.raises(ServiceError) as err:
        client(stub).execute("RUN-1", "w")
    assert err.value.code is None and str(err.value) == "start run: HTTP 403"


def test_timeout_is_retryable_and_hides_the_address(stub):
    stub.script(STATUS, (200, run("RUN-1", "RUNNING"), 2.5))
    with pytest.raises(ServiceError) as err:
        client(stub, http_attempts=1, timeout_seconds=1).status("RUN-1", "w")
    assert err.value.retryable and "no answer within 1 s" in str(err.value)
    assert "127.0.0.1" not in str(err.value) and err.value.__cause__ is None


def test_connection_refused_is_retryable_and_hides_the_address():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    c = ReportServiceClient(f"http://127.0.0.1:{port}", "t", Settings(http_attempts=2), sleep=lambda s: None)
    with pytest.raises(ServiceError) as err:
        c.status("RUN-1", "w")
    assert err.value.retryable and str(err.value) == "run status: connection failed"
    assert err.value.__context__ is None and err.value.__cause__ is None


def test_non_json_success_is_an_error(stub):
    stub.script(STATUS, (200, b"<html>"))
    with pytest.raises(ServiceError, match="not JSON"):
        client(stub).status("RUN-1", "w")


def test_status_is_parsed(stub):
    stub.script(STATUS, (200, run("RUN-1", "FAILED", "UPLOADING", 2, "FILESTORE_UPLOAD_FAILED", True)))
    state = client(stub).status("RUN-1", "w")
    assert state == RunState("RUN-1", "FAILED", "UPLOADING", 2, "FILESTORE_UPLOAD_FAILED", True)


@pytest.mark.parametrize("answer, message", [
    ({"run": {"runId": "RUN-2", "status": "RUNNING"}}, "another run"),
    ({"run": {"runId": "RUN-1", "status": "DONE"}}, "unknown status"),
    ({"ResponseInfo": {}}, "has no run"),
])
def test_status_refuses_unexpected_answers(stub, answer, message):
    stub.script(STATUS, (200, answer))
    with pytest.raises(ServiceError, match=message):
        client(stub).status("RUN-1", "w")


def test_contract_shape_sends_the_tenant_and_reads_the_run_id(stub):
    stub.script(STATUS, (200, {"run": {"id": "RUN-1", "status": "COMPLETED"}}))
    assert client(stub).status("RUN-1", "w", "xx").status == "COMPLETED"
    assert stub.calls(STATUS)[0]["tenantId"] == "xx"


def test_status_drops_unknown_stage_and_bad_fields():
    state = RunState.from_response({"run": {"runId": "R", "status": "RUNNING", "stage": "MINING",
                                            "attempt": True, "failureCode": "lower case"}}, "R")
    assert (state.stage, state.attempt, state.failure_code, state.retryable) == (None, None, None, False)


RUN_A = "0b6f1e2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b"
RUN_B = "1c7a2f3b-4d5e-4f6a-9b0c-1d2e3f4a5b6c"
SCHEDULE_A = "2d8b3a4c-5e6f-4a7b-8c1d-2e3f4a5b6c7d"
SCHEDULE_B = "3e9c4b5d-6f7a-4b8c-9d2e-3f4a5b6c7d8e"


def dispatched(run_id, tenant="tenant-a", created=True, schedule_id=SCHEDULE_A):
    return {"scheduleId": schedule_id, "dueAt": "2026-12-23T04:30:00Z", "runId": run_id,
            "created": created, "tenantId": tenant}


def test_dispatch_sends_due_before_in_utc_and_limit(stub):
    from datetime import datetime, timedelta, timezone
    item = dispatched(RUN_A)
    stub.script(DISPATCH, (200, {"dispatched": [item], "ended": [SCHEDULE_B], "suspended": []}))
    ist = timezone(timedelta(hours=5, minutes=30))
    assert client(stub).dispatch(datetime(2026, 12, 23, 10, 0, tzinfo=ist), 100, "dispatch-1") == [item]
    body = stub.calls(DISPATCH)[0]
    assert body["dueBefore"] == "2026-12-23T04:30:00Z" and body["limit"] == 100
    assert "asOf" not in body and body["RequestInfo"]["msgId"] == "dispatch-1"


def test_dispatch_accepts_ended_and_suspended_only(stub):
    from datetime import datetime, timezone
    stub.script(DISPATCH, (200, {"dispatched": [], "ended": [SCHEDULE_A], "suspended": [SCHEDULE_B]}))
    assert client(stub).dispatch(datetime.now(timezone.utc), 1, "d") == []


@pytest.mark.parametrize("answer, missing", [
    ({"dispatched": "RUN", "ended": [], "suspended": []}, "dispatched"),
    ({"runs": [{"runId": RUN_A}]}, "dispatched"),
    ({"dispatched": [], "ended": None, "suspended": []}, "ended"),
    ({"dispatched": [], "ended": []}, "suspended"),
    ([], "dispatched"),
])
def test_dispatch_needs_three_lists(stub, answer, missing):
    from datetime import datetime, timezone
    stub.script(DISPATCH, (200, answer))
    with pytest.raises(ServiceError, match=f"no {missing} list") as err:
        client(stub).dispatch(datetime.now(timezone.utc), 10, "d")
    assert RUN_A not in str(err.value)


@pytest.mark.parametrize("limit", [0, 1001, True, "100"])
def test_dispatch_refuses_limit_outside_contract(stub, limit):
    from datetime import datetime, timezone
    with pytest.raises(ValueError, match="between 1 and 1000"):
        client(stub).dispatch(datetime.now(timezone.utc), limit, "d")
    assert stub.calls(DISPATCH) == []


# ---------------------------------------------------------------- rules

@pytest.mark.parametrize("state, expected", [
    (RunState("R", "QUEUED"), Next.WAIT),
    (RunState("R", "RUNNING", "WRITING", 1), Next.WAIT),
    (RunState("R", "COMPLETED", attempt=1), Next.DONE),
    (RunState("R", "CANCELLED"), Next.CANCELLED),
    (RunState("R", "FAILED", attempt=1, failure_code="ANALYTICS_BUSY", retryable=True), Next.RESUBMIT),
    (RunState("R", "FAILED", attempt=3, retryable=True), Next.FAILED),
    (RunState("R", "FAILED", attempt=None, retryable=True), Next.FAILED),
    (RunState("R", "FAILED", attempt=1, retryable=False), Next.FAILED),
])
def test_next_step(state, expected):
    assert next_step(state, max_attempts=3) is expected


def test_parse_request_keeps_only_ids_times_and_estimates():
    req = parse_request({"runId": "RUN-1", "tenantId": "xx", "triggeredAtMs": 1000, "expectedRows": 5})
    assert req.as_dict() == {"runId": "RUN-1", "tenantId": "xx", "triggeredAtMs": 1000, "expectedRows": 5}


@pytest.mark.parametrize("conf, message", [
    (None, "runId is missing"),
    ({"runId": "bad id; drop"}, "runId is missing or has characters"),
    ({"runId": "R", "tenantId": "x/y"}, "tenantId has characters"),
    ({"runId": "R", "triggeredAtMs": "soon"}, "triggeredAtMs must be a whole number"),
    ({"runId": "R", "expectedRows": True}, "expectedRows must be a whole number"),
    ({"runId": "R", "childName": "A Person", "rows": [1]}, "unexpected keys: childName, rows"),
])
def test_parse_request_refuses(conf, message):
    with pytest.raises(InvalidRequest, match=message) as err:
        parse_request(conf)
    assert "A Person" not in str(err.value)


def test_trigger_plan():
    items = [
        dispatched(RUN_A),
        dispatched(RUN_A, schedule_id=SCHEDULE_B),            # same run again: once only
        dispatched(RUN_B, tenant="tenant-b", created=False),  # existed already: still triggered
        dispatched("bad id"), "not an object",
        dispatched("4fad5c6e-7a8b-4c9d-8e3f-4a5b6c7d8e9f", tenant="../x"),
        {"runId": "5abe6d7f-8b9c-4dae-9f4a-5b6c7d8e9fa0"},   # no tenantId
        {**dispatched("6bcf7e8a-9cad-4ebf-8a5b-6c7d8e9fa0b1"), "workflowRunId": "x"},
    ]
    assert trigger_plan(items, at_ms=99) == [
        {"trigger_run_id": f"report__{RUN_A}", "conf": {"runId": RUN_A, "tenantId": "tenant-a", "triggeredAtMs": 99}},
        {"trigger_run_id": f"report__{RUN_B}", "conf": {"runId": RUN_B, "tenantId": "tenant-b", "triggeredAtMs": 99}},
        {"trigger_run_id": "report__6bcf7e8a-9cad-4ebf-8a5b-6c7d8e9fa0b1",
         "conf": {"runId": "6bcf7e8a-9cad-4ebf-8a5b-6c7d8e9fa0b1", "tenantId": "tenant-a", "triggeredAtMs": 99}},
    ]
    assert trigger_plan([]) == []


def test_trigger_plan_needs_a_list():
    with pytest.raises(ServiceError, match="no dispatched list"):
        trigger_plan({"runId": RUN_A})


def test_trigger_plan_logs_positions_only(caplog):
    trigger_plan([dispatched("bad id; drop", tenant="tenant-secret")], at_ms=1)
    assert "dispatched item 0" in caplog.text
    assert "bad id" not in caplog.text and "tenant-secret" not in caplog.text


def test_seconds_since():
    assert seconds_since(None) is None
    assert seconds_since(1_000, at_ms=53_500) == 52.5


def test_refresh_insights_returns_the_counts(stub):
    stub.script(S.refresh_path, (200, {"computed": 3, "stale": 1}))
    assert client(stub).refresh_insights("tenant-a", "r-1") == (3, 1)
    assert stub.calls(S.refresh_path)[0]["tenantId"] == "tenant-a"


@pytest.mark.parametrize("answer", [{}, {"computed": "3", "stale": 1}, {"computed": True, "stale": 0}])
def test_refresh_insights_refuses_unexpected_answers(stub, answer):
    stub.script(S.refresh_path, (200, answer))
    with pytest.raises(ServiceError, match="no counts"):
        client(stub).refresh_insights("tenant-a", "r-1")


def test_refresh_tenants_are_checked():
    assert Settings.from_env({"REPORT_INSIGHT_TENANTS": "a, b,"}).refresh_tenants == ("a", "b")
    with pytest.raises(ValueError, match="REPORT_INSIGHT_TENANTS"):
        Settings.from_env({"REPORT_INSIGHT_TENANTS": "a b"})
