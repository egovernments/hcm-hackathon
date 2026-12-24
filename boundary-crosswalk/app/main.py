"""HTTP routes. Run with: uvicorn app.main:app"""

from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.cache import TreeCache
from app.db import ReadOnlyDatabase
from app.errors import CrosswalkError
from app.geometry import outlines
from app.hcm import HcmSource
from app.records import Observer, RoutedRecords, SeedRecords
from app.records_db import PostgresRecords
from app.schemas import (
    BrowseRequest,
    CompareRequest,
    ExamplesRequest,
    FootprintRequest,
    LocateRequest,
    MatchRequest,
    Signed,
    SignInRequest,
    TenantsRequest,
    TranslateRequest,
    describe_rejection,
)
from app.service import Crosswalk
from app.settings import DEPLOY_FILE, ROOT, Settings, load_settings
from app.signin import SignIn, caller_address
from app.sources import BoundarySource, RoutedSource, SeedSource, seed_tenants
from app.tree_db import DatabaseTrees

WEB = ROOT / "web"
# The page holds a sign-in token in memory, so it may run only its own scripts and styles,
# load nothing from another host, and may not be put inside another site's frame.
PAGE_HEADERS = {
    "Content-Security-Policy": (
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
        "connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; "
        "frame-ancestors 'none'"
    ),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-cache",
}
MADE_UP = "made up: seed data for demonstration, no real place, project, person or count"


def same_origin(request: Request) -> bool:
    """A sign-in may come only from this service's own page: not from another site's script
    or form. A browser says where a request comes from; a caller that says nothing is not a
    browser page and is let through to the other checks."""
    site = request.headers.get("sec-fetch-site")
    if site and site not in ("same-origin", "none"):
        return False
    origin = request.headers.get("origin")
    if not origin:
        return True
    host = request.headers.get("host", "")
    return origin.split("://", 1)[-1] == host


def create_app(
    settings: Settings | None = None,
    source: BoundarySource | None = None,
    sign_in: SignIn | None = None,
) -> FastAPI:
    settings = settings or load_settings(deploy_file=DEPLOY_FILE)
    logging.basicConfig(level=settings.log_level)
    # The HTTP client logs every request line at INFO: the HCM address, the tenant and, for
    # geometry, boundary codes in the query. None of that belongs in this service's log.
    for noisy in ("httpx", "httpcore"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    database = ReadOnlyDatabase(settings)
    seed, seed_records = SeedSource(settings.seed_dir), SeedRecords(settings.seed_dir)
    # Tenants answered from the seed files: all there are when there is no HCM, and with HCM
    # only when the setting keeps them available.
    served = not settings.live or settings.seed_with_hcm
    made_up = seed_tenants(settings.seed_dir) if served else frozenset()
    records = seed_records
    if source is None and settings.live:
        hcm = HcmSource(settings)
        copies = DatabaseTrees(settings, database, hcm)
        routes = dict.fromkeys(settings.database_tenants, copies)
        routes.update(dict.fromkeys(made_up, seed))  # a seed tenant is never real
        source = RoutedSource(hcm, routes) if routes else hcm
        records = RoutedRecords(
            PostgresRecords(settings, database), dict.fromkeys(made_up, seed_records)
        )
    source = source or seed
    cache = TreeCache(settings.tree_cache_max_trees, settings.tree_cache_seconds)
    service = Crosswalk(settings, source, cache, Observer(settings, records))
    service.seed_tenants = frozenset(made_up)
    sign_in = sign_in or SignIn(settings)
    service.sign_in_available = sign_in.available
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

    @app.middleware("http")
    async def page_headers(request: Request, call_next):
        response = await call_next(request)
        if request.url.path == "/" or request.url.path.startswith("/web/"):
            response.headers.update(PAGE_HEADERS)
        return response

    @app.get("/", include_in_schema=False)
    def page() -> FileResponse:
        return FileResponse(WEB / "index.html", media_type="text/html")

    app.mount("/web", StaticFiles(directory=WEB), name="web")

    @app.get("/health")
    def health() -> dict:
        return {
            "status": "ok",
            "dataFrom": source.name,
            # Made-up tenants answered from the seed files, with no sign-in asked.
            "seedTenants": sorted(made_up),
            "cachedTrees": len(cache.keys()),
            "cacheHits": cache.hits,
            "treeLoads": cache.loads,
        }

    def marked(request: Signed | ExamplesRequest, answer: dict) -> dict:
        """Every answer about a seed tenant says first that nothing in it is real."""
        if getattr(request, "includeOutlines", False) and getattr(request, "includeAtoms", False):
            answer = {**answer, "outlines": outlines(answer)}
        return {"dataIs": MADE_UP, **answer} if request.tenantId in made_up else answer

    # Plain functions, not coroutines: the HCM client blocks, so each runs on a worker thread.
    @app.post("/footprint")
    def footprint(request: FootprintRequest) -> dict:
        return marked(request, service.footprint(request))

    @app.post("/compare")
    def compare(request: CompareRequest) -> dict:
        return marked(request, service.compare(request))

    @app.post("/signin")
    def signin(request: Request, body: SignInRequest) -> JSONResponse:
        if not request.headers.get("content-type", "").startswith("application/json"):
            raise CrosswalkError(415, "JSON_ONLY", "Send the sign-in as JSON")
        if not same_origin(request):
            raise CrosswalkError(403, "OTHER_ORIGIN", "Sign in from this service's own page")
        address = caller_address(
            request.client.host if request.client else None,
            # Every X-Forwarded-For line, in order: a caller can send a line of their own,
            # and the proxy's entry is the last one whichever line it is on.
            ",".join(request.headers.getlist("x-forwarded-for")),
            settings.signin_proxy_hops,
        )
        answer = sign_in.sign_in(body.username, body.password, body.tenantId, address)
        return JSONResponse(answer, headers={"Cache-Control": "no-store", "Pragma": "no-cache"})

    @app.post("/tenants")
    def tenants(request: TenantsRequest) -> dict:
        return service.tenants(request)

    @app.post("/examples")
    def examples(request: ExamplesRequest) -> dict:
        return marked(request, service.examples(request))

    @app.post("/suggest")
    def suggest(request: Signed) -> dict:
        return marked(request, service.suggest(request))

    @app.post("/browse")
    def browse(request: BrowseRequest) -> dict:
        return marked(request, service.browse(request))

    @app.post("/locate")
    def locate(request: LocateRequest) -> dict:
        return marked(request, service.locate(request))

    @app.post("/match")
    def match(request: MatchRequest) -> dict:
        return marked(request, service.match(request))

    @app.post("/translate")
    def translate(request: TranslateRequest) -> dict:
        return marked(request, service.translate(request))

    return app


app = create_app()
