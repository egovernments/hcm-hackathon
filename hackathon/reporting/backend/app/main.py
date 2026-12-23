"""HTTP API, and the screen built from ../frontend. Stage 1: no sign-in, so run it on localhost only."""

import threading
import uuid
from collections import OrderedDict
from datetime import date
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, Header, HTTPException, Response
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import agent, catalog, config, export, report, scope
from .clickhouse import ClickHouseError
from .spec import ReportSpec

STATIC = Path(__file__).parent / "static"  # filled by the Docker build
SECURITY_HEADERS = {
    # The DIGIT components add their own style tags and inline images; scripts stay same-origin only.
    "Content-Security-Policy": (
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; "
        "frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    ),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
}

app = FastAPI(title="Agentic Reporting Layer", docs_url=None, redoc_url=None, openapi_url=None)
# Refuse other host names, so a web page cannot reach this server by DNS rebinding.
app.add_middleware(TrustedHostMiddleware, allowed_hosts=config.ALLOWED_HOSTS)
# The screen's script is large; compressed it is about a third of the size.
app.add_middleware(GZipMiddleware, minimum_size=1024)
# The folder is absent when the tests run without a build.
app.mount("/static", StaticFiles(directory=STATIC, check_dir=False), name="static")


@app.middleware("http")
async def secure_headers(request, call_next):
    response = await call_next(request)
    response.headers.update(SECURITY_HEADERS)
    if not request.url.path.startswith("/static"):
        response.headers["Cache-Control"] = "no-store"  # reports can hold personal data
    return response


MAX_SESSIONS = 200
sessions: "OrderedDict[str, dict]" = OrderedDict()
sessions_lock = threading.Lock()


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    session_id: str | None = None
    current_spec: ReportSpec | None = None


def _session(session_id: str | None, chosen: tuple[str, str]) -> tuple[str, dict]:
    with sessions_lock:
        # A conversation belongs to one campaign: changing it starts a new one.
        if session_id not in sessions or sessions[session_id]["scope"] != chosen:
            session_id = uuid.uuid4().hex
            sessions[session_id] = {"lock": threading.Lock(), "scope": chosen}
            while len(sessions) > MAX_SESSIONS:
                sessions.popitem(last=False)
        sessions.move_to_end(session_id)
        return session_id, sessions[session_id]


def _guard(action):
    try:
        return action()
    except (report.ReportError, ValueError) as exc:
        raise HTTPException(422, str(exc)) from exc
    except (ClickHouseError, agent.AgentError) as exc:
        raise HTTPException(503, str(exc)) from exc


@app.get("/")
def page():
    return FileResponse(STATIC / "index.html")


@app.get("/datasets")
def datasets():
    return [
        {"key": key, "label": label, "columns": catalog.as_dicts(columns)}
        for key, (label, columns) in catalog.DATASETS.items()
    ]


Tenant = Header(default=None, alias="X-Tenant-Id")
Campaign = Header(default=None, alias="X-Campaign-Number")


@app.get("/campaigns")
def campaigns(tenant: str | None = Tenant):
    """The campaigns a tenant can choose from. When sign-in exists, limit this to the user's own."""
    return _guard(lambda: report.list_campaigns(scope.tenant_only(tenant)))


@app.get("/campaign")
def campaign(tenant: str | None = Tenant, number: str | None = Campaign):
    """Check a tenant and campaign, and say what they cover."""

    def action():
        chosen = scope.use(tenant, number)
        info = report.campaign_info()
        return {
            "tenant": chosen[0],
            "campaign": chosen[1],
            **info,
            "countries": report.find_areas("country"),
            "states": report.find_areas("state"),
        }

    return _guard(action)


@app.post("/chat")
def chat(request: ChatRequest, tenant: str | None = Tenant, number: str | None = Campaign):
    chosen = _guard(lambda: scope.use(tenant, number))
    session_id, session = _session(request.session_id, chosen)
    spec = request.current_spec.model_dump(mode="json") if request.current_spec else None
    with session["lock"]:
        reply = _guard(lambda: agent.chat(session, request.message, spec))
    return {"session_id": session_id, **reply}


@app.post("/reports/preview")
def preview(spec: ReportSpec, tenant: str | None = Tenant, number: str | None = Campaign):
    return _guard(lambda: (scope.use(tenant, number), agent.preview(spec))[1])


@app.post("/reports/run")
def run(spec: ReportSpec, tenant: str | None = Tenant, number: str | None = Campaign):
    return _guard(lambda: (scope.use(tenant, number), agent.engine(spec).run(spec))[1])


@app.post("/reports/export")
def export_report(
    spec: ReportSpec,
    format: Literal["csv", "xlsx"] = "xlsx",
    tenant: str | None = Tenant,
    number: str | None = Campaign,
):
    """The report as a file. It is run again here, so the same masking and limits apply."""
    source = agent.engine(spec)
    everything = getattr(source, "run_all", source.run)  # a list shows one page on screen; the file has it all
    result = _guard(lambda: (scope.use(tenant, number), everything(spec))[1])
    build, media_type = export.FORMATS[format]
    # The name holds no campaign number or typed text.
    name = f"{result['spec']['dataset']}-{date.today()}.{format}"
    return Response(
        build(result), media_type=media_type, headers={"Content-Disposition": f'attachment; filename="{name}"'}
    )
