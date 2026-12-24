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


def seed_tenants(*seed_dirs: Path) -> tuple[str, ...]:
    """The tenants the seed folders hold, one folder each: those of the first folder in
    name order, then any others."""
    found: list[str] = []
    for seed_dir in seed_dirs:
        names = (
            sorted(f.name for f in seed_dir.iterdir() if (f / "definitions.json").is_file())
            if seed_dir.is_dir()
            else []
        )
        found.extend(name for name in names if name not in found)
    return tuple(found)


class RoutedSource:
    """One source per tenant: the default for most, another for the tenants named."""

    def __init__(self, default: BoundarySource, routes: dict[str, BoundarySource]) -> None:
        self._default = default
        self._routes = routes
        names = [default.name, *(source.name for source in routes.values())]
        self.name = " and ".join(dict.fromkeys(names))

    def _for(self, tenant: str) -> BoundarySource:
        return self._routes.get(tenant, self._default)

    def hierarchy_definitions(self, tenant: str, request_info: RequestInfo) -> list[dict]:
        return self._for(tenant).hierarchy_definitions(tenant, request_info)

    def relationships(self, tenant: str, hierarchy_type: str, request_info: RequestInfo) -> list:
        return self._for(tenant).relationships(tenant, hierarchy_type, request_info)

    def confirm_access(
        self, tenant: str, hierarchy_type: str, top_level: str | None, request_info: RequestInfo
    ) -> None:
        self._for(tenant).confirm_access(tenant, hierarchy_type, top_level, request_info)

    def confirm_records_access(self, tenant: str, request_info: RequestInfo) -> None:
        self._for(tenant).confirm_records_access(tenant, request_info)

    def boundaries(self, tenant: str, codes: list[str], request_info: RequestInfo) -> list[dict]:
        return self._for(tenant).boundaries(tenant, codes, request_info)

    def projects(
        self, tenant: str, ids: list[str], with_descendants: bool, request_info: RequestInfo
    ) -> list[dict]:
        return self._for(tenant).projects(tenant, ids, with_descendants, request_info)


class SeedSource:
    """Reads the made-up dataset from files. Needs no server and checks no sign-in."""

    name = "seed"

    def __init__(self, seed_dir: Path, *more: Path) -> None:
        self._dirs = (seed_dir, *more)

    def _read(self, tenant: str, file_name: str) -> dict | None:
        """From the first folder that holds this tenant; a tenant is never pieced together
        from two folders."""
        name = safe_name(tenant, "tenantId")
        home = next((d for d in self._dirs if (d / name / "definitions.json").is_file()), None)
        path = (home or self._dirs[0]) / name / file_name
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

    def examples(self, tenant: str) -> dict | None:
        """The names, question cards and tour steps a page shows for a seed tenant."""
        return self._read(tenant, "examples.json")

    def boundaries(self, tenant: str, codes: list[str], request_info: RequestInfo) -> list[dict]:
        body = self._read(tenant, "boundaries.json")
        wanted = set(codes)
        return [b for b in (body or {}).get("Boundary", []) if b["code"] in wanted]
