import pytest
from airflow.exceptions import AirflowFailException
from airflow.models import DagBag

import report_generate as rg
from conftest import TOKEN

CONF = {"runId": "6a5b4c3d-2e1f-4a0b-9c8d-7e6f5a4b3c2d", "tenantId": "demo"}


def run(status):
    return 200, {"run": {"id": CONF["runId"], "status": status}}


def test_dag_structure():
    bag = DagBag(dag_folder=str(rg.__file__).rsplit("/", 1)[0], include_examples=False)
    assert not bag.import_errors
    dag = bag.dags["report_generate"]
    assert dag.timetable.summary == "None"
    assert dag.catchup is False
    assert dag.is_paused_upon_creation is False
    assert dag.max_active_runs == 4
    task = dag.get_task("execute_and_wait")
    assert task.mode == "reschedule"
    assert task.retries == 5


@pytest.mark.parametrize("conf", [None, {}, {"runId": "x", "tenantId": "demo"},
                                  {"runId": CONF["runId"], "tenantId": "../etc"},
                                  {"runId": CONF["runId"], "tenantId": "a" * 65},
                                  {"runId": CONF["runId"], "tenantId": "demo\n"},
                                  {"runId": CONF["runId"] + "\n", "tenantId": "demo"},
                                  {"runId": CONF["runId"], "tenantId": 7}])
def test_bad_conf_never_calls_service(stub, conf):
    stub.reply(run("RUNNING"))
    with pytest.raises(AirflowFailException):
        rg.execute_once(conf, "w1")
    assert stub.calls == []


def test_polls_until_completed(stub):
    stub.reply(run("QUEUED"), run("RUNNING"), run("COMPLETED"))
    seen = [rg.execute_once(CONF, "w1") for _ in range(3)]
    assert seen == ["QUEUED", "RUNNING", "COMPLETED"]
    path, auth, body = stub.calls[0]
    assert path == "/base/internal/runs/_execute"
    assert auth == f"Bearer {TOKEN}"
    assert body["workflowRunId"] == "w1" and body["runId"] == CONF["runId"] and body["tenantId"] == "demo"


@pytest.mark.parametrize("status, done", [("QUEUED", False), ("RUNNING", False),
                                          ("COMPLETED", True), ("CANCELLED", True)])
def test_sensor_is_done_only_on_a_terminal_status(stub, status, done):
    stub.reply(run(status))
    assert rg.poke(CONF, "w1").is_done is done


def test_failed_run_fails_without_retry(stub):
    stub.reply(run("FAILED"))
    with pytest.raises(AirflowFailException):
        rg.execute_once(CONF, "w1")


def test_503_then_success_is_retryable(stub):
    stub.reply((503, {"code": "SERVICE_UNAVAILABLE"}), run("COMPLETED"))
    with pytest.raises(RuntimeError) as error:
        rg.execute_once(CONF, "w1")
    assert not isinstance(error.value, AirflowFailException)
    assert rg.execute_once(CONF, "w1") == "COMPLETED"


def test_unreachable_is_retryable(stub):
    stub.server.shutdown()
    stub.server.server_close()
    with pytest.raises(RuntimeError):
        rg.execute_once(CONF, "w1")


def test_bad_credential_is_404_and_fails_without_retry(stub, capsys, caplog):
    stub.connection("wrong-credential")
    stub.reply(run("RUNNING"))
    with pytest.raises(AirflowFailException):
        rg.execute_once(CONF, "w1")
    out = capsys.readouterr()
    assert "wrong-credential" not in out.out + out.err + caplog.text


def test_credential_never_logged(stub, capsys, caplog):
    stub.reply(run("COMPLETED"))
    rg.execute_once(CONF, "w1")
    out = capsys.readouterr()
    assert TOKEN not in out.out + out.err + caplog.text
    assert CONF["runId"] in out.out
