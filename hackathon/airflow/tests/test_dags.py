"""The DAGs load, have the designed shape, and run end to end against the stand-in service.

Needs Airflow and its database, so it runs in the Airflow image (see ../README.md, "Tests").
Elsewhere these tests are skipped.
"""
import json
import uuid
from pathlib import Path

import pytest

pytest.importorskip("airflow")

from stub_service import run  # noqa: E402

from report_service import Settings  # noqa: E402

DAGS = Path(__file__).resolve().parents[1] / "dags"
S = Settings()
EXEC, STATUS, DISPATCH = S.execute_path, S.status_path, S.dispatch_path


@pytest.fixture
def dagbag(monkeypatch, stub):
    monkeypatch.setenv("REPORT_RUN_POLL_SECONDS", "1")
    monkeypatch.setenv("REPORT_SERVICE_HTTP_ATTEMPTS", "1")
    monkeypatch.setenv("REPORT_START_RETRIES", "0")
    monkeypatch.setenv("AIRFLOW_CONN_REPORT_SERVICE", json.dumps({
        "conn_type": "http", "host": "127.0.0.1", "schema": "http", "port": stub.port,
        "password": "test-token"}))
    _parse_reschedule_dates(monkeypatch)
    from airflow.models.dagbag import DagBag
    return DagBag(dag_folder=str(DAGS), include_examples=False)


def _parse_reschedule_dates(monkeypatch):
    """Work around an Airflow 3.0.6 bug that only affects dag.test().

    The API client builds the sensor's first-check date with model_construct, so it stays
    text. A real run parses it when the message reaches the task process; dag.test() runs
    the task in the same process and the sensor's second check fails on the text date.
    """
    from airflow.sdk.api import client
    from airflow.sdk.execution_time.comms import TaskRescheduleStartDate

    original = client.TaskInstanceOperations.get_reschedule_start_date

    def parsed(self, *args, **kwargs):
        raw = original(self, *args, **kwargs)
        return TaskRescheduleStartDate.model_validate({"start_date": raw.start_date})

    monkeypatch.setattr(client.TaskInstanceOperations, "get_reschedule_start_date", parsed)


def register_dags(dagbag):
    """dag.test() never writes DAGs to the database, but a trigger needs report_generate there."""
    from airflow.dag_processing.bundles.manager import DagBundlesManager

    DagBundlesManager().sync_bundles_to_db()
    dagbag.sync_to_db("dags-folder", None)


def run_dag(dagbag, dag_id, conf=None):
    dr = dagbag.get_dag(dag_id).test(run_conf=conf)
    return dr, {ti.task_id: ti.state for ti in dr.get_task_instances()}


def new_run_id():
    return f"RUN-{uuid.uuid4().hex[:12]}"


# ---------------------------------------------------------------- shape

def test_dags_load_without_errors(dagbag):
    assert dagbag.import_errors == {}
    assert set(dagbag.dag_ids) == {"report_generate", "schedule_dispatcher", "insight_refresh"}


def test_report_generate_shape(dagbag):
    dag = dagbag.get_dag("report_generate")
    assert type(dag.timetable).__name__ == "NullTimetable"
    assert dag.get_task("start_run").upstream_task_ids == {"check_request"}
    assert dag.get_task("wait_for_run").upstream_task_ids == {"check_request", "start_run"}
    wait = dag.get_task("wait_for_run")
    assert (wait.mode, wait.poke_interval, wait.timeout) == ("reschedule", 1, 120 * 60)
    assert dag.max_active_runs == 2 and dag.is_paused_upon_creation is False


def test_schedule_dispatcher_shape(dagbag):
    dag = dagbag.get_dag("schedule_dispatcher")
    assert dag.timetable.summary == "*/5 * * * *"
    assert dag.max_active_runs == 1 and dag.catchup is False
    assert type(dag.get_task("trigger_report_generate")).__name__ == "MappedOperator"


# ---------------------------------------------------------------- report_generate

def test_run_completes(dagbag, stub):
    rid = new_run_id()
    stub.script(EXEC, (202, {}))
    stub.script(STATUS, (200, run(rid, "RUNNING", "QUERYING")), (200, run(rid, "RUNNING", "WRITING")),
                (200, run(rid, "COMPLETED")))
    dr, states = run_dag(dagbag, "report_generate", {"runId": rid, "tenantId": "xx", "triggeredAtMs": 1})
    assert dr.state == "success"
    assert states == {"check_request": "success", "start_run": "success", "wait_for_run": "success"}
    assert stub.calls(EXEC)[0]["workflowRunId"] == dr.run_id
    assert len(stub.calls(STATUS)) == 3


def test_cancelled_run_is_skipped(dagbag, stub):
    rid = new_run_id()
    stub.script(EXEC, (409, {"Errors": [{"code": "RUN_NOT_EXECUTABLE"}]}))
    stub.script(STATUS, (200, run(rid, "CANCELLED")))
    dr, states = run_dag(dagbag, "report_generate", {"runId": rid})
    assert states["wait_for_run"] == "skipped" and dr.state == "success"


def test_final_failure_fails_the_dag_run(dagbag, stub):
    rid = new_run_id()
    stub.script(EXEC, (202, {}))
    stub.script(STATUS, (200, run(rid, "FAILED", "WRITING", 1, "EXPORT_FAILED", retryable=False)))
    dr, states = run_dag(dagbag, "report_generate", {"runId": rid})
    assert states["wait_for_run"] == "failed" and dr.state == "failed"
    assert len(stub.calls(EXEC)) == 1


