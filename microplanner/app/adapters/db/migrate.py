"""Run and check Alembic migrations from code (startup, tests, demo scripts).

From a shell, use ``uv run alembic ...`` instead.
"""

from __future__ import annotations

import re

from alembic import command
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import Connection, create_engine, text
from sqlalchemy.engine import make_url

from app.core.config import PROJECT_DIR, ConfigurationError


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
