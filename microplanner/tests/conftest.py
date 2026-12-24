from __future__ import annotations

import os
from pathlib import Path

# Before anything reads the settings: the tests use their own copy of the standard figures. Their numbers were
# worked out by hand with it; the figures the app ships (app/master_data/) can change without breaking them.
os.environ["MP_MASTER_DATA_DIR"] = str(Path(__file__).parent / "fixtures" / "master_data")

from collections.abc import Iterator
from typing import cast

import invented_points
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import Engine, create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.migrate import recreate_database, upgrade
from app.adapters.db.models import CampaignTemplate
from app.adapters.geo import OpenBuildingsFile, RasterGrid
from app.adapters.hcm.boundary import StaticBoundarySource
from app.adapters.llm.fake import FakeLLM
from app.adapters.storage import LocalFileStore
from app.api.main import create_app
from app.core.config import ConfigurationError, get_settings
from app.services.master_data import sync_definitions
from app.services.templates.sync import active_templates
from tests.api import create_plan
from tests.collecting import Collecting
from tests.screen import Screen

FIXTURES = Path(__file__).parent / "fixtures"


@pytest.fixture
def fake_llm() -> FakeLLM:
    return FakeLLM()


# ---------------------------------------------------------------- database (L0+)
# Tests use their own database (default: microplanner_test), recreated once per run and migrated with
# Alembic. Each test runs inside a transaction that is rolled back, so tests never see each other's rows.
# No Postgres running -> database tests are skipped, unless MP_REQUIRE_DB=1 (CI), where they fail.


def _test_url() -> str:
    settings = get_settings()
    if settings.test_database_url:
        return settings.test_database_url.get_secret_value()
    url = make_url(settings.require_database_url())
    return url.set(database=f"{url.database}_test").render_as_string(hide_password=False)


@pytest.fixture(scope="session")
def db_url() -> str:
    try:
        url = _test_url()
        recreate_database(url)
    except (ConfigurationError, OperationalError) as exc:
        if os.environ.get("MP_REQUIRE_DB") == "1":
            raise
        reason = str(exc) if isinstance(exc, ConfigurationError) else "start it: docker compose up -d db"
        pytest.skip(f"no test database ({exc.__class__.__name__}): {reason}")
    upgrade(url)
    return url


@pytest.fixture(scope="session")
def db_engine(db_url: str) -> Iterator[Engine]:
    engine = create_engine(db_url)
    yield engine
    engine.dispose()


@pytest.fixture
def session_factory(db_engine: Engine) -> Iterator[sessionmaker[Session]]:
    with db_engine.connect() as connection:
        outer = connection.begin()
        # Every commit inside the test only releases a savepoint; the outer transaction is rolled back.
        yield sessionmaker(bind=connection, join_transaction_mode="create_savepoint", expire_on_commit=False)
        outer.rollback()


@pytest.fixture
def db(session_factory: sessionmaker[Session]) -> Iterator[Session]:
    with session_factory() as session:
        yield session


@pytest.fixture
def boundaries() -> StaticBoundarySource:
    return StaticBoundarySource(FIXTURES / "boundaries.json")


@pytest.fixture
def llin_template(db: Session) -> CampaignTemplate:
    """Templates loaded from app/profiles/, returns the active LLIN one."""
    sync_definitions(db, get_settings())
    return next(t for t in active_templates(db) if t.code == "llin_mass_campaign")


@pytest.fixture
def file_store(tmp_path: Path) -> LocalFileStore:
    return LocalFileStore(tmp_path)


@pytest.fixture
def client(
    session_factory: sessionmaker[Session],
    boundaries: StaticBoundarySource,
    file_store: LocalFileStore,
    fake_llm: FakeLLM,
) -> Iterator[TestClient]:
    """The AI is "unavailable" until a test gives ``fake_llm`` its answers."""
    app = create_app(session_factory, boundaries, file_store, fake_llm)
    with TestClient(app) as test_client:
        app.state.population_grid = app.state.roofs = None  # whatever the .env of this computer says
        yield test_client


@pytest.fixture
def worldpop(client: TestClient) -> RasterGrid:
    """This server has a WorldPop file: the invented one of the story."""
    grid = RasterGrid(FIXTURES / "worldpop.asc", 2025)
    cast(FastAPI, client.app).state.population_grid = grid
    return grid


@pytest.fixture
def buildings(client: TestClient, tmp_path: Path) -> OpenBuildingsFile:
    """This server has a file with buildings: the invented one of the story."""
    invented_points.write(tmp_path)
    roofs = OpenBuildingsFile(tmp_path / invented_points.BUILDINGS, 2023)
    cast(FastAPI, client.app).state.roofs = roofs
    return roofs


@pytest.fixture
def plan_id(
    client: TestClient, session_factory: sessionmaker[Session], boundaries: StaticBoundarySource
) -> str:
    with session_factory() as db:
        return create_plan(db, boundaries, get_settings().hcm_tenant_id)


@pytest.fixture
def screen(client: TestClient, plan_id: str) -> Screen:
    return Screen(client, plan_id)


@pytest.fixture
def link_secret(monkeypatch: pytest.MonkeyPatch) -> None:
    """This server can make links for the field."""
    monkeypatch.setattr(get_settings(), "link_secret", SecretStr("invented-secret-only-for-the-tests-1"))


@pytest.fixture
def collecting(client: TestClient, link_secret: None) -> Collecting:
    """A plan of the test district that collects its data; nothing is chosen yet."""
    return Collecting.start(client)