def test_retryable_failure_is_started_again(dagbag, stub):
    rid = new_run_id()
    stub.script(EXEC, (202, {}))
    stub.script(STATUS, (200, run(rid, "FAILED", "UPLOADING", 1, "FILESTORE_UPLOAD_FAILED", retryable=True)),
                (200, run(rid, "RUNNING", "UPLOADING", 2)), (200, run(rid, "COMPLETED", attempt=2)))
    dr, states = run_dag(dagbag, "report_generate", {"runId": rid})
    assert dr.state == "success"
    assert len(stub.calls(EXEC)) == 2


def test_service_down_while_waiting_keeps_waiting(dagbag, stub):
    rid = new_run_id()
    stub.script(EXEC, (202, {}))
    stub.script(STATUS, (503, {}), (200, run(rid, "COMPLETED")))
    dr, _ = run_dag(dagbag, "report_generate", {"runId": rid})
    assert dr.state == "success"


def test_bad_request_fails_without_calling_the_service(dagbag, stub):
    dr, states = run_dag(dagbag, "report_generate", {"runId": "bad id", "rows": [1]})
    assert states["check_request"] == "failed" and dr.state == "failed"
    assert stub.requests == []


def test_refused_start_fails_at_once(dagbag, stub):
    stub.script(EXEC, (403, {"Errors": [{"code": "NOT_ALLOWED"}]}))
    dr, states = run_dag(dagbag, "report_generate", {"runId": new_run_id()})
    assert states["start_run"] == "failed" and states["wait_for_run"] == "upstream_failed"
    assert stub.calls(STATUS) == []


# ---------------------------------------------------------------- schedule_dispatcher

def new_uuid():
    return str(uuid.uuid4())


def dispatched(run_id, created=True):
    return {"scheduleId": new_uuid(), "dueAt": "2026-12-23T04:30:00Z", "runId": run_id,
            "created": created, "tenantId": "tenant-a"}


def test_dispatcher_triggers_each_due_run_once(dagbag, stub):
    from airflow.models.dagrun import DagRun

    register_dags(dagbag)
    a, b = new_uuid(), new_uuid()
    stub.script(DISPATCH, (200, {
        "dispatched": [dispatched(a), dispatched(a), dispatched(b, created=False)],
        "ended": [new_uuid()], "suspended": [new_uuid()],
    }))
    dr, _ = run_dag(dagbag, "schedule_dispatcher")
    assert dr.state == "success"
    mapped = [ti for ti in dr.get_task_instances() if ti.task_id == "trigger_report_generate"]
    assert sorted(ti.state for ti in mapped) == ["success", "success"]
    created = {r.run_id: r.conf for r in DagRun.find(dag_id="report_generate")}
    assert {k: created[f"report__{a}"][k] for k in ("runId", "tenantId")} == {"runId": a, "tenantId": "tenant-a"}
    assert isinstance(created[f"report__{a}"]["triggeredAtMs"], int)
    assert created[f"report__{b}"]["runId"] == b

    # The same answer again: both runs exist already, so both triggers are skipped.
    dr2, _ = run_dag(dagbag, "schedule_dispatcher")
    mapped = [ti for ti in dr2.get_task_instances() if ti.task_id == "trigger_report_generate"]
    assert dr2.state == "success" and sorted(ti.state for ti in mapped) == ["skipped", "skipped"]
    bodies = stub.calls(DISPATCH)
    assert all(body["dueBefore"].endswith("Z") and body["limit"] == S.dispatch_limit for body in bodies)


def test_dispatcher_with_nothing_due(dagbag, stub):
    stub.script(DISPATCH, (200, {"dispatched": [], "ended": [], "suspended": []}))
    dr, states = run_dag(dagbag, "schedule_dispatcher")
    assert dr.state == "success" and states["fetch_due_runs"] == "success"
    assert [ti for ti in dr.get_task_instances()
            if ti.task_id == "trigger_report_generate" and ti.state == "success"] == []


def test_dispatcher_fails_on_old_answer_shape(dagbag, stub):
    stub.script(DISPATCH, (200, {"runs": [{"runId": new_uuid()}]}))
    dr, states = run_dag(dagbag, "schedule_dispatcher")
    assert states["fetch_due_runs"] == "failed" and dr.state == "failed"


def test_dispatcher_skips_without_connection(dagbag, stub, monkeypatch):
    monkeypatch.delenv("AIRFLOW_CONN_REPORT_SERVICE")
    dr, states = run_dag(dagbag, "schedule_dispatcher")
    assert states["fetch_due_runs"] == "skipped" and dr.state == "success"
    assert stub.requests == []


# ---------------------------------------------------------------- insight_refresh

def test_insight_refresh_calls_the_service_once_per_tenant(monkeypatch, request):
    monkeypatch.setenv("REPORT_INSIGHT_TENANTS", "tenant-a, tenant-b")
    stub = request.getfixturevalue("stub")
    bag = request.getfixturevalue("dagbag")
    stub.script(S.refresh_path, (200, {"computed": 3, "stale": 1}))
    dr, states = run_dag(bag, "insight_refresh")
    assert dr.state == "success"
    assert [body["tenantId"] for body in stub.calls(S.refresh_path)] == ["tenant-a", "tenant-b"]


def test_insight_refresh_without_tenants_skips(dagbag, stub):
    dr, states = run_dag(dagbag, "insight_refresh")
    assert states["refresh_tenants"] == "skipped"
    assert stub.calls(S.refresh_path) == []
