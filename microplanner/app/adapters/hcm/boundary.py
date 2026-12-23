"""Boundary port + adapters (hexagonal). Services use :class:`BoundarySource`, not HTTP.

* :class:`HcmBoundarySource`: tenant boundaries from HCM (D12).
* :class:`StaticBoundarySource`: a JSON file (MP_HCM_BOUNDARY_FILE); for tests, demos and offline work.

HCM's calls, as its own project-factory makes them (config/index.ts, api/coreApis.ts, localisationUtils.ts):

* ``boundary-service/boundary-relationships/_search``: the tree, as codes and boundary types only
* ``localization/messages/v1/_search``, module ``hcm-boundary-<hierarchy>``: the name of each code
* ``boundary-service/boundary-hierarchy-definition/_search``: the boundary types and which is above which
"""

from __future__ import annotations

import json
import re
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any, Protocol, TypeVar, cast

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.core.config import ConfigurationError, Settings

T = TypeVar("T")
M = TypeVar("M", bound=BaseModel)


class HcmResponseError(RuntimeError):
    """HCM answered, but not with what its contract says."""


class BoundaryNode(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str
    name: str
    level: str  # HCM boundaryType, e.g. District / HealthFacility / Village
    parent_code: str | None = None
    is_leaf: bool = False


class BoundarySource(Protocol):
    def descendants(self, root_code: str, *, fresh: bool = False) -> list[BoundaryNode]:
        """The root and everything under it, parents before children. ``fresh``: not from a cache."""
        ...

    def node(self, code: str) -> BoundaryNode | None:
        """One boundary by code (type and name for a new plan), or None if the tenant has no such code."""
        ...

    def levels(self) -> list[str]:
        """The tenant's boundary types, from the top down: ["District", "HealthArea", "Village"]."""
        ...


def find_node(source: BoundarySource, code: str) -> BoundaryNode | None:
    return next((n for n in source.descendants(code) if n.code == code), None)


class _Relation(BaseModel):
    """One boundary in HCM's tree. Everything else HCM sends with it is ignored."""

    code: str
    boundaryType: str = ""  # noqa: N815 - HCM's name
    children: list[_Relation] | None = None


def flatten(tree: list[_Relation], names: dict[str, str], parent: str | None = None) -> list[BoundaryNode]:
    out: list[BoundaryNode] = []
    for node in tree:
        out.append(
            BoundaryNode(
                code=node.code,
                name=names.get(node.code) or node.code,
                level=node.boundaryType,
                parent_code=parent,
                is_leaf=not node.children,
            )
        )
        out.extend(flatten(node.children or [], names, node.code))
    return out


class StaticBoundarySource:
    def __init__(self, path: Path) -> None:
        data = json.loads(path.read_text(encoding="utf-8"))
        self._nodes = flatten([_Relation.model_validate(n) for n in data["tree"]], data.get("names", {}))

    def descendants(self, root_code: str, *, fresh: bool = False) -> list[BoundaryNode]:
        keep = {root_code}
        out = []
        for n in self._nodes:  # flatten() yields parents before children
            if n.code == root_code or n.parent_code in keep:
                keep.add(n.code)
                out.append(n)
        return out

    def node(self, code: str) -> BoundaryNode | None:
        return find_node(self, code)

    def levels(self) -> list[str]:
        return list(dict.fromkeys(n.level for n in self._nodes))


# ---------------------------------------------------------------- HCM over HTTP
class _TenantBoundary(BaseModel):
    boundary: list[_Relation] | None = None


class _Relations(BaseModel):
    TenantBoundary: list[_TenantBoundary] | None = None


class _Message(BaseModel):
    code: str
    message: str | None = None


class _Messages(BaseModel):
    messages: list[_Message] | None = None


class _BoundaryType(BaseModel):
    boundaryType: str  # noqa: N815 - HCM's name
    parentBoundaryType: str | None = None  # noqa: N815 - HCM's name


class _Hierarchy(BaseModel):
    boundaryHierarchy: list[_BoundaryType] = Field(default_factory=list)  # noqa: N815 - HCM's name


class _Hierarchies(BaseModel):
    BoundaryHierarchy: list[_Hierarchy] | None = None


def _top_down(types: list[_BoundaryType]) -> list[str]:
    """Follow the parent links instead of trusting the order of the list."""
    known = {t.boundaryType for t in types}
    below = {t.parentBoundaryType: t.boundaryType for t in types if t.parentBoundaryType in known}
    current = next((t.boundaryType for t in types if t.parentBoundaryType not in known), None)
    ordered: list[str] = []
    while current is not None and current not in ordered:
        ordered.append(current)
        current = below.get(current)
    return ordered


class HcmBoundarySource:
    RELATIONS = "boundary-service/boundary-relationships/_search"
    HIERARCHY = "boundary-service/boundary-hierarchy-definition/_search"
    NAMES = "localization/messages/v1/_search"

    def __init__(self, settings: Settings, client: httpx.Client | None = None) -> None:
        self._client = client or httpx.Client(base_url=settings.hcm_base_url.rstrip("/") + "/", timeout=30.0)
        self._tenant, self._locale = settings.hcm_tenant_id, settings.hcm_locale
        self._hierarchy, self._token = settings.hcm_hierarchy_type, settings.hcm_auth_token
        self._cache_seconds = settings.hcm_cache_seconds
        self._cache: dict[str, tuple[float, Any]] = {}

    def descendants(self, root_code: str, *, fresh: bool = False) -> list[BoundaryNode]:
        return self._cached(f"tree:{root_code}", lambda: self._tree(root_code), fresh=fresh)

    def node(self, code: str) -> BoundaryNode | None:
        return find_node(self, code)

    def levels(self) -> list[str]:
        return self._cached("levels", self._levels, fresh=False)

    def _tree(self, root_code: str) -> list[BoundaryNode]:
        params: dict[str, str | bool] = {
            "tenantId": self._tenant,
            "hierarchyType": self._hierarchy,
            "codes": root_code,
            "includeChildren": True,
        }
        found = self._post(self.RELATIONS, _Relations, params=params)
        tree = found.TenantBoundary[0].boundary if found.TenantBoundary else None
        return flatten(tree, self._names()) if tree else []

    def _names(self) -> dict[str, str]:
        module = "hcm-boundary-" + re.sub(r"[.:\-\s/]", "_", self._hierarchy.strip()).lower()
        params = {"tenantId": self._tenant, "locale": self._locale, "module": module}
        found = self._post(self.NAMES, _Messages, params=params)
        return {m.code: m.message for m in found.messages or [] if m.message}

    def _levels(self) -> list[str]:
        criteria = {"tenantId": self._tenant, "hierarchyType": self._hierarchy}
        found = self._post(self.HIERARCHY, _Hierarchies, {"BoundaryTypeHierarchySearchCriteria": criteria})
        return _top_down(found.BoundaryHierarchy[0].boundaryHierarchy) if found.BoundaryHierarchy else []

    def _post(
        self, path: str, answer: type[M], body: dict[str, Any] | None = None, *, params: Any = None
    ) -> M:
        request_info = {"authToken": self._token.get_secret_value()} if self._token else {}
        response = self._client.post(path, params=params, json={"RequestInfo": request_info} | (body or {}))
        response.raise_for_status()
        try:
            return answer.model_validate_json(response.content)
        except ValidationError as exc:
            raise HcmResponseError(f"{path}: {exc.error_count()} unexpected field(s)") from exc

    def _cached(self, key: str, load: Callable[[], T], *, fresh: bool) -> T:
        """The user searches the tree while typing; HCM sends the whole area every time.

        Requests run in parallel threads, so the cache is replaced and never changed in place.
        """
        now = time.monotonic()
        kept = {k: v for k, v in self._cache.items() if now - v[0] < self._cache_seconds}
        if not fresh and key in kept:
            return cast(T, kept[key][1])
        value = load()
        self._cache = kept | {key: (now, value)}
        return value


def build_boundary_source(settings: Settings) -> BoundarySource:
    """HCM, unless this server has a file of the boundaries."""
    if settings.hcm_boundary_file is None:
        return HcmBoundarySource(settings)
    try:
        return StaticBoundarySource(settings.hcm_boundary_file)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise ConfigurationError(
            f"MP_HCM_BOUNDARY_FILE can't be used ({type(exc).__name__}): it must be JSON with the "
            'boundaries in "tree" and their names in "names"'
        ) from exc
