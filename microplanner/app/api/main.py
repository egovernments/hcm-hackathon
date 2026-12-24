"""HTTP API (thin). Business logic lives in ``services/``, never in routes.

Run: ``uv run uvicorn app.api.main:app --reload`` (needs the database: ``docker compose up -d db`` and
``uv run alembic upgrade head``). Docs at http://localhost:8000/docs.

Startup fails fast, with the fix in the message, when the database URL is missing, the database is
unreachable or not migrated, HCM's tables are not in it, the WorldPop, buildings or boundary file can't be
used, a public server has no access password, or a template file changed without a new version. Then the
template files are loaded into ``campaign_template`` (Ch 1).
"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.migrate import ensure_schema_current
from app.adapters.db.session import make_session_factory, transaction
from app.adapters.geo import PopulationGrid, RoofSource, build_population_grid, build_roof_source
from app.adapters.hcm.boundary import BoundarySource, HcmResponseError, boundaries_from_file
from app.adapters.hcm.tables import HcmData, HcmTables
from app.adapters.llm import LLMProvider, build_llm
from app.adapters.storage import FileStore, LocalFileStore
from app.api.access import SharedPassword
from app.api.routes import (
    assistant,
    buildings,
    collection,
    fill,
    final,
    hcm_export,
    mapping,
    microplans,
    outside_data,
    plan,
    uploads,
)
from app.api.routes import boundaries as boundaries_routes
from app.core.config import ConfigurationError, get_settings
from app.core.errors import ConflictError, DomainError, InvalidInputError, NotFoundError, TooLargeError
from app.services.master_data import sync_definitions

log = logging.getLogger(__name__)

_STATUS = {
    NotFoundError: status.HTTP_404_NOT_FOUND,
    ConflictError: status.HTTP_409_CONFLICT,
    TooLargeError: status.HTTP_413_CONTENT_TOO_LARGE,
    InvalidInputError: status.HTTP_422_UNPROCESSABLE_CONTENT,
}

# A request may be this much larger than the largest file: the form fields and separators around it.
FORM_OVERHEAD_BYTES = 64 * 1024


def _prepare_database(factory: sessionmaker[Session]) -> None:
    try:
        with transaction(factory) as session:
            ensure_schema_current(session.connection())
            for result in sync_definitions(session, get_settings()):
                log.info("%s %s v%s: %s", result.file, result.code, result.version, result.outcome)
    except OperationalError as exc:
        reason = str(exc.orig).splitlines()[0] if exc.orig else exc.__class__.__name__
        raise ConfigurationError(
            f"Cannot reach the database ({reason}). Is it running? docker compose up -d db"
        ) from exc


def create_app(
    session_factory: sessionmaker[Session] | None = None,
    boundaries: BoundarySource | None = None,
    file_store: FileStore | None = None,
    llm: LLMProvider | None = None,
    *,
    population_grid: PopulationGrid | None = None,
    roofs: RoofSource | None = None,
    hcm: HcmData | None = None,
) -> FastAPI:
    """Tests pass their own session factory (test database), boundary tree, temporary store and fake AI.

    Without a boundary tree and a file of one, the boundaries, households and outlines come from HCM's tables.

    The database connection is made on startup, not on import, so importing the app needs no database.
    """

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        if app.state.session_factory is None:
            app.state.session_factory = make_session_factory()
        if app.state.population_grid is None:
            app.state.population_grid = build_population_grid(settings)
        if app.state.roofs is None:
            app.state.roofs = build_roof_source(settings)
        _prepare_database(app.state.session_factory)
        if app.state.boundaries is None:
            tables = HcmTables(app.state.session_factory, settings)
            tables.check()
            app.state.boundaries = app.state.hcm = tables
        yield

    settings = get_settings()
    app = FastAPI(
        title="Smart Microplanning Tool",
        version="0.1.0",
        lifespan=lifespan,
        # Refuses a larger body while it arrives; our own checks only run once all of it is read.
        max_body_size=settings.max_upload_bytes + FORM_OVERHEAD_BYTES,
    )
    if password := settings.required_access_password():
        app.add_middleware(SharedPassword, password=password)
    app.state.session_factory = session_factory
    app.state.boundaries = boundaries or boundaries_from_file(settings)
    app.state.hcm = hcm
    app.state.file_store = file_store or LocalFileStore(settings.storage_dir)
    app.state.llm = llm or build_llm()
    app.state.population_grid = population_grid
    app.state.roofs = roofs

    @app.exception_handler(DomainError)
    async def domain_error(_: Request, exc: DomainError) -> JSONResponse:
        code = next((c for kind, c in _STATUS.items() if isinstance(exc, kind)), status.HTTP_400_BAD_REQUEST)
        return JSONResponse({"detail": str(exc)}, status_code=code)

    @app.exception_handler(RequestValidationError)
    async def invalid_request(_: Request, exc: RequestValidationError) -> JSONResponse:
        # Say which field is wrong and why, but never echo the rejected value: it may be personal data.
        errors = [{k: v for k, v in e.items() if k in ("type", "loc", "msg")} for e in exc.errors()]
        return JSONResponse({"detail": errors}, status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)

    @app.exception_handler(HcmResponseError)
    @app.exception_handler(httpx.HTTPError)
    async def hcm_failed(_: Request, exc: Exception) -> JSONResponse:
        # Details go to the log only; the caller gets a generic message (no internal URLs or payloads).
        log.warning("HCM call failed: %s", exc)
        return JSONResponse({"detail": "The HCM request failed"}, status_code=status.HTTP_502_BAD_GATEWAY)

    @app.get("/health", tags=["health"])
    def health() -> dict[str, str]:
        return {"status": "ok"}

    app.include_router(microplans.router)
    app.include_router(uploads.router)
    app.include_router(mapping.router)
    app.include_router(boundaries_routes.areas)
    app.include_router(boundaries_routes.router)
    app.include_router(plan.router)
    app.include_router(outside_data.router)
    app.include_router(buildings.router)
    app.include_router(final.router)
    app.include_router(hcm_export.router)
    app.include_router(collection.router)
    app.include_router(fill.router)
    app.include_router(assistant.router)
    return app


logging.basicConfig(level=get_settings().log_level)
app = create_app()
