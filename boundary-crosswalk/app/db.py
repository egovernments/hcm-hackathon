"""One way into the read-only database: time-limited, read-only, and silent about failures."""

from __future__ import annotations

import logging
from collections.abc import Callable

import psycopg
from psycopg import sql

from app.errors import CrosswalkError
from app.settings import Settings

log = logging.getLogger(__name__)


class ReadOnlyDatabase:
    def __init__(self, settings: Settings, connect: Callable = psycopg.connect) -> None:
        self._settings = settings
        self._connect = connect

    def rows(self, query: sql.Composable, params: tuple, what: str) -> list[tuple]:
        settings = self._settings
        limit_ms = int(settings.records_query_timeout_seconds * 1000)
        options = f"-c statement_timeout={limit_ms} -c default_transaction_read_only=on"
        try:
            with self._connect(
                settings.database_url, connect_timeout=15, options=options
            ) as connection:
                return connection.execute(query, params).fetchall()
        except psycopg.errors.QueryCanceled:
            log.warning("database read timed out: what=%s", what)
            raise CrosswalkError(
                504, "DATABASE_TIMEOUT", f"reading {what} took too long; ask about a smaller area"
            ) from None
        except psycopg.Error as error:
            # The message can hold the connection address or boundary codes: log the type only.
            log.warning("database read failed: what=%s error=%s", what, type(error).__name__)
            raise CrosswalkError(
                502, "DATABASE_UNAVAILABLE", f"{what} could not be read from the database"
            ) from None
