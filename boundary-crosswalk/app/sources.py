"""Where boundary data comes from. Every source answers in the boundary service's shape."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Protocol

from app.errors import invalid, not_found

RequestInfo = dict[str, Any]
_SAFE_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]*")


class BoundarySource(Protocol):
    name: str

    def hierarchy_definitions(self, tenant: str, request_info: RequestInfo) -> list[dict]:
        """BoundaryHierarchy[]: hierarchyType plus ordered boundaryHierarchy levels."""

    def relationships(self, tenant: str, hierarchy_type: str, request_info: RequestInfo) -> list:
        """The nested root nodes of one tree: code, boundaryType, children."""

    def confirm_access(
        self, tenant: str, hierarchy_type: str, top_level: str | None, request_info: RequestInfo
    ) -> None:
        """Raise unless this caller may read the tree. Asked before a cached tree is served."""

    def projects(
        self, tenant: str, ids: list[str], with_descendants: bool, request_info: RequestInfo
    ) -> list[dict]:
        """Project[] for the ids, each with its descendants when asked. Never cached."""

    def confirm_records_access(self, tenant: str, request_info: RequestInfo) -> None:
        """Raise unless this caller may see where records are. Asked before every records read."""

    def boundaries(self, tenant: str, codes: list[str], request_info: RequestInfo) -> list[dict]:
        """Boundary[] with geometry for these codes; unknown codes are left out. An answer
        from this call proves nothing about the caller: the tree's own check comes first."""


def all_projects(found: list[dict]) -> list[dict]:
    """Every project in a search answer once, descendants included, flat or nested."""
    seen: dict[str, dict] = {}
    stack = list(reversed(found))
    while stack:
        project = stack.pop()
        if project.get("id") and project["id"] not in seen:
            seen[project["id"]] = project
        stack.extend(reversed(project.get("descendants") or []))
    return list(seen.values())


def safe_name(value: str, what: str) -> str:
    if not _SAFE_NAME.fullmatch(value) or ".." in value:
        raise invalid(f"{what} has characters that are not allowed")
    return value


class SeedSource:
    """Reads the made-up dataset from files. Needs no server and checks no sign-in."""

    name = "seed"

    def __init__(self, seed_dir: Path) -> None:
        self._dir = seed_dir

    def _read(self, tenant: str, file_name: str) -> dict | None:
        path = self._dir / safe_name(tenant, "tenantId") / file_name
        if not path.is_file():
            return None
        return json.loads(path.read_text(encoding="utf-8"))

    def hierarchy_definitions(self, tenant: str, request_info: RequestInfo) -> list[dict]:
        body = self._read(tenant, "definitions.json")
        return body.get("BoundaryHierarchy", []) if body else []

    def relationships(self, tenant: str, hierarchy_type: str, request_info: RequestInfo) -> list:
        name = safe_name(hierarchy_type, "hierarchyType")
        body = self._read(tenant, f"relationships-{name}.json")
        if body is None:
            raise not_found(f"no tree for hierarchy type {hierarchy_type} in tenant {tenant}")
        return [node for entry in body.get("TenantBoundary", []) for node in entry["boundary"]]

    def confirm_access(
        self, tenant: str, hierarchy_type: str, top_level: str | None, request_info: RequestInfo
    ) -> None:
        """The seed data is made up and open to every caller."""

    def projects(
        self, tenant: str, ids: list[str], with_descendants: bool, request_info: RequestInfo
    ) -> list[dict]:
        body = self._read(tenant, "projects.json")
        stored = body.get("Project", []) if body else []
        found = []
        for project in stored:
            if project["id"] not in ids:
                continue
            project = dict(project)
            if with_descendants:
                below = project["projectHierarchy"] + "."
                project["descendants"] = [
                    p for p in stored if p["projectHierarchy"].startswith(below)
                ]
            found.append(project)
        return found

    def confirm_records_access(self, tenant: str, request_info: RequestInfo) -> None:
        """The seed records are made up and open to every caller."""

    def boundaries(self, tenant: str, codes: list[str], request_info: RequestInfo) -> list[dict]:
        body = self._read(tenant, "boundaries.json")
        wanted = set(codes)
        return [b for b in (body or {}).get("Boundary", []) if b["code"] in wanted]
