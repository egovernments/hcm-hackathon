"""HTTP API (thin). Business logic lives in the graph and the pure modules, never in routes.

Flow (D13): POST /plans -> POST /plans/{id}/files (runs until the first human checkpoint)
-> POST /plans/{id}/resume (answer the checkpoint) ... -> GET /plans/{id}/package

TODO(api owner): persistence (Postgres checkpointer), auth, list plans, scenario & command endpoints
for the UI, copilot chat endpoint.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, UploadFile
from langgraph.types import Command
from pydantic import BaseModel

from microplanner.adapters.hcm.boundary import HcmBoundarySource
from microplanner.adapters.llm import build_llm
from microplanner.core.config import get_settings
from microplanner.pipeline.builder import build_graph
from microplanner.pipeline.deps import Deps
from microplanner.utils.ids import new_id, sha256_bytes

logging.basicConfig(level=get_settings().log_level)
app = FastAPI(title="Smart Microplanning Tool", version="0.1.0")

_settings = get_settings()
_graph = build_graph(
    Deps(
        llm=build_llm(),
        boundaries=HcmBoundarySource(
            _settings.hcm_base_url,
            _settings.hcm_tenant_id,
            _settings.hcm_hierarchy_type,
            _settings.hcm_auth_token,
        ),
    )
)
_plans: dict[str, dict[str, Any]] = {}  # TODO: move to the database


class CreatePlan(BaseModel):
    name: str
    campaign_type: str = "llin_mass_campaign"
    scope_boundary_code: str


def _cfg(plan_id: str) -> dict[str, Any]:
    return {"configurable": {"thread_id": plan_id}}


def _status(plan_id: str) -> dict[str, Any]:
    snap = _graph.get_state(_cfg(plan_id))
    if snap.interrupts:
        return {"plan_id": plan_id, "status": "waiting_for_user", "checkpoint": snap.interrupts[0].value}
    done = not snap.next
    return {
        "plan_id": plan_id,
        "status": "done" if done else "running",
        "issues": snap.values.get("issues", []),
    }


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/plans")
def create_plan(body: CreatePlan) -> dict[str, Any]:
    plan_id = new_id("P")
    _plans[plan_id] = {
        "plan_id": plan_id,
        "plan_name": body.name,
        "tenant_id": _settings.hcm_tenant_id,
        "campaign_type": body.campaign_type,
        "scope_boundary_code": body.scope_boundary_code,
    }
    return {"plan_id": plan_id}


@app.post("/plans/{plan_id}/files")
async def upload_files(plan_id: str, files: list[UploadFile]) -> dict[str, Any]:
    if plan_id not in _plans:
        raise HTTPException(404, "unknown plan")
    folder = _settings.upload_dir / plan_id
    folder.mkdir(parents=True, exist_ok=True)
    stored = []
    for f in files:
        data = await f.read()
        file_id = new_id("F")
        path = folder / f"{file_id}{Path(f.filename or '').suffix}"
        path.write_bytes(data)
        stored.append(
            {"file_id": file_id, "filename": f.filename, "path": str(path), "sha256": sha256_bytes(data)}
        )
    _graph.invoke({**_plans[plan_id], "files": stored, "issues": [], "events": []}, _cfg(plan_id))
    return _status(plan_id)


@app.post("/plans/{plan_id}/resume")
def resume(plan_id: str, answer: dict[str, Any]) -> dict[str, Any]:
    _graph.invoke(Command(resume=answer), _cfg(plan_id))
    return _status(plan_id)


@app.get("/plans/{plan_id}")
def get_plan(plan_id: str) -> dict[str, Any]:
    return _status(plan_id)


@app.get("/plans/{plan_id}/package")
def get_package(plan_id: str) -> dict[str, Any]:
    package = _graph.get_state(_cfg(plan_id)).values.get("package")
    if not package:
        raise HTTPException(409, "plan not finished yet")
    return package  # type: ignore[no-any-return]
