import logging

import psycopg
import pytest

from app.db import ReadOnlyDatabase
from app.errors import CrosswalkError
from app.records_db import PostgresRecords
from app.settings import load_settings

ENV = {
    "HCM_URL": "https://<hcm-host>",
    "DATABASE_URL": "postgresql://<database-host>/records",
    "DATABASE_TENANTS": '{"t1": "schema_one"}',
    "ACCESS_HOME_TENANT": "home",
    "RECORDS_QUERY_TIMEOUT_SECONDS": "7",
}


class FakeConnection:
    def __init__(self, log, failure=None, rows=None):
        self.log, self.failure, self.result = log, failure, rows

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, query, params):
        if self.failure:
            raise self.failure
        self.log["query"], self.log["params"] = " ".join(query.as_string(None).split()), params
        self.log.setdefault("queries", []).append(self.log["query"])
        return self

    def fetchall(self):
        return self.result


def database(failure=None, rows=None, env=ENV):
    seen = {}

    def connect(url, **options):
        seen["url"], seen["options"] = url, options
        return FakeConnection(seen, failure, rows)

    settings = load_settings(env)
    return ReadOnlyDatabase(settings, connect), settings, seen


def records(failure=None):
    db, settings, seen = database(failure, [("C1", 2.001, 2.002, 9, 4)])
    return PostgresRecords(settings, db), seen


def test_the_query_filters_by_codes_and_groups_in_sql():
    source, seen = records()
    assert source.bins("t1", ["C1", "C2"]) == [("C1", 2.001, 2.002, 9, 4)]
    query = seen["query"]
    assert 'FROM "schema_one"."address" a LEFT JOIN "schema_one"."household" h' in query
    assert "ON h.addressid = a.id AND h.isdeleted IS NOT TRUE" in query
    assert "WHERE a.localitycode = ANY(%s)" in query
    assert "round(a.latitude::numeric, 3)" in query and "GROUP BY 1, 2, 3" in query
    assert "count(DISTINCT a.id), count(DISTINCT h.id)" in query and "*" not in query
    assert seen["params"] == (["C1", "C2"],)


def test_every_connection_is_read_only_and_time_limited():
    source, seen = records()
    source.bins("t1", ["C1"])
    assert "statement_timeout=7000" in seen["options"]["options"]
    assert "default_transaction_read_only=on" in seen["options"]["options"]


def test_records_are_read_only_for_tenants_named_in_settings():
    source, _ = records()
    assert source.has("t1") and not source.has("t2")


@pytest.mark.parametrize(
    "failure,status,code",
    [
        (psycopg.errors.QueryCanceled("canceling statement"), 504, "DATABASE_TIMEOUT"),
        (psycopg.OperationalError("no route to <database-host>"), 502, "DATABASE_UNAVAILABLE"),
    ],
)
def test_database_failures_do_not_leak_their_text(failure, status, code, caplog):
    source, _ = records(failure)
    with caplog.at_level(logging.DEBUG), pytest.raises(CrosswalkError) as error:
        source.bins("t1", ["SECRET-CODE"])
    assert (error.value.status, error.value.code) == (status, code)
    for text in ("SECRET-CODE", "database-host"):
        assert text not in caplog.text and text not in error.value.message


def test_the_search_for_nearby_codes_is_boxed_and_returns_no_counts():
    source, seen = records()
    source.near("t1", ["C1"], (1.0, 2.0, 3.0, 4.0))
    query = seen["query"]
    assert query.startswith("SELECT DISTINCT a.localitycode,") and "count" not in query
    assert "a.localitycode = ANY(%s)" in query
    assert "a.latitude BETWEEN %s AND %s AND a.longitude BETWEEN %s AND %s" in query
    assert seen["params"] == (["C1"], 1.0, 2.0, 3.0, 4.0)


def test_the_task_summary_joins_tasks_to_addresses_and_skips_deleted_tasks():
    source, seen = records()
    source.task_bins("t1", ["p1", "p2"], (None, None))
    query = seen["query"]
    assert (
        'FROM "schema_one"."project_task" t JOIN "schema_one"."address" a ON a.id = t.addressid'
        in query
    )
    assert "t.projectid = ANY(%s) AND t.isdeleted IS NOT TRUE" in query
    assert "GROUP BY 1, 2, 3, 4" in query and "count(*)" in query
    assert "clientcreatedtime" not in query and seen["params"] == (["p1", "p2"],)


def test_the_task_date_window_is_applied_in_sql_on_the_configured_column():
    source, seen = records()
    source.task_bins("t1", ["p1"], (1000, 2000))
    assert 'AND "t"."clientcreatedtime" >= %s AND "t"."clientcreatedtime" <= %s' in seen["query"]
    assert seen["params"] == (["p1"], 1000, 2000)
    source.task_bins("t1", ["p1"], (None, 2000))
    assert ">= %s" not in seen["query"] and seen["params"] == (["p1"], 2000)
