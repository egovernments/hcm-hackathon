"""HTTP API of the integrated-delivery service."""
import hmac
import time
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

import httpx
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from . import console_auth, grid, planner, sources
from .config import load_settings
from .domain import ASSIGNED, DELIVERED_STATUSES, DONE, HCM_STATUSES, REASONS
from .hcm import HcmClient, HcmError

settings = load_settings()
state = sources.load(settings)
app = FastAPI(title="Integrated delivery", version="0.1.0")
# The web interface is served from this same address, so no other origin is allowed unless one is listed.
if settings.allowed_origins:
    app.add_middleware(CORSMiddleware, allow_origins=list(settings.allowed_origins),
                       allow_methods=["GET", "POST", "PUT"],
                       allow_headers=["Content-Type", "X-Programme-Id", "X-Access-Key", "X-Console-Token"])

_API_ROOTS = {"programmes", "area", "possible-same-household", "requests", "plan", "tasks", "workers", "facilities",
              "coverage", "events", "telemetry", "reset", "docs", "redoc", "openapi.json"}


_sessions = None


def console_sessions():
    """One checker for the running settings; made again when the settings change (tests swap them)."""
    global _sessions
    if _sessions is None or _sessions[0] is not settings:
        _sessions = (settings, console_auth.ConsoleSessions(settings))
    return _sessions[1]


@app.middleware("http")
async def access_key(request: Request, call_next):
    """When ACCESS_KEY is set, every API call must carry it, or, with CONSOLE_SIGNIN=1, the token of a
    signed-in HCM console user. The pages themselves and /health stay open."""
    root = request.scope["path"].strip("/").split("/")[0]      # the path the router uses, not one rebuilt from the Host header
    if settings.access_key and root in _API_ROOTS and request.method != "OPTIONS":
        if not hmac.compare_digest(request.headers.get("x-access-key", ""), settings.access_key):
            token = request.headers.get("x-console-token", "")
            if not (settings.console_signin and token):
                return JSONResponse({"detail": "Access key needed"}, status_code=401)
            verdict = await run_in_threadpool(console_sessions().check, token)
            if verdict == console_auth.UNAVAILABLE:
                return JSONResponse({"detail": "The console sign-in could not be confirmed with HCM. Try again in a moment."},
                                    status_code=503)
            if verdict != console_auth.OK:
                return JSONResponse({"detail": "Console session not accepted"}, status_code=401)
            if root == "reset":      # clearing everything needs the access key, whoever is signed in
                return JSONResponse({"detail": "Clearing all requests needs the access key"}, status_code=403)
    return await call_next(request)


def reset_state() -> None:
    """Reload the data source and drop requests, tasks and visits. Used by tests and the demo script."""
    global state
    state = sources.load(settings)


class RequestIn(BaseModel):
    programme_id: str
    start_date: str = Field(description="First day of the delivery window, YYYY-MM-DD")
    days: int = Field(default=3, ge=1, le=31)
    boundary_codes: list | None = Field(default=None, description="The programme's own boundary codes; default: all of them")
    cells: list | None = Field(default=None, description="H3 cells at the working resolution, instead of boundary codes")
    note: str = ""


class RequestEdit(BaseModel):
    start_date: str | None = None
    days: int | None = Field(default=None, ge=1, le=31)
    note: str | None = None
    status: str | None = Field(default=None, pattern="^(OPEN|CANCELLED)$")


class PlanIn(BaseModel):
    start_date: str | None = None
    days: int | None = Field(default=None, ge=1, le=31)


class OutcomeIn(BaseModel):
    status: str
    date: str | None = None


class ViewIn(BaseModel):
    supervisor_id: str
    view: str = Field(pattern="^(combined|single)$")
    programmes: int = Field(ge=1, description="How many programmes this supervisor has access to")


def _programme(programme_id: str):
    if programme_id not in state.programmes:
        raise HTTPException(404, f"No programme '{programme_id}'")
    return state.programmes[programme_id]


def _own(req, caller: str | None):
    if caller != req.programme_id:
        raise HTTPException(403, "A programme can change only its own requests. Send its id in X-Programme-Id.")


