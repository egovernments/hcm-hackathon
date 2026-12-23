"""The records summary from the read-only database: a count per code per rounded coordinate.

The table has tens of millions of rows, so the query always filters by a set of boundary
codes, groups in SQL and runs under a time limit. No row, id or exact coordinate is read."""

from __future__ import annotations

from collections.abc import Iterable

from psycopg import sql

from app.db import ReadOnlyDatabase
from app.records import Bin
from app.settings import Settings

_SUMMARY = sql.SQL(
    "SELECT localitycode,"
    " round(latitude::numeric, {decimals}), round(longitude::numeric, {decimals}), count(*)"
    " FROM {schema}.{table}"
    " WHERE localitycode = ANY(%s) AND latitude IS NOT NULL AND longitude IS NOT NULL"
    " GROUP BY 1, 2, 3"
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
            table=sql.Identifier(settings.records_table),
        )
        return self._database.rows(query, (codes,), "the records summary")
