"""dags/clickhouse_utils.py: the ClickHouse client it builds from an Airflow Connection.

Connections come from AIRFLOW_CONN_<ID> variables, as on the sandbox. No ClickHouse is
contacted: clickhouse_connect.get_client is replaced by a recorder.

Needs Airflow and clickhouse-connect, so it runs in the Airflow image (see ../README.md,
"Tests"). Elsewhere these tests are skipped.
"""

import json
from pathlib import Path

import pytest

pytest.importorskip("airflow")
pytest.importorskip("clickhouse_connect")

import clickhouse_utils  # noqa: E402
from airflow.exceptions import AirflowNotFoundException  # noqa: E402

ENV_EXAMPLE = Path(__file__).resolve().parents[1] / ".env.example"
DEFAULT_SETTINGS = {"max_query_size": 10_000_000}


@pytest.fixture
def calls(monkeypatch):
    """The keyword arguments of every get_client call."""
    seen = []

    def get_client(**kwargs):
        seen.append(kwargs)
        return "client"

    monkeypatch.setattr(clickhouse_utils.clickhouse_connect, "get_client", get_client)
    return seen


def connection(monkeypatch, conn_id, **fields):
    monkeypatch.setenv(f"AIRFLOW_CONN_{conn_id.upper()}", json.dumps({"conn_type": "generic", **fields}))


def test_missing_fields_fall_back_to_the_defaults(monkeypatch, calls):
    connection(monkeypatch, "clickhouse_default", host="ch.test", login="reader")
    assert clickhouse_utils.get_clickhouse_client() == "client"
    assert calls == [
        {
            "host": "ch.test",
            "port": 8123,
            "username": "reader",
            "password": "",
            "database": "analytics",
            "settings": DEFAULT_SETTINGS,
        }
    ]


def test_all_fields_and_extra_reach_get_client(monkeypatch, calls):
    connection(
        monkeypatch,
        "ch_test",
        host="ch.test",
        port=443,
        login="writer",
        password="pw",
        schema="unifyhack_workspace",
        extra={"secure": True, "connect_timeout": 5},
    )
    clickhouse_utils.get_clickhouse_client("ch_test")
    assert calls == [
        {
            "host": "ch.test",
            "port": 443,
            "username": "writer",
            "password": "pw",
            "database": "unifyhack_workspace",
            "settings": DEFAULT_SETTINGS,
            "secure": True,
            "connect_timeout": 5,
        }
    ]


def test_settings_in_extra_extend_and_override_the_defaults(monkeypatch, calls):
    connection(monkeypatch, "ch_test", host="ch.test", extra={"settings": {"max_query_size": 1000, "max_threads": 2}})
    clickhouse_utils.get_clickhouse_client("ch_test")
    (kwargs,) = calls
    assert kwargs["settings"] == {"max_query_size": 1000, "max_threads": 2}
    assert clickhouse_utils.DEFAULT_CLIENT_SETTINGS == DEFAULT_SETTINGS  # the module default is not changed


def test_the_template_in_env_example_gives_a_secure_client(monkeypatch, calls):
    """The line from .env.example as the sandbox passes it on: outer quotes removed."""
    line = next(
        row for row in ENV_EXAMPLE.read_text().splitlines() if row.startswith("AIRFLOW_CONN_CLICKHOUSE_DEFAULT=")
    )
    value = line.split("=", 1)[1].strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
        value = value[1:-1]
    monkeypatch.setenv("AIRFLOW_CONN_CLICKHOUSE_DEFAULT", value)
    clickhouse_utils.get_clickhouse_client()
    (kwargs,) = calls
    assert (kwargs["port"], kwargs["secure"], kwargs["database"]) == (443, True, "analytics")


def test_an_unknown_connection_fails(calls):
    with pytest.raises(AirflowNotFoundException):
        clickhouse_utils.get_clickhouse_client("no_such_connection")
    assert calls == []
