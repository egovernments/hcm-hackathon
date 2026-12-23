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
    "SELECT a.localitycode,"
    " round(a.latitude::numeric, {decimals}), round(a.longitude::numeric, {decimals}), count(*)"
    " FROM {source}"
    " WHERE a.localitycode = ANY(%s) AND a.latitude IS NOT NULL AND a.longitude IS NOT NULL{more}"
    " GROUP BY 1, 2, 3"
)
_ALL = sql.SQL("{schema}.{address} a")
# Only addresses that belong to a household that has not been deleted.
_HOUSEHOLDS = sql.SQL("{schema}.{household} h JOIN {schema}.{address} a ON a.id = h.addressid")
_NOT_DELETED = sql.SQL(" AND h.isdeleted IS NOT TRUE")


class PostgresRecords:
    name = "database"

    def __init__(self, settings: Settings, database: ReadOnlyDatabase) -> None:
        self._settings = settings
        self._database = database

    def has(self, tenant: str) -> bool:
        return tenant in self._settings.database_tenants

    def bins(self, tenant: str, codes: list[str], kind: str) -> Iterable[Bin]:
        settings = self._settings
        households = kind == "households"
        names = {
            "schema": sql.Identifier(settings.database_tenants[tenant]),
            "address": sql.Identifier(settings.records_table),
            "household": sql.Identifier(settings.household_table),
        }
        query = _SUMMARY.format(
            decimals=sql.Literal(settings.records_bin_decimals),
            source=(_HOUSEHOLDS if households else _ALL).format(**names),
            more=_NOT_DELETED if households else sql.SQL(""),
        )
        return self._database.rows(query, (codes,), "the records summary")
