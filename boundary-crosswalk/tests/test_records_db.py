import logging

import psycopg
import pytest

from app.errors import CrosswalkError
from app.records_db import PostgresRecords
from app.settings import load_settings

ENV = {
    "DATABASE_URL": "postgresql://<database-host>/records",
    "RECORDS_SCHEMAS": '{"t1": "schema_one"}',
    "RECORDS_QUERY_TIMEOUT_SECONDS": "7",
}


class FakeConnection:
    def __init__(self, log, failure=None):
        self.log, self.failure = log, failure

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, query, params):
        if self.failure:
            raise self.failure
        self.log["query"], self.log["params"] = query.as_string(None), params
        return self

    def fetchall(self):
        return [("C1", 2.001, 2.002, 9)]


def records(failure=None, env=ENV):
    seen = {}

    def connect(url, **options):
        seen["url"], seen["options"] = url, options
        return FakeConnection(seen, failure)

    return PostgresRecords(load_settings(env), connect), seen


def test_the_query_filters_by_codes_and_groups_in_sql():
    source, seen = records()
    assert source.bins("t1", ["C1", "C2"]) == [("C1", 2.001, 2.002, 9)]
    query = " ".join(seen["query"].split())
    assert 'FROM "schema_one"."address"' in query
    assert "WHERE localitycode = ANY(%s)" in query
    assert "round(latitude::numeric, 3)" in query and "GROUP BY 1, 2, 3" in query
    assert "count(*)" in query and "*" not in query.replace("count(*)", "")
    assert seen["params"] == (["C1", "C2"],)


def test_every_connection_is_read_only_and_time_limited():
    source, seen = records()
    source.bins("t1", ["C1"])
    assert "statement_timeout=7000" in seen["options"]["options"]
    assert "default_transaction_read_only=on" in seen["options"]["options"]


def test_records_mode_needs_both_a_database_and_a_schema_for_the_tenant():
    source, _ = records()
    assert source.has("t1") and not source.has("t2")
    no_database, _ = records(env={"RECORDS_SCHEMAS": ENV["RECORDS_SCHEMAS"]})
    assert not no_database.has("t1")


@pytest.mark.parametrize(
    "failure,status,code",
    [
        (psycopg.errors.QueryCanceled("canceling statement"), 504, "RECORDS_TIMEOUT"),
        (
            psycopg.OperationalError("connection to <database-host> failed"),
            502,
            "RECORDS_UNAVAILABLE",
        ),
    ],
)
def test_database_failures_do_not_leak_their_text(failure, status, code, caplog):
    source, _ = records(failure)
    with caplog.at_level(logging.DEBUG), pytest.raises(CrosswalkError) as error:
        source.bins("t1", ["SECRET-CODE"])
    assert (error.value.status, error.value.code) == (status, code)
    for text in ("SECRET-CODE", "database-host"):
        assert text not in caplog.text and text not in error.value.message
