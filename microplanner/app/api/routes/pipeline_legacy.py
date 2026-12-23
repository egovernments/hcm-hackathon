"""The original in-memory pipeline flow (walking skeleton). Kept working until the layers replace it.

POST /plans -> POST /plans/{id}/files (runs to the first human checkpoint) -> POST /plans/{id}/resume
-> GET /plans/{id}/package. State lives in memory: a restart forgets every plan.

Each layer moves its part to the database; L5 deletes this module.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, UploadFile
from langgraph.types import Command
from pydantic import BaseModel

from app.adapters.hcm.boundary import HcmBoundarySource
from app.adapters.llm import build_llm
from app.core.config import get_settings
from app.pipeline.builder import build_graph
from app.pipeline.deps import Deps
from app.utils.ids import new_id, sha256_bytes

router = APIRouter(tags=["pipeline (legacy, in memory)"])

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
_plans: dict[str, dict[str, Any]] = {}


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


@router.post("/plans")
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


@router.post("/plans/{plan_id}/files")
async def upload_files(plan_id: str, files: list[UploadFile]) -> dict[str, Any]:
    if plan_id not in _plans:
        raise HTTPException(404, "unknown plan")
    folder = _settings.storage_dir / "uploads" / plan_id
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


@router.post("/plans/{plan_id}/resume")
def resume(plan_id: str, answer: dict[str, Any]) -> dict[str, Any]:
    _graph.invoke(Command(resume=answer), _cfg(plan_id))
    return _status(plan_id)


@router.get("/plans/{plan_id}")
def get_plan(plan_id: str) -> dict[str, Any]:
    return _status(plan_id)


@router.get("/plans/{plan_id}/package")
def get_package(plan_id: str) -> dict[str, Any]:
    package = _graph.get_state(_cfg(plan_id)).values.get("package")
    if not package:
        raise HTTPException(409, "plan not finished yet")
    return package  # type: ignore[no-any-return]
