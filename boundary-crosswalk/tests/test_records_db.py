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
    db, settings, seen = database(failure, [("C1", 2.001, 2.002, 9)])
    return PostgresRecords(settings, db), seen


def test_the_query_filters_by_codes_and_groups_in_sql():
    source, seen = records()
    assert source.bins("t1", ["C1", "C2"], "all") == [("C1", 2.001, 2.002, 9)]
    query = seen["query"]
    assert 'FROM "schema_one"."address" a WHERE' in query
    assert "WHERE a.localitycode = ANY(%s)" in query
    assert "round(a.latitude::numeric, 3)" in query and "GROUP BY 1, 2, 3" in query
    assert "household" not in query
    assert "count(*)" in query and "*" not in query.replace("count(*)", "")
    assert seen["params"] == (["C1", "C2"],)


def test_every_connection_is_read_only_and_time_limited():
    source, seen = records()
    source.bins("t1", ["C1"], "all")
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
        source.bins("t1", ["SECRET-CODE"], "all")
    assert (error.value.status, error.value.code) == (status, code)
    for text in ("SECRET-CODE", "database-host"):
        assert text not in caplog.text and text not in error.value.message


def test_households_only_joins_the_household_table_and_skips_deleted_ones():
    source, seen = records()
    source.bins("t1", ["C1"], "households")
    query = seen["query"]
    assert (
        'FROM "schema_one"."household" h JOIN "schema_one"."address" a ON a.id = h.addressid'
        in query
    )
    assert "a.localitycode = ANY(%s)" in query and "h.isdeleted IS NOT TRUE" in query
    assert "count(*)" in query and "GROUP BY 1, 2, 3" in query
