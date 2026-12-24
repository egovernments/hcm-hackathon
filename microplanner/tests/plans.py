"""Drives the plan screens of one plan in tests."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from invented_points import households
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import IssueSeverity, IssueType
from app.services.issues.commands import NewIssue, raise_issue
from tests.api import ME, upload
from tests.places import Places
from tests.screen import Screen, map_messy
from tests.workbooks import Rows, xlsx

Json = dict[str, Any]
FIXTURES = Path(__file__).parent / "fixtures"
HEADER = ["Health Area", "Site", "Village", "Population"]


class Plan:
    """The plan screens."""

    def __init__(self, client: TestClient, plan_id: str) -> None:
        self.client, self.plan_id, self.url = client, plan_id, f"/microplans/{plan_id}"

    def _ok(self, response: Any) -> Any:
        assert response.status_code == 200, response.text
        return response.json()

    # -------------------------------------------------------- up to the matched places
    def story(self) -> Plan:
        """The messy CSV of docs/database.md, every place decided."""
        screen = Screen(self.client, self.plan_id)
        map_messy(screen, self.client, self.plan_id).confirm("messy_microplan")
        return self.match()

    def villages(self, rows: Rows, *, more: list[str] | None = None, **form: str) -> str:
        """Upload these rows as "Villages"; ``more``: headers after the population. Returns the file id."""
        data = xlsx({"Villages": [[*HEADER, *(more or [])], *rows]})
        file = upload(self.client, self.plan_id, f"{len(rows)}.xlsx", data, **form)
        Screen(self.client, self.plan_id).propose().confirm("Villages")
        self.match()
        return str(file["id"])

    def match(self) -> Plan:
        """What HCM does not know is a new place."""
        places = Places(self.client, self.plan_id).match()
        for place in places.body["places"]:
            if place["status"] in ("suggested", "unmatched"):
                url = f"{places.url}/{place['id']}"
                self._ok(self.client.patch(url, json={"boundary_code": None}, headers=ME))
        return self

    # -------------------------------------------------------- the plan
    def post_build(self) -> Any:
        return self.client.post(f"{self.url}/plan", headers=ME)

    def build(self) -> Json:
        return dict(self._ok(self.post_build()))

    def reopen(self) -> Json:
        return dict(self._ok(self.client.post(f"{self.url}/plan/reopen", headers=ME)))

    def places(self, **params: Any) -> list[Json]:
        return list(self._ok(self.client.get(f"{self.url}/plan/locations", params=params)))

    def place(self, name: str) -> Json:
        [found] = [p for p in self.places(limit=500) if p["name"] == name]
        return dict(self._ok(self.client.get(f"{self.url}/plan/locations/{found['id']}")))

    def number(self, name: str, field: str) -> Json:
        return dict(self.place(name)["numbers"][field])

    def finals(self, name: str, *fields: str) -> list[Any]:
        numbers = self.place(name)["numbers"]
        return [numbers[f]["final_value"] for f in fields]

    def patch(self, name: str, field: str, **body: Any) -> Any:
        url = f"{self.url}/plan/locations/{self.place(name)['id']}/values/{field}"
        return self.client.patch(url, json={"reason": "test"} | body, headers=ME)

    def override(self, name: str, field: str, value: Any, reason: str = "test") -> Json:
        return dict(self._ok(self.patch(name, field, value=value, reason=reason)))

    def choose(self, name: str, field: str, slot: str) -> Json:
        return dict(self._ok(self.patch(name, field, choose=slot)))

    # -------------------------------------------------------- places
    def post_village(self, name: str, area: str, site: str, population: Any, /, **more: Any) -> Any:
        body = {
            "name": name,
            "health_area_id": self.place(area)["id"],
            "served_by_id": self.place(site)["id"],
            "population": population,
            "reason": "test",
        }
        return self.client.post(f"{self.url}/plan/settlements", json=body | more, headers=ME)

    def add_village(self, name: str, area: str, site: str, population: int, **more: Any) -> Json:
        response = self.post_village(name, area, site, population, **more)
        assert response.status_code == 201, response.text
        return dict(response.json())

    def post_site(self, name: str, area: str, **more: Any) -> Any:
        body = {"name": name, "health_area_id": self.place(area)["id"], "reason": "test"}
        return self.client.post(f"{self.url}/plan/sites", json=body | more, headers=ME)

    def add_site(self, name: str, area: str, **more: Any) -> Json:
        response = self.post_site(name, area, **more)
        assert response.status_code == 201, response.text
        return dict(response.json())

    def patch_site_of(self, name: str, site: str, reason: str = "test") -> Any:
        url = f"{self.url}/plan/locations/{self.place(name)['id']}"
        body = {"served_by_id": self.place(site)["id"], "reason": reason}
        return self.client.patch(url, json=body, headers=ME)

    def move(self, name: str, site: str, reason: str = "test") -> Json:
        return dict(self._ok(self.patch_site_of(name, site, reason)))

    def patch_position(self, name: str, /, *, village: str | None = None, **body: Any) -> Any:
        url = f"{self.url}/plan/locations/{self.place(name)['id']}/position"
        inside = {"located_in_id": self.place(village)["id"]} if village else {}
        return self.client.patch(url, json={"reason": "test"} | inside | body, headers=ME)

    def put(self, name: str, /, **where: Any) -> Json:
        """Say where a site or village is: ``village="Dembe"``, or ``latitude`` and ``longitude``."""
        return dict(self._ok(self.patch_position(name, **where)))

    def remove(self, name: str, reason: str | None = "test") -> Any:
        url = f"{self.url}/plan/locations/{self.place(name)['id']}"
        return self.client.delete(url, params={"reason": reason} if reason else None, headers=ME)

    def names(self, **params: Any) -> list[str]:
        return [p["name"] for p in self.places(limit=500, **params)]

    # -------------------------------------------------------- outside data
    def post_golden(
        self, data: bytes, *, label: str = "LLIN 2025", year: Any = 2025, name: str = "g.csv"
    ) -> Any:
        return self.client.post(
            f"{self.url}/reference-datasets/golden-set",
            files={"file": (name, data)},
            data={"label": label, "data_year": str(year)},
            headers=ME,
        )

    def golden(self, data: bytes | None = None, **form: Any) -> Json:
        """The households of the last campaign; without ``data`` those of the story."""
        response = self.post_golden(data or households(), **form)
        assert response.status_code == 201, response.text
        return dict(response.json())

    def remove_golden(self) -> Any:
        return self.client.delete(f"{self.url}/reference-datasets/golden-set", headers=ME)

    def post_shapes(self, data: bytes, *, name: str = "s.geojson", year: Any = 2026, **form: str) -> Any:
        return self.client.post(
            f"{self.url}/reference-datasets/boundary-shapes",
            files={"file": (name, data)},
            data={"label": "Village outlines", "data_year": str(year)} | form,
            headers=ME,
        )

    def shapes(self, data: bytes | None = None, **form: Any) -> Json:
        """The outlines of the boundaries; without ``data`` those of the story."""
        response = self.post_shapes(data or (FIXTURES / "shapes.geojson").read_bytes(), **form)
        assert response.status_code == 201, response.text
        return dict(response.json())

    def remove_shapes(self) -> Any:
        return self.client.delete(f"{self.url}/reference-datasets/boundary-shapes", headers=ME)

    def post_buildings(self) -> Any:
        return self.client.post(f"{self.url}/buildings", headers=ME)

    def check_buildings(self) -> Json:
        return dict(self._ok(self.post_buildings()))

    def buildings(self) -> Json:
        return dict(self._ok(self.client.get(f"{self.url}/buildings")))

    def colours(self) -> dict[str, int]:
        """How many buildings have each status, without the ones nobody has."""
        return {status: n for status, n in self.buildings()["counts"].items() if n}

    def points(self, **params: Any) -> Any:
        return self.client.get(f"{self.url}/buildings/points", params=params)

    def datasets(self) -> dict[str, Json]:
        return {d["source"]: d for d in self._ok(self.client.get(f"{self.url}/reference-datasets"))}

    def comparison(self, **params: Any) -> list[Json]:
        return list(self._ok(self.client.get(f"{self.url}/comparison", params=params)))

    def dashboard(self) -> Json:
        return dict(self._ok(self.client.get(f"{self.url}/dashboard")))

    def gaps(self, source: str) -> dict[str, tuple[float, float | None]]:
        """HCM's name of the place -> the number of the source, and how far ours is off."""
        rows = self.comparison(source=source, limit=500)
        return {r["boundary_name"]: (r["value"], r["gap_percent"]) for r in rows}

    # -------------------------------------------------------- the end
    def finalise(self) -> Json:
        return dict(self._ok(self.client.post(f"{self.url}/finalise", headers=ME)))

    def checks(self) -> dict[str, Json]:
        """The newest run, by name."""
        return {c["check_name"]: c for c in self._ok(self.client.get(f"{self.url}/checks"))}

    def failed(self) -> list[str]:
        """What finalising says is wrong; empty: the plan is final now."""
        result = self.finalise()
        failed = [c["check_name"] for c in result["checks"] if c["is_hard"] and not c["passed"]]
        assert result["status"] == ("issue_review" if failed else "final")
        return failed

    def download(self, format_: str, version: int = 1) -> Any:
        outputs = self._ok(self.client.get(f"{self.url}/outputs"))
        [found] = [o for o in outputs if (o["format"], o["version"]) == (format_, version)]
        return self.client.get(f"{self.url}/outputs/{found['id']}/file")

    def package(self, version: int = 1) -> Json:
        return dict(self._ok(self.download("package_json", version)))

    def reopen_review(self, reason: str = "test") -> Any:
        return self.client.post(f"{self.url}/reopen-review", json={"reason": reason}, headers=ME)

    # -------------------------------------------------------- rates and issues
    def rates(self) -> dict[tuple[str, str | None], Json]:
        """By key and health area; None: the whole plan."""
        rates = self._ok(self.client.get(f"{self.url}/rates"))
        return {(r["key"], r["location_name"]): r for r in rates}

    def patch_rate(self, key: str, value: Any, *, area: str | None = None, note: str | None = None) -> Any:
        body = {"value": value, "note": note, "location_id": self.place(area)["id"] if area else None}
        return self.client.patch(f"{self.url}/rates/{key}", json=body, headers=ME)

    def rate(self, key: str, value: Any, *, area: str | None = None, note: str | None = None) -> None:
        self._ok(self.patch_rate(key, value, area=area, note=note))

    def issues(self, rule: str) -> list[Json]:
        """Open ones first."""
        return [i for i in self._ok(self.client.get(f"{self.url}/issues")) if i["rule"] == rule]

    def open_issues(self) -> set[str]:
        issues = self._ok(self.client.get(f"{self.url}/issues"))
        return {i["rule"] for i in issues if i["status"] == "open"}

    def decide(self, issue: Json, decision: str, note: str | None = None, **edit: Any) -> Any:
        url = f"{self.url}/issues/{issue['id']}/decision"
        body = {"decision": decision, "note": note} | ({"edit": edit} if edit else {})
        return self.client.post(url, json=body, headers=ME)

    def preview(self, issue: Json, decision: str = "accepted", **edit: Any) -> Any:
        body = {"decision": decision} | ({"edit": edit} if edit else {})
        return self.client.post(f"{self.url}/issues/{issue['id']}/preview", json=body, headers=ME)

    def ask_team(self, *issues: Json) -> Any:
        body = {"issue_ids": [i["id"] for i in issues]}
        return self.client.post(f"{self.url}/issues/ask-team", json=body, headers=ME)

    def team_is_done(self, issue: Json, **query: str) -> Any:
        url = f"{self.url}/issues/{issue['id']}/ask-team"
        return self.client.delete(url, params=query, headers=ME)

    def undo(self, issue: Json) -> Any:
        return self.client.post(f"{self.url}/issues/{issue['id']}/undo", headers=ME)

    def decide_all(self, rule: str, decision: str) -> Any:
        body = {"rule": rule, "decision": decision}
        return self.client.post(f"{self.url}/issues/decide-all", json=body, headers=ME)

    def suggest(
        self,
        sessions: sessionmaker[Session],
        rule: str,
        fix: Json | None,
        severity: IssueSeverity = IssueSeverity.WARNING,
    ) -> Json:
        """An issue with this fix, whatever would raise it."""
        new = NewIssue(IssueType.PROBLEM, severity, rule, f"About {rule}", rule, suggested_fix=fix)
        with sessions() as db:
            raise_issue(db, self.plan_id, new)
            db.commit()
        return self.issues(rule)[0]

    def log(self) -> list[Json]:
        return list(self._ok(self.client.get(f"{self.url}/change-log")))


def final_story(client: TestClient, plan_id: str, session_factory: sessionmaker[Session]) -> Plan:
    """The story, final: Kalgoa 1 counted again, and the missing village added by a decision."""
    story = Plan(client, plan_id).story()
    story.build()
    story.override("Kalgoa 1", "population", 1040, "Golden set is more recent")
    fix = {
        "command": "add_settlement",
        "name": "Tikem Sud",
        "health_area_id": story.place("HA Beta")["id"],
        "served_by_id": story.place("Site Beta 1")["id"],
        "population": 470,
        "boundary_code": "TST_B_V3",
    }
    story.decide(story.suggest(session_factory, "missing_from_file", fix, IssueSeverity.BLOCKING), "accepted")
    assert story.failed() == []
    return story
