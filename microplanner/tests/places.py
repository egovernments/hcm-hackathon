"""Drives the matching screen of one plan in tests, and builds small HCM trees."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from app.adapters.hcm.boundary import StaticBoundarySource
from tests.api import ME, upload
from tests.screen import Screen
from tests.workbooks import Rows, xlsx

Json = dict[str, Any]
HEADER = ["Health Area", "Village", "Population"]


def hcm_tree(folder: Path, tree: Json, types: list[str]) -> StaticBoundarySource:
    """``tree``: {"District A": {"PHC B": {"Village C": {}}}}. A code is the name in capitals with ``_``."""
    names: dict[str, str] = {}

    def nodes(below: Json, depth: int) -> list[Json]:
        out = []
        for name, children in below.items():
            code = name.upper().replace(" ", "_")
            while code in names:  # the same village name under two health areas
                code += "_2"
            names[code] = name
            out.append({"code": code, "boundaryType": types[depth], "children": nodes(children, depth + 1)})
        return out

    path = folder / "tree.json"
    path.write_text(json.dumps({"tree": nodes(tree, 0), "names": names}), encoding="utf-8")
    return StaticBoundarySource(path)


def use_hcm(client: TestClient, source: Any) -> None:
    client.app.state.boundaries = source  # type: ignore[attr-defined]


class Places:
    """The matching screen of one plan."""

    def __init__(self, client: TestClient, plan_id: str) -> None:
        self.client, self.plan_id = client, plan_id
        self.url = f"/microplans/{plan_id}/boundaries"
        self.body: Json = {}

    def _done(self, response: Any) -> Places:
        assert response.status_code == 200, response.text
        self.body = response.json()
        return self

    def load(self, **params: Any) -> Places:
        return self._done(self.client.get(self.url, params=params))

    def post(self, level_map: Json | None = None) -> Any:
        return self.client.post(self.url, json=level_map, headers=ME)

    def match(self, level_map: Json | None = None) -> Places:
        return self._done(self.post(level_map))

    def patch(self, name: str, code: str | None, note: str | None = None) -> Any:
        body = {"boundary_code": code, "note": note}
        return self.client.patch(f"{self.url}/{self[name]['id']}", json=body, headers=ME)

    def resolve(self, name: str, code: str | None, note: str | None = None) -> Places:
        return self._done(self.patch(name, code, note))

    def __getitem__(self, name: str) -> Json:
        """A place by its name in the file, or "health area/village" if the name alone is not enough."""
        area, _, village = name.rpartition("/")
        [found] = [
            p
            for p in self.body["places"]
            if p["name_in_file"] == village and (not area or p["parent_name"] == area)
        ]
        return dict(found)

    def statuses(self) -> dict[str, str]:
        return {p["name_in_file"]: p["status"] for p in self.body["places"]}


def confirm_villages(client: TestClient, plan_id: str, rows: Rows, *, name: str = "plan.xlsx") -> Json:
    """Upload a sheet "Villages" with these (health area, village, population) rows and confirm it."""
    file = upload(client, plan_id, name, xlsx({"Villages": [HEADER, *rows]}))
    Screen(client, plan_id).propose().confirm("Villages")
    return file