def _request_out(req) -> dict:
    return {"id": req.id, "programme_id": req.programme_id, "start_date": req.start_date, "days": req.days,
            "cells": len(req.cells), "note": req.note, "status": req.status, "created_by": req.created_by,
            "feasibility": planner.feasibility(state, req.id)}


def _task_out(t) -> dict:
    return {"id": t.id, "programme_id": t.programme_id, "intervention": t.intervention, "household_id": t.household_id,
            "member_id": t.member_id, "product": t.product, "quantity": t.quantity, "state": t.state,
            "reason": t.reason, "reason_meaning": REASONS.get(t.reason), "worker_id": t.worker_id, "date": t.date,
            "visit_id": t.visit_id, "hcm_status": t.hcm_status, "hcm_task_id": t.hcm_task_id, "hcm_stored": t.hcm_stored}


@app.get("/health")
def health():
    return {"ok": True, "data_source": settings.data_source, "note": state.source_note,
            "hcm_write": settings.hcm_write, "households": len(state.households),
            "access_key_needed": bool(settings.access_key), "reset_allowed": _reset_allowed(),
            "console_signin": settings.console_signin, "hcm_url_set": bool(settings.hcm_url),
            "console_signin_note": ("HCM_URL or the HCM tenant is not set, so console sign-ins cannot be confirmed."
                                    if settings.console_signin and not (settings.hcm_url and settings.hcm_tenant) else "")}


def _reset_allowed() -> bool:
    return settings.allow_reset and not settings.hcm_write


def _window(start_date: str, days: int) -> None:
    """Refuse a window that is not a real run of dates near today, before anything is stored."""
    try:
        first = date.fromisoformat(start_date)
        first + timedelta(days=days)
    except (ValueError, OverflowError, TypeError):
        raise HTTPException(400, "start_date must be YYYY-MM-DD") from None
    if abs((first - date.today()).days) > 366:
        raise HTTPException(400, "start_date must be within a year of today")


@app.post("/reset")
def reset():
    """Drop every request, task and visit and load the area again. For demos; off unless ALLOW_RESET=1."""
    if not _reset_allowed():
        raise HTTPException(403, "Reset is switched off")
    reset_state()
    return {"ok": True}


@app.get("/programmes")
def programmes():
    return [{"id": p.id, "name": p.name, "intervention": p.intervention, "hierarchy_type": p.hierarchy_type,
             "beneficiary_type": p.beneficiary_type, "needs_cold_chain": p.needs_cold_chain, "rules": p.rules,
             "boundaries": {code: len(cells) for code, cells in p.boundaries.items()},
             "hcm_project_id": p.hcm_project_id} for p in state.programmes.values()]


@app.get("/area")
def area(res: int = grid.WORK_RES, programme_id: str | None = None):
    """The common grid: for each cell, which programmes cover it and how many households it holds. No points."""
    if res not in (grid.OVERVIEW_RES, grid.WORK_RES):
        raise HTTPException(400, f"res must be {grid.OVERVIEW_RES} or {grid.WORK_RES}")
    cover, homes = defaultdict(set), defaultdict(int)
    for p in state.programmes.values():
        if programme_id and p.id != programme_id:
            continue
        for code, cells in p.boundaries.items():
            for c in cells:
                cover[grid.parent(c, res) if res != grid.WORK_RES else c].add((p.id, code))
    for h in state.households.values():
        homes[grid.parent(h.cell, res) if res != grid.WORK_RES else h.cell] += 1
    progress = defaultdict(lambda: defaultdict(int))
    for t in state.tasks.values():
        if (programme_id and t.programme_id != programme_id) or state.requests[t.request_id].status != "OPEN" \
                or t.reason == "OUTSIDE_AREA":
            continue
        c = state.households[t.household_id].cell
        key = "delivered" if t.hcm_status in DELIVERED_STATUSES else "not_placed" if t.state == "UNASSIGNED" else "planned"
        progress[grid.parent(c, res) if res != grid.WORK_RES else c][key] += 1
    return {"resolution": res, "cells": [
        {"cell": c, "outline": grid.boundary_of(c), "programmes": sorted({p for p, _ in pairs}),
         "boundaries": [{"programme_id": p, "code": code} for p, code in sorted(pairs)], "households": homes.get(c, 0),
         "tasks": {k: progress[c].get(k, 0) for k in ("planned", "delivered", "not_placed")}}
        for c, pairs in sorted(cover.items())]}


