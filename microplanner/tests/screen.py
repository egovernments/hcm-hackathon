"""Drives the mapping screen of one plan in tests."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from tests.api import ME, upload
from tests.workbooks import Rows

Json = dict[str, Any]
MESSY = (Path(__file__).parent / "fixtures" / "messy_microplan.csv").read_bytes()
VILLAGES: Rows = [
    ["Health Area", "Village", "Population", "Transport"],
    ["HA Alpha", "Kalgoa 1", 900, "Motorbike"],
]


class Screen:
    """The mapping screen of one plan."""

    def __init__(self, client: TestClient, plan_id: str) -> None:
        self.client, self.url = client, f"/microplans/{plan_id}"
        self.body: Json = {}

    def _done(self, response: Any) -> Screen:
        assert response.status_code == 200, response.text
        self.body = response.json()
        return self

    def load(self) -> Screen:
        return self._done(self.client.get(f"{self.url}/mapping"))

    def propose(self) -> Screen:
        return self._done(self.client.post(f"{self.url}/mapping", headers=ME))

    def post(self, sheet: str, action: str, body: Json | None = None) -> Any:
        """``sheet``: the tab name."""
        url = f"{self.url}/sheets/{self.sheet(sheet)['id']}/{action}"
        return self.client.post(url, json=body, headers=ME)

    def confirm(self, sheet: str) -> Screen:
        return self._done(self.post(sheet, "confirm"))

    def ignore(self, sheet: str, reason: str | None = None) -> Screen:
        return self._done(self.post(sheet, "ignore", {"reason": reason}))

    def map_again(self, sheet: str, header_row: int | None = None) -> Screen:
        return self._done(self.post(sheet, "mapping", {"header_row_number": header_row}))

    def patch_column(self, sheet: str, letter: str, field: str, label: str | None = None) -> Any:
        url = f"{self.url}/sheets/{self.sheet(sheet)['id']}/columns/{letter}"
        return self.client.patch(url, json={"field": field, "label": label}, headers=ME)

    def set_column(self, sheet: str, letter: str, field: str, label: str | None = None) -> Screen:
        return self._done(self.patch_column(sheet, letter, field, label))

    def patch_value(self, raw: str, code: str | None) -> Any:
        url = f"{self.url}/values/{self.values()[raw]['id']}"
        return self.client.patch(url, json={"code": code}, headers=ME)

    def set_value(self, raw: str, code: str | None) -> Screen:
        return self._done(self.patch_value(raw, code))

    def sheet(self, name: str) -> Json:
        found: Json = next(s for s in self.body["sheets"] if s["sheet_name"] == name)
        return found

    def columns(self, sheet: str) -> dict[str, Json]:
        return {c["column_letter"]: c for c in self.sheet(sheet)["columns"]}

    def values(self) -> dict[str, Json]:
        return {v["raw_value"]: v for v in self.body["values"]}

    def rows(self, sheet: str) -> dict[int, Json]:
        url = f"{self.url}/sheets/{self.sheet(sheet)['id']}/rows"
        return {r["row_number"]: r for r in self.client.get(url, params={"limit": 500}).json()["rows"]}


def map_messy(screen: Screen, client: TestClient, plan_id: str) -> Screen:
    """Upload the story's file and let the tool propose its mapping."""
    upload(client, plan_id, "messy_microplan.csv", MESSY)
    return screen.propose()
