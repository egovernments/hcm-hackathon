"""HTTP API and the test chat page. Stage 1: no sign-in, so run it on localhost only."""
import threading
import uuid
from collections import OrderedDict
from pathlib import Path

from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from . import agent, catalog, report, scope
from .clickhouse import ClickHouseError
from .spec import ReportSpec

app = FastAPI(title="Agentic Reporting Layer")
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
    return FileResponse(Path(__file__).parent / "static" / "index.html")


@app.get("/datasets")
def datasets():
    return [{"key": key, "label": label, "columns": catalog.as_dicts(columns)}
            for key, (label, columns) in catalog.DATASETS.items()]


Tenant = Header(default=None, alias="X-Tenant-Id")
Campaign = Header(default=None, alias="X-Campaign-Number")


@app.get("/campaign")
def campaign(tenant: str | None = Tenant, number: str | None = Campaign):
    """Check a tenant and campaign, and say what they cover."""
    def action():
        chosen = scope.use(tenant, number)
        info = report.campaign_info()
        return {"tenant": chosen[0], "campaign": chosen[1], **info,
                "countries": report.find_areas("country"), "states": report.find_areas("state")}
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