@app.get("/possible-same-household")
def possible_same_household():
    """Records from different programmes that share a 20 m cell. Candidates for a person to confirm, not matches."""
    by_cell = defaultdict(list)
    for h in state.households.values():
        by_cell[h.match_cell].append(h)
    return [{"cell": c, "households": [{"id": h.id, "source_programme": h.source_programme} for h in hs]}
            for c, hs in by_cell.items() if len({h.source_programme for h in hs}) > 1]


@app.get("/requests")
def list_requests():
    return [_request_out(r) for r in state.requests.values()]


@app.post("/requests", status_code=201)
def create_request(body: RequestIn, x_programme_id: str | None = Header(default=None)):
    programme = _programme(body.programme_id)
    if x_programme_id != programme.id:
        raise HTTPException(403, "A programme can post only its own requests. Send its id in X-Programme-Id.")
    _window(body.start_date, body.days)
    if body.cells:
        cells = set(body.cells)
    else:
        codes = body.boundary_codes or list(programme.boundaries)
        unknown = [c for c in codes if c not in programme.boundaries]
        if unknown:
            raise HTTPException(400, f"Not this programme's boundary codes: {unknown}")
        cells = set().union(*[programme.boundaries[c] for c in codes])
    req = planner.post_request(state, programme.id, cells, body.start_date, body.days, x_programme_id, body.note)
    planner.plan(state)
    return _request_out(req)


@app.put("/requests/{request_id}")
def edit_request(request_id: str, body: RequestEdit, x_programme_id: str | None = Header(default=None)):
    if request_id not in state.requests:
        raise HTTPException(404, f"No request '{request_id}'")
    req = state.requests[request_id]
    _own(req, x_programme_id)
    _window(body.start_date or req.start_date, body.days or req.days)
    for name in ("start_date", "days", "note", "status"):
        value = getattr(body, name)
        if value is not None:
            setattr(req, name, value)
    planner.log(state, "request_edited", request_id=req.id)
    planner.plan(state)
    return _request_out(req)


@app.get("/requests/{request_id}/feasibility")
def request_feasibility(request_id: str):
    if request_id not in state.requests:
        raise HTTPException(404, f"No request '{request_id}'")
    return planner.feasibility(state, request_id)


@app.post("/plan")
def run_plan(body: PlanIn | None = None):
    body = body or PlanIn()
    try:
        return planner.plan(state, body.start_date, body.days)
    except ValueError:
        raise HTTPException(400, "start_date must be YYYY-MM-DD") from None


@app.get("/tasks")
def list_tasks(programme_id: str | None = None, state_is: str | None = None):
    return [_task_out(t) for t in state.tasks.values()
            if (not programme_id or t.programme_id == programme_id) and (not state_is or t.state == state_is)]


@app.get("/workers")
def workers():
    load = defaultdict(lambda: defaultdict(int))
    for v in state.visits.values():
        load[v.worker_id][v.date] += 1
    return [{"id": w.id, "role": w.role, "interventions": w.interventions, "transport": w.transport,
             "range_km": w.range_km, "cold_chain": w.cold_chain, "carry_capacity": w.carry_capacity,
             "max_visits_per_day": w.max_visits_per_day, "visits_by_day": dict(load[w.id])}
            for w in state.workers.values()]


