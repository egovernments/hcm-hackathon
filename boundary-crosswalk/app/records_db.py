"""The records summary from the read-only database: a count per code per rounded coordinate.

The table has tens of millions of rows, so the query always filters by a set of boundary
codes, groups in SQL and runs under a time limit. No row, id or exact coordinate is read."""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterable

import psycopg
from psycopg import sql

from app.errors import CrosswalkError
from app.records import Bin
from app.settings import Settings

log = logging.getLogger(__name__)

_SUMMARY = sql.SQL(
    "SELECT localitycode,"
    " round(latitude::numeric, {decimals}), round(longitude::numeric, {decimals}), count(*)"
    " FROM {schema}.{table}"
    " WHERE localitycode = ANY(%s) AND latitude IS NOT NULL AND longitude IS NOT NULL"
    " GROUP BY 1, 2, 3"
)


class PostgresRecords:
    name = "database"

    def __init__(self, settings: Settings, connect: Callable = psycopg.connect) -> None:
        self._settings = settings
        self._connect = connect

    def has(self, tenant: str) -> bool:
        return bool(self._settings.database_url) and tenant in self._settings.records_schemas

    def bins(self, tenant: str, codes: list[str]) -> Iterable[Bin]:
        settings = self._settings
        query = _SUMMARY.format(
            decimals=sql.Literal(settings.records_bin_decimals),
            schema=sql.Identifier(settings.records_schemas[tenant]),
            table=sql.Identifier(settings.records_table),
        )
        limit_ms = int(settings.records_query_timeout_seconds * 1000)
        options = f"-c statement_timeout={limit_ms} -c default_transaction_read_only=on"
        try:
            with self._connect(
                settings.database_url, connect_timeout=15, options=options
            ) as connection:
                return connection.execute(query, (codes,)).fetchall()
        except psycopg.errors.QueryCanceled:
            log.warning("records summary timed out: codes=%d", len(codes))
            raise CrosswalkError(
                504, "RECORDS_TIMEOUT", "the records query took too long; ask about a smaller area"
            ) from None
        except psycopg.Error as error:
            # The message can hold the connection address or the codes: log the type only.
            log.warning("records summary failed: error=%s", type(error).__name__)
            raise CrosswalkError(
                502, "RECORDS_UNAVAILABLE", "the records database could not be read"
            ) from None
