"""Run and check Alembic migrations from code (startup, tests, demo scripts).

From a shell, use ``uv run alembic ...`` instead. A server runs ``python -m app.adapters.db.migrate`` before
the API (Dockerfile): it waits for the database, then migrates.
"""

from __future__ import annotations

import re
import sys
import time

from alembic import command
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import Connection, create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import OperationalError

from app.core.config import PROJECT_DIR, ConfigurationError, get_settings

START_WAIT_SECONDS = 60  # a new Postgres container needs about 10


def _config(url: str) -> Config:
    cfg = Config(str(PROJECT_DIR / "alembic.ini"))
    cfg.attributes["url"] = url
    return cfg


def upgrade(url: str, revision: str = "head") -> None:
    command.upgrade(_config(url), revision)


def downgrade(url: str, revision: str) -> None:
    command.downgrade(_config(url), revision)


def head_revision() -> str | None:
    """The newest migration in migrations/versions/: the schema this code expects."""
    return ScriptDirectory.from_config(Config(str(PROJECT_DIR / "alembic.ini"))).get_current_head()


def revision_of(connection: Connection) -> str | None:
    """The migration the database is at, or None for an empty database."""
    return MigrationContext.configure(connection).get_current_revision()


def current_revision(url: str) -> str | None:
    engine = create_engine(url)
    try:
        with engine.connect() as conn:
            return revision_of(conn)
    finally:
        engine.dispose()


def ensure_schema_current(connection: Connection) -> None:
    """Fail at startup, with the fix, instead of failing later on a missing table or column."""
    current, expected = revision_of(connection), head_revision()
    if current != expected:
        raise ConfigurationError(
            f"The database schema is at migration {current or 'none'}, this code needs {expected}. "
            "Run: uv run alembic upgrade head"
        )


def recreate_database(url: str) -> None:
    """Drop and create an empty database. Only for test and demo databases."""
    target = make_url(url)
    name = target.database
    if not name or not re.fullmatch(r"[a-z0-9_]+_(test|demo)", name):
        raise ValueError(f"refusing to drop {name!r}: only *_test or *_demo databases are recreated")
    admin = create_engine(target.set(database="postgres"), isolation_level="AUTOCOMMIT")
    try:
        with admin.connect() as conn:
            conn.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
            conn.execute(text(f'CREATE DATABASE "{name}"'))
    finally:
        admin.dispose()


def wait_until_ready(url: str, *, seconds: float = START_WAIT_SECONDS, pause: float = 1) -> None:
    """On a server the database and the API start together, and the database takes longer."""
    engine = create_engine(url)
    give_up_at = time.monotonic() + seconds
    try:
        while True:
            try:
                with engine.connect():
                    return
            except OperationalError as exc:
                if time.monotonic() >= give_up_at:
                    reason = str(exc.orig).splitlines()[0]  # host and port, never the password
                    raise ConfigurationError(f"No database after {seconds:g} seconds: {reason}") from exc
            time.sleep(pause)
    finally:
        engine.dispose()


def main() -> None:
    try:
        url = get_settings().require_database_url()
        wait_until_ready(url)
    except ConfigurationError as exc:
        sys.exit(str(exc))
    upgrade(url)


if __name__ == "__main__":
    main()
