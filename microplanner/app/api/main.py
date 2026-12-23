"""HTTP API (thin). Business logic lives in ``services/``, never in routes.

Run: ``uv run uvicorn app.api.main:app --reload`` (needs the database: ``docker compose up -d db`` and
``uv run alembic upgrade head``). Docs at http://localhost:8000/docs.

Startup fails fast, with the fix in the message, when the database URL is missing, the database is
unreachable or not migrated, or a template file changed without a new version. Then the template files
are loaded into ``campaign_template`` (Ch 1).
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
from app.adapters.hcm.boundary import BoundarySource, HcmBoundarySource
from app.api.routes import microplans, pipeline_legacy
from app.core.config import ConfigurationError, get_settings
from app.core.errors import ConflictError, DomainError, InvalidInputError, NotFoundError
from app.services.templates.sync import sync_templates

log = logging.getLogger(__name__)

_STATUS = {
    NotFoundError: status.HTTP_404_NOT_FOUND,
    ConflictError: status.HTTP_409_CONFLICT,
    InvalidInputError: status.HTTP_422_UNPROCESSABLE_CONTENT,
}


def _hcm_boundaries() -> BoundarySource:
    s = get_settings()
    return HcmBoundarySource(s.hcm_base_url, s.hcm_tenant_id, s.hcm_hierarchy_type, s.hcm_auth_token)


def _prepare_database(factory: sessionmaker[Session]) -> None:
    try:
        with transaction(factory) as session:
            ensure_schema_current(session.connection())
            for result in sync_templates(session, get_settings().profiles_dir):
                log.info("template %s v%s: %s", result.code, result.version, result.outcome)
    except OperationalError as exc:
        reason = str(exc.orig).splitlines()[0] if exc.orig else exc.__class__.__name__
        raise ConfigurationError(
            f"Cannot reach the database ({reason}). Is it running? docker compose up -d db"
        ) from exc


def create_app(
    session_factory: sessionmaker[Session] | None = None,
    boundaries: BoundarySource | None = None,
) -> FastAPI:
    """Tests pass their own session factory (test database) and a static boundary tree.

    The database connection is made on startup, not on import, so importing the app needs no database.
    """

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        if app.state.session_factory is None:
            app.state.session_factory = make_session_factory()
        _prepare_database(app.state.session_factory)
        yield

    app = FastAPI(title="Smart Microplanning Tool", version="0.1.0", lifespan=lifespan)
    app.state.session_factory = session_factory
    app.state.boundaries = boundaries or _hcm_boundaries()

    @app.exception_handler(DomainError)
    async def domain_error(_: Request, exc: DomainError) -> JSONResponse:
        code = next((c for kind, c in _STATUS.items() if isinstance(exc, kind)), status.HTTP_400_BAD_REQUEST)
        return JSONResponse({"detail": str(exc)}, status_code=code)

    @app.exception_handler(RequestValidationError)
    async def invalid_request(_: Request, exc: RequestValidationError) -> JSONResponse:
        # Say which field is wrong and why, but never echo the rejected value: it may be personal data.
        errors = [{k: v for k, v in e.items() if k in ("type", "loc", "msg")} for e in exc.errors()]
        return JSONResponse({"detail": errors}, status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)

    @app.exception_handler(httpx.HTTPError)
    async def hcm_failed(_: Request, exc: httpx.HTTPError) -> JSONResponse:
        # Details go to the log only; the caller gets a generic message (no internal URLs or payloads).
        log.warning("HCM call failed: %s", exc)
        return JSONResponse({"detail": "The HCM request failed"}, status_code=status.HTTP_502_BAD_GATEWAY)

    @app.get("/health", tags=["health"])
    def health() -> dict[str, str]:
        return {"status": "ok"}

    app.include_router(microplans.router)
    app.include_router(pipeline_legacy.router)
    return app


logging.basicConfig(level=get_settings().log_level)
app = create_app()