@app.get("/workers/{worker_id}/tasks")
def worker_tasks(worker_id: str, on: str | None = None):
    """One task list for the worker, across every programme, in visiting order."""
    if worker_id not in state.workers:
        raise HTTPException(404, f"No worker '{worker_id}'")
    visits = sorted((v for v in state.visits.values() if v.worker_id == worker_id and (not on or v.date == on)),
                    key=lambda v: (v.date, v.order))
    out = []
    for v in visits:
        h = state.households[v.household_id]
        out.append({"visit_id": v.id, "date": v.date, "order": v.order, "household_id": h.id,
                    "cell": h.cell, "member_count": h.member_count,
                    "pick_up": [{**p, "facility_name": state.facilities[p["facility_id"]].name} for p in v.pickups],
                    "tasks": [_task_out(state.tasks[i]) for i in v.task_ids]})
    return {"worker_id": worker_id, "visits": out}


@app.get("/facilities")
def facilities():
    reserved = defaultdict(lambda: defaultdict(float))
    for v in state.visits.values():
        for p in v.pickups:
            reserved[p["facility_id"]][p["product"]] += p["quantity"]
    return [{"id": f.id, "name": f.name, "kind": f.kind, "cell": grid.cell(f.lat, f.lon),
             "location_estimated": f.location_estimated,
             "stock": [{"product": k, "available": q, "reserved": reserved[f.id].get(k, 0)} for k, q in f.stock.items()]}
            for f in state.facilities.values()]


@app.post("/tasks/{task_id}/outcome")
def task_outcome(task_id: str, body: OutcomeIn):
    if task_id not in state.tasks:
        raise HTTPException(404, f"No task '{task_id}'")
    if body.status not in HCM_STATUSES:
        raise HTTPException(400, f"status must be one of HCM's task statuses: {sorted(HCM_STATUSES)}")
    task = state.tasks[task_id]
    if task.state == DONE:
        raise HTTPException(409, "This task already has a result")
    if task.state != ASSIGNED:
        raise HTTPException(409, "Only an assigned task can be completed")
    on = body.date or date.today().isoformat()
    try:
        date.fromisoformat(on)
    except ValueError:
        raise HTTPException(400, "date must be YYYY-MM-DD") from None
    planner.record_outcome(state, task_id, body.status, on)
    programme = state.programmes[task.programme_id]
    if settings.hcm_write and programme.hcm_project_id:
        _save_to_hcm(task, programme, on)
    return _task_out(task)


def _save_to_hcm(task, programme, on: str) -> None:
    household = state.households[task.household_id]
    member = next((m for m in household.members if m.id == task.member_id), None)
    variant = programme.hcm_variants.get(task.product) or task.product_variant_id
    if member is None or not variant:
        task.hcm_stored = False      # household-level deliveries are not written yet: the member link is unsolved
        return
    born = date.fromisoformat(on)
    months = member.age_months or 0
    year, month = born.year - (months // 12), born.month - (months % 12)
    if month < 1:
        year, month = year - 1, month + 12
    # the live HCM is another tenant with its own boundary codes; the planning-side code would be refused there
    code = programme.hcm_boundary_code or next((c for c, cells in programme.boundaries.items() if household.cell in cells), None)
    try:
        saved = HcmClient(settings).save_delivery(
            programme.hcm_project_id, code, variant, task.quantity, task.hcm_status,
            f"01/{month:02d}/{year}", member.gender, int(time.time() * 1000))
        task.hcm_task_id, task.hcm_stored = saved["task_id"], saved["stored"]
    except (HcmError, httpx.HTTPError, KeyError, ValueError) as err:      # the result is kept here either way
        task.hcm_stored = False
        planner.log(state, "hcm_write_failed", task_id=task.id, error=str(err)[:200])


@app.get("/coverage")
def coverage():
    return planner.coverage(state)


@app.post("/events/view")
def view_opened(body: ViewIn):
    planner.log(state, "view_opened", supervisor_id=body.supervisor_id, view=body.view, programmes=body.programmes)
    return {"ok": True}


@app.get("/telemetry")
def telemetry():
    return planner.telemetry(state)


# The web interface, served from the same address as the API. Registered last so API routes win.
_WEB = next((d for d in (Path(__file__).resolve().parents[1] / "web", Path(__file__).resolve().parents[2] / "web")
             if d.is_dir()), None)
if _WEB:
    app.mount("/", StaticFiles(directory=_WEB, html=True), name="web")
