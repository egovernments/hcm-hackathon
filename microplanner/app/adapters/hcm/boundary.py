"""Boundary port + adapters (hexagonal). Nodes use :class:`BoundarySource`, not HTTP.

* :class:`HcmBoundarySource`: tenant boundaries from HCM boundary-service (D12).
* :class:`StaticBoundarySource`: a JSON file; used by tests and offline development.

Endpoint verified from project-factory (config/index.ts, api/coreApis.ts):
POST {host}/boundary-service/boundary-relationships/_search?tenantId&hierarchyType&codes&includeChildren
response: TenantBoundary[0].boundary[] = tree of {code, boundaryType, children[]} (codes only).

TODO(hcm owner): fetch names from localization (module "hcm-boundary-<hierarchy>") - today the name
falls back to the code; add auth (RequestInfo.authToken) when the tenant needs it.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Protocol

import httpx
from pydantic import BaseModel, ConfigDict


class BoundaryNode(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str
    name: str
    level: str  # HCM boundaryType, e.g. District / HealthFacility / Village
    parent_code: str | None = None
    is_leaf: bool = False


class BoundarySource(Protocol):
    def descendants(self, root_code: str) -> list[BoundaryNode]:
        """The root and everything under it, flattened."""
        ...

    def node(self, code: str) -> BoundaryNode | None:
        """One boundary by code (type and name for a new plan), or None if the tenant has no such code."""
        ...


def find_node(source: BoundarySource, code: str) -> BoundaryNode | None:
    return next((n for n in source.descendants(code) if n.code == code), None)


def flatten(
    tree: list[dict[str, Any]], names: dict[str, str], parent: str | None = None
) -> list[BoundaryNode]:
    out: list[BoundaryNode] = []
    for node in tree:
        children = node.get("children") or []
        out.append(
            BoundaryNode(
                code=node["code"],
                name=names.get(node["code"], node["code"]),
                level=node.get("boundaryType", ""),
                parent_code=parent,
                is_leaf=not children,
            )
        )
        out.extend(flatten(children, names, node["code"]))
    return out


class StaticBoundarySource:
    def __init__(self, path: Path) -> None:
        data = json.loads(path.read_text(encoding="utf-8"))
        self._nodes = flatten(data["tree"], data.get("names", {}))

    def descendants(self, root_code: str) -> list[BoundaryNode]:
        keep = {root_code}
        out = []
        for n in self._nodes:  # flatten() yields parents before children
            if n.code == root_code or n.parent_code in keep:
                keep.add(n.code)
                out.append(n)
        return out

    def node(self, code: str) -> BoundaryNode | None:
        return find_node(self, code)


class HcmBoundarySource:
    PATH = "boundary-service/boundary-relationships/_search"

    def __init__(
        self,
        base_url: str,
        tenant_id: str,
        hierarchy_type: str,
        auth_token: str | None = None,
        timeout: float = 30.0,
    ) -> None:
        self._client = httpx.Client(base_url=base_url.rstrip("/") + "/", timeout=timeout)
        self._tenant, self._hierarchy, self._token = tenant_id, hierarchy_type, auth_token

    def descendants(self, root_code: str) -> list[BoundaryNode]:
        params: dict[str, str | bool] = {
            "tenantId": self._tenant,
            "hierarchyType": self._hierarchy,
            "codes": root_code,
            "includeChildren": True,
        }
        body = {"RequestInfo": {"authToken": self._token} if self._token else {}}
        resp = self._client.post(self.PATH, params=params, json=body)
        resp.raise_for_status()
        tenant = (resp.json().get("TenantBoundary") or [{}])[0]
        return flatten(tenant.get("boundary") or [], names={})

    def node(self, code: str) -> BoundaryNode | None:
        return find_node(self, code)
