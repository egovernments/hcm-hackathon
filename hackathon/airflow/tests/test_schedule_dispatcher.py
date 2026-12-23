import re

import pytest
from airflow.exceptions import AirflowFailException
from airflow.models import DagBag

import schedule_dispatcher as sd
from conftest import TOKEN

BODY = {"dispatched": [{"scheduleId": "a"}, {"scheduleId": "b"}], "ended": ["c"], "suspended": []}


def test_dag_structure():
    bag = DagBag(dag_folder=str(sd.__file__).rsplit("/", 1)[0], include_examples=False)
    assert not bag.import_errors
    dag = bag.dags["schedule_dispatcher"]
    assert dag.catchup is False
    assert dag.is_paused_upon_creation is False
    assert dag.max_active_runs == 1
    assert dag.timetable.summary == "0:05:00"
    assert dag.get_task("dispatch").retries == 5


def test_dispatch_sends_due_before_and_logs_counts_only(stub, capsys, caplog):
    stub.reply((200, BODY))
    assert sd.dispatch_once() == {"dispatched": 2, "ended": 1, "suspended": 0}
    path, auth, body = stub.calls[0]
    assert path == "/base/internal/schedules/_dispatch"
    assert auth == f"Bearer {TOKEN}"
    assert re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", body["dueBefore"])
    assert body["limit"] == 100
    out = capsys.readouterr()
    assert "dispatched 2 ended 1 suspended 0" in out.out
    assert TOKEN not in out.out + out.err + caplog.text
    assert '"a"' not in out.out


@pytest.mark.parametrize("code", [500, 503])
def test_5xx_is_retryable(stub, code):
    stub.reply((code, {}))
    with pytest.raises(RuntimeError) as error:
        sd.dispatch_once()
    assert not isinstance(error.value, AirflowFailException)


@pytest.mark.parametrize("code", [400, 404])
def test_4xx_fails_without_retry(stub, code):
    stub.reply((code, {}))
    with pytest.raises(AirflowFailException):
        sd.dispatch_once()


def test_unreachable_is_retryable(stub):
    stub.server.shutdown()
    stub.server.server_close()
    with pytest.raises(RuntimeError):
        sd.dispatch_once()
