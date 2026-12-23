"""The records summary from the read-only database: a count per code per rounded coordinate.

The table has tens of millions of rows, so the query always filters by a set of boundary
codes, groups in SQL and runs under a time limit. No row, id or exact coordinate is read."""

from __future__ import annotations

from collections.abc import Iterable

from psycopg import sql

from app.db import ReadOnlyDatabase
from app.records import Bin, Box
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
