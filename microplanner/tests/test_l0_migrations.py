"""L0 database layer: migrations, model/migration agreement and database configuration."""

from __future__ import annotations

from contextlib import nullcontext

import pytest
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import Engine, create_engine, inspect
from sqlalchemy.exc import OperationalError

from app.adapters.db import migrate
from app.adapters.db.base import Base
from app.core.config import ConfigurationError, Settings


def test_migrations_upgrade_downgrade_upgrade(db_url: str) -> None:
    url = db_url.replace("_test", "_migrations_test")
    migrate.recreate_database(url)
    migrate.upgrade(url)
    assert migrate.current_revision(url) == migrate.head_revision()
    migrate.downgrade(url, "base")
    assert migrate.current_revision(url) is None
    engine = create_engine(url)
    with engine.connect() as conn, pytest.raises(ConfigurationError, match="alembic upgrade head"):
        migrate.ensure_schema_current(conn)  # what startup does: refuse an unmigrated database
    migrate.upgrade(url)
    assert migrate.current_revision(url) == migrate.head_revision()
    with engine.connect() as conn:
        migrate.ensure_schema_current(conn)
    engine.dispose()


def test_missing_database_url_fails_with_the_fix() -> None:
    with pytest.raises(ConfigurationError, match=r"MP_DATABASE_URL is not set.*\.env\.example"):
        Settings(_env_file=None, database_url=None).require_database_url()


class _StartingDatabase:
    """Refuses the first connections, as Postgres does while its container starts."""

    def __init__(self, refusals: int) -> None:
        self.refusals = refusals

    def connect(self) -> nullcontext[None]:
        if self.refusals:
            self.refusals -= 1
            raise OperationalError("connect", None, Exception("Connection refused"))
        return nullcontext()

    def dispose(self) -> None: ...


def test_a_server_waits_for_its_database(monkeypatch: pytest.MonkeyPatch) -> None:
    database = _StartingDatabase(refusals=3)
    monkeypatch.setattr(migrate, "create_engine", lambda url: database)
    migrate.wait_until_ready("postgresql+psycopg://", seconds=30, pause=0)
    assert database.refusals == 0


def test_a_server_gives_up_on_a_missing_database() -> None:
    with pytest.raises(ConfigurationError, match=r"No database after 0 seconds: .*127\.0\.0\.1") as error:
        migrate.wait_until_ready("postgresql+psycopg://u:s3cret@127.0.0.1:1/x", seconds=0)
    assert "s3cret" not in str(error.value)


def test_database_url_is_never_printed() -> None:
    settings = Settings(_env_file=None, database_url="postgresql+psycopg://u:s3cret@db:5432/x")
    assert "s3cret" not in repr(settings) and "s3cret" not in str(settings.model_dump())


def test_recreate_refuses_non_test_databases() -> None:
    with pytest.raises(ValueError, match="refusing to drop"):
        migrate.recreate_database("postgresql+psycopg://u:p@127.0.0.1:5433/microplanner")


def test_models_and_migrations_agree(db_engine: Engine) -> None:
    """If this fails, a model changed without a migration (or the other way round)."""
    with db_engine.connect() as conn:
        ctx = MigrationContext.configure(conn, opts={"compare_type": True})
        diff = [d for d in compare_metadata(ctx, Base.metadata) if "spatial_ref_sys" not in str(d)]
    assert diff == []


def test_l0_tables_exist(db_engine: Engine) -> None:
    tables = set(inspect(db_engine).get_table_names())
    assert {"campaign_template", "microplan", "issue", "change_log"} <= tables
