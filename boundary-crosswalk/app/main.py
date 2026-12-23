"""HTTP routes. Run with: uvicorn app.main:app"""

from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.cache import TreeCache
from app.db import ReadOnlyDatabase
from app.errors import CrosswalkError
from app.hcm import HcmSource
from app.records import Observer, SeedRecords
from app.records_db import PostgresRecords
from app.schemas import (
    CompareRequest,
    FootprintRequest,
    LocateRequest,
    TranslateRequest,
    describe_rejection,
)
from app.service import Crosswalk
from app.settings import DEPLOY_FILE, Settings, load_settings
from app.sources import BoundarySource, SeedSource
from app.tree_db import DatabaseTrees, RoutedSource


def create_app(settings: Settings | None = None, source: BoundarySource | None = None) -> FastAPI:
    settings = settings or load_settings(deploy_file=DEPLOY_FILE)
    logging.basicConfig(level=settings.log_level)
    database = ReadOnlyDatabase(settings)
    if source is None and settings.live:
        source = HcmSource(settings)
        if settings.database_tenants:
            source = RoutedSource(settings, source, DatabaseTrees(settings, database, source))
    source = source or SeedSource(settings.seed_dir)
    cache = TreeCache(settings.tree_cache_max_trees, settings.tree_cache_seconds)
    records = (
        PostgresRecords(settings, database) if settings.live else SeedRecords(settings.seed_dir)
    )
    service = Crosswalk(settings, source, cache, Observer(settings, records))
    app = FastAPI(title="Boundary crosswalk", version="0.1.0")

    @app.exception_handler(CrosswalkError)
    def crosswalk_error(request: Request, error: CrosswalkError) -> JSONResponse:
        return JSONResponse(
            status_code=error.status,
            content={"error": {"code": error.code, "message": error.message}},
        )

    @app.exception_handler(RequestValidationError)
    def rejected(request: Request, error: RequestValidationError) -> JSONResponse:
        """The framework's own answer repeats the rejected input, which for a body-level
        error is the whole body: the caller's sign-in token and any coordinates. This one
        says where and why, and nothing of what was sent."""
        content = {
            "error": {
                "code": "INVALID_REQUEST",
                "message": "the request was not accepted",
                "details": describe_rejection(error.errors()),
            }
        }
        return JSONResponse(status_code=422, content=content)

    @app.get("/health")
    def health() -> dict:
        return {
            "status": "ok",
            "dataFrom": source.name,
            "cachedTrees": len(cache.keys()),
            "cacheHits": cache.hits,
            "treeLoads": cache.loads,
        }

    # Plain functions, not coroutines: the HCM client blocks, so each runs on a worker thread.
    @app.post("/footprint")
    def footprint(request: FootprintRequest) -> dict:
        return service.footprint(request)

    @app.post("/compare")
    def compare(request: CompareRequest) -> dict:
        return service.compare(request)

    @app.post("/locate")
    def locate(request: LocateRequest) -> dict:
        return service.locate(request)

    @app.post("/translate")
    def translate(request: TranslateRequest) -> dict:
        return service.translate(request)

    return app


app = create_app()
