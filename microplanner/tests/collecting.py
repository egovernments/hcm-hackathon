"""Drives the collection of one plan in tests: the planner's screens and the page of the field person."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi.testclient import TestClient

from tests.api import ME
from tests.plans import Plan

Json = dict[str, Any]
STANDARD = ["population", "site", "distance_to_site_km", "transport_mode"]
ALPHA = {"TST_A_V1": "Kalgoa 1", "TST_A_V2": "Kalgoa 2", "TST_A_V3": "Dembé"}
BETA = {"TST_B_V1": "Mouroum", "TST_B_V2": "Tikem-Nord", "TST_B_V3": "Tikem Sud"}


def days(number: int) -> str:
    return (datetime.now(UTC).date() + timedelta(days=number)).isoformat()


def village(population: Any, site: str | None = None, **more: Any) -> Json:
    return {"population": population} | ({"site": site} if site else {}) | more


def answers(villages: Json, *, sites: list[Json] | None = None, **more: Any) -> Json:
    return {"sites": sites or [], "villages": villages, "new_villages": [], "empty": []} | more


ALPHA_ANSWER = answers(
    {
        "TST_A_V1": village(900, "Site Alpha 1", distance_to_site_km=0),
        "TST_A_V2": village(831, "Site Alpha 1", distance_to_site_km=2.5),
        "TST_A_V3": village(455, "Site Alpha 2"),
    },
    sites=[{"name": "Site Alpha 1", "transport_mode": "motorbike"}, {"name": "Site Alpha 2"}],
)
BETA_ANSWER = answers(
    {"TST_B_V1": village(1200, "Site Beta 1"), "TST_B_V2": village(640, "Site Beta 1")},
    sites=[{"name": "Site Beta 1", "transport_mode": "pickup"}],
    empty=["TST_B_V3"],
)


class Collecting(Plan):
    """A plan that collects its data; the screens after the build are those of every plan."""

    @classmethod
    def start(cls, client: TestClient, *, boundary: str = "TST_DIST") -> Collecting:
        [template] = [
            t for t in client.get("/campaign-templates").json() if t["code"] == "llin_mass_campaign"
        ]
        body = {"name": "LLIN 2026", "campaign_template_id": template["id"], "boundary_code": boundary}
        response = client.post("/microplans", json=body | {"data_source": "collect"}, headers=ME)
        assert response.status_code == 201, response.text
        return cls(client, response.json()["id"])

    def call(self, method: str, path: str, body: Any = None) -> Any:
        return self.client.request(method, f"{self.url}/{path}", json=body, headers=ME)

    def done(self, method: str, path: str, body: Any = None) -> Json:
        return dict(self._ok(self.call(method, path, body)))

    # -------------------------------------------------------- the form and the people
    def put_form(self, fields: list[str] | None = None, *, own: list[Json] | None = None, **more: Any) -> Any:
        body = {
            "based_on": "standard",
            "fields": STANDARD if fields is None else fields,
            "required": ["population"],
            "own_questions": own or [],
        }
        return self.call("PUT", "form", body | more)

    def ready(self, fields: list[str] | None = None, *, own: list[Json] | None = None) -> Collecting:
        """The form is finished, there is a deadline, and both health areas have a person."""
        self._ok(self.put_form(fields, own=own))
        self.done("POST", "form/finish")
        self.done("PUT", "collection", {"deadline": days(7)})
        for area in self.areas():
            self.assign(area, "Test Person")
        return self

    def collection(self) -> Json:
        return self.done("GET", "collection")

    def areas(self) -> dict[str, Json]:
        """By name."""
        return {a["boundary_name"]: a for a in self.collection()["areas"]}

    def states(self) -> dict[str, str]:
        return {name: area["state"] for name, area in self.areas().items()}

    def area(self, name: str, method: str, path: str = "", body: Any = None) -> Any:
        return self.call(method, f"collection/areas/{self.areas()[name]['id']}{path}", body)

    def candidates(self) -> dict[str, list[tuple[str, str, list[str]]]]:
        """Health area code -> name, source and roles of everybody who could answer."""
        return {
            c["boundary_code"]: [(p["name"], p["source"], p["roles"]) for p in c["people"]]
            for c in self.call("GET", "collection/candidates").json()
        }

    def people(self) -> dict[str, tuple[str | None, str | None]]:
        """Health area -> the name, and how we know."""
        return {name: (a["person_name"], a["person_source"]) for name, a in self.areas().items()}

    def assign(self, name: str, person: str | None) -> Json:
        return dict(self._ok(self.area(name, "PUT", body={"person_name": person})))

    # -------------------------------------------------------- the person in the field
    def field(self, name: str) -> Field:
        token = self.areas()[name]["token"]
        assert token is not None
        return Field(self.client, token)

    # -------------------------------------------------------- the answers
    def accept(self, name: str) -> Any:
        return self.area(name, "POST", "/answer/accept")

    def send_back(self, name: str, comment: str = "Please count again") -> Any:
        return self.area(name, "POST", "/answer/send-back", {"comment": comment})

    def answered(self, name: str, answer: Json) -> None:
        """Sent and accepted."""
        self.field(name).submitted(answer)
        self._ok(self.accept(name))

    def post_from_answers(self) -> Any:
        return self.call("POST", "collection/build")

    def build_from_answers(self) -> Json:
        return dict(self._ok(self.post_from_answers()))


class Field:
    """Somebody with a link, and nothing else."""

    def __init__(self, client: TestClient, token: str) -> None:
        self.client, self.headers = client, {"X-Fill-Token": token}

    def get(self) -> Any:
        return self.client.get("/fill", headers=self.headers)

    def open(self) -> Json:
        response = self.get()
        assert response.status_code == 200, response.text
        return dict(response.json())

    def _number(self) -> int:
        return int(self.open()["save_number"])

    def save(self, answer: Json, *, save_number: int | None = None) -> Any:
        number = self._number() if save_number is None else save_number
        return self.client.put("/fill", json={"save_number": number, "answers": answer}, headers=self.headers)

    def submit(self, answer: Json, *, save_number: int | None = None) -> Any:
        number = self._number() if save_number is None else save_number
        body = {"save_number": number, "answers": answer}
        return self.client.post("/fill/submit", json=body, headers=self.headers)

    def submitted(self, answer: Json) -> Json:
        response = self.submit(answer)
        assert response.status_code == 200, response.text
        return dict(response.json())

    def not_mine(self, note: str | None = None) -> Any:
        return self.client.post("/fill/not-mine", json={"note": note}, headers=self.headers)
