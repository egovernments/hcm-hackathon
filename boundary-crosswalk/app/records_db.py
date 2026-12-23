"""The records summary from the read-only database: a count per code per rounded coordinate.

The table has tens of millions of rows, so the query always filters by a set of boundary
codes, groups in SQL and runs under a time limit. No row, id or exact coordinate is read."""

from __future__ import annotations

from collections.abc import Iterable

from psycopg import sql

from app.db import ReadOnlyDatabase
from app.records import Bin, Box, Span, TaskRow
from app.settings import Settings

# Every address filed under the codes, and how many of them belong to a household that has
# not been deleted. Both counts come from one pass so that they can be released together.
_SUMMARY = sql.SQL(
    "SELECT a.localitycode,"
    " round(a.latitude::numeric, {decimals}), round(a.longitude::numeric, {decimals}),"
    " count(DISTINCT a.id), count(DISTINCT h.id)"
    " FROM {schema}.{address} a"
    " LEFT JOIN {schema}.{household} h ON h.addressid = a.id AND h.isdeleted IS NOT TRUE"
    " WHERE a.localitycode = ANY(%s) AND a.latitude IS NOT NULL AND a.longitude IS NOT NULL"
    " GROUP BY 1, 2, 3"
)
# Where these codes have any record inside a box. No counts: it only finds codes worth reading.
_NEAR = sql.SQL(
    "SELECT DISTINCT a.localitycode,"
    " round(a.latitude::numeric, {decimals}), round(a.longitude::numeric, {decimals})"
    " FROM {schema}.{address} a"
    " WHERE a.localitycode = ANY(%s)"
    " AND a.latitude BETWEEN %s AND %s AND a.longitude BETWEEN %s AND %s"
)
# The tasks of some projects, by where their addresses are. A task's address is joined on its
# id; deleted tasks are skipped. The date column comes from a fixed list checked in settings.
_TASKS = sql.SQL(
    "SELECT t.projectid, a.localitycode,"
    " round(a.latitude::numeric, {decimals}), round(a.longitude::numeric, {decimals}), count(*)"
    " FROM {schema}.{task} t JOIN {schema}.{address} a ON a.id = t.addressid"
    " WHERE t.projectid = ANY(%s) AND t.isdeleted IS NOT TRUE"
    " AND a.latitude IS NOT NULL AND a.longitude IS NOT NULL{when}"
    " GROUP BY 1, 2, 3, 4"
)


class PostgresRecords:
    name = "database"

    def __init__(self, settings: Settings, database: ReadOnlyDatabase) -> None:
        self._settings = settings
        self._database = database

    def has(self, tenant: str) -> bool:
        return tenant in self._settings.database_tenants

    def bins(self, tenant: str, codes: list[str]) -> Iterable[Bin]:
        settings = self._settings
        query = _SUMMARY.format(
            decimals=sql.Literal(settings.records_bin_decimals),
            schema=sql.Identifier(settings.database_tenants[tenant]),
            address=sql.Identifier(settings.records_table),
            household=sql.Identifier(settings.household_table),
        )
        return self._database.rows(query, (codes,), "the records summary")

    def near(self, tenant: str, codes: list[str], box: Box) -> Iterable[tuple[str, float, float]]:
        settings = self._settings
        query = _NEAR.format(
            decimals=sql.Literal(settings.records_bin_decimals),
            schema=sql.Identifier(settings.database_tenants[tenant]),
            address=sql.Identifier(settings.records_table),
        )
        return self._database.rows(query, (codes, *box), "records near the subject")

    def task_bins(self, tenant: str, project_ids: list[str], span: Span) -> Iterable[TaskRow]:
        settings = self._settings
        column = sql.Identifier("t", settings.task_date_column)
        when, params = sql.SQL(""), [project_ids]
        for bound, operator in zip(span, (">=", "<="), strict=True):
            if bound is not None:
                when += sql.SQL(" AND {column} " + operator + " %s").format(column=column)
                params.append(bound)
        query = _TASKS.format(
            decimals=sql.Literal(settings.records_bin_decimals),
            schema=sql.Identifier(settings.database_tenants[tenant]),
            task=sql.Identifier(settings.task_table),
            address=sql.Identifier(settings.records_table),
            when=when,
        )
        return self._database.rows(query, tuple(params), "the task summary")
