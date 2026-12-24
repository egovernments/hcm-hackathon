"""Prepare the demo of docker-compose.demo.yml: an invented district and two plans to go on with.

    python scripts/demo_district.py district
    python scripts/demo_district.py plans --api http://127.0.0.1:8000 --page demo.html

"district", before the API starts: the Test District of tests/fixtures goes into the copy of HCM's tables,
with invented staff. "plans", when it runs: two plans, and a page with the links to them.

* "Demo: collect from the field": one health area has answered with a mistake, the other one is still empty.
* "Demo: a messy file": the file is uploaded and not read yet.

Everything is invented. It only fills a copy made by load_hcm_tables.py, and
plans that are there already stay as they are.
"""

from __future__ import annotations

import argparse
import csv
import sys
import tempfile
from datetime import date, timedelta
from pathlib import Path
from string import Template
from typing import Any

import httpx
from demo_staff import add_demo_staff
from load_hcm_tables import Files, LoadError, Tenant, load
from sqlalchemy import Connection, create_engine

from app.core.config import get_settings

FIXTURES = Path(__file__).resolve().parents[1] / "tests" / "fixtures"
PAGE = Path(__file__).with_name("demo_page.html")
PLANNER = {"X-User-Id": "u_demo"}
DISTRICT, ALPHA, BETA = "TST_DIST", "TST_HA_A", "TST_HA_B"
FROM_THE_FIELD, FROM_A_FILE = "Demo: collect from the field", "Demo: a messy file"
Json = dict[str, Any]

# One digit too many in Tikem Sud (TST_B_V3), for the planner to find: the last campaign registered 470.
BETA_ANSWER: Json = {
    "sites": [
        {"name": "Site Beta 1", "transport_mode": "pickup", "access": "dirt_road", "depot_distance_km": 18}
    ],
    "villages": {
        "TST_B_V1": {"population": 1240, "site": "Site Beta 1", "distance_to_site_km": 0},
        "TST_B_V2": {"population": 455, "site": "Site Beta 1", "distance_to_site_km": 3},
        "TST_B_V3": {"population": 4700, "site": "Site Beta 1", "distance_to_site_km": 5},
    },
    "new_villages": [],
    "empty": [],
}


# ---------------------------------------------------------------- the district
def load_district(connection: Connection, tenant: Tenant) -> None:
    """In the transaction of the caller."""
    with tempfile.TemporaryDirectory() as folder:
        files = Files(
            FIXTURES / "boundaries.json",
            outlines=FIXTURES / "shapes.geojson",
            households=_households(Path(folder) / "households.csv"),
            registered_on=date(2025, 6, 1),
        )
        load(connection, tenant, files, replace=True)
    add_demo_staff(connection, tenant)


def _households(path: Path) -> Path:
    """The invented households of the tests, with the columns of the loader."""
    with (
        (FIXTURES / "golden_set.csv").open(encoding="utf-8") as rows,
        path.open("w", encoding="utf-8", newline="") as out,
    ):
        writer = csv.writer(out)
        writer.writerow(["household_id", "village_code", "lat", "lon", "members"])
        for number, row in enumerate(csv.DictReader(rows)):
            writer.writerow(
                [f"H{number:05}", row["boundary_code"], row["latitude"], row["longitude"], row["people"]]
            )
    return path


# ---------------------------------------------------------------- the plans
class Demo:
    def __init__(self, client: httpx.Client) -> None:
        self._client = client

    def call(self, method: str, path: str, *, token: str | None = None, **body: Any) -> Any:
        who = {"X-Fill-Token": token} if token else PLANNER
        response = self._client.request(method, path, headers=who, **body)
        response.raise_for_status()
        return response.json() if response.content else None

    def plan(self, name: str, source: str) -> tuple[str, bool]:
        """Its id, and whether it is new."""
        for plan in self.call("GET", "/microplans"):
            if plan["name"] == name:
                return str(plan["id"]), False
        body = {
            "name": name,
            "campaign_template_id": self.call("GET", "/campaign-templates")[0]["id"],
            "master_data_id": self.call("GET", "/master-data")[0]["id"],
            "boundary_code": DISTRICT,
            "data_source": source,
        }
        return str(self.call("POST", "/microplans", json=body)["id"]), True

    def from_a_file(self) -> str:
        plan, is_new = self.plan(FROM_A_FILE, "files")
        if is_new:
            file = FIXTURES / "messy_microplan.csv"
            self.call("POST", f"/microplans/{plan}/files", files={"file": (file.name, file.read_bytes())})
        return plan

    def from_the_field(self) -> tuple[str, str]:
        """The plan, and the token of the form that is still empty."""
        plan, is_new = self.plan(FROM_THE_FIELD, "collect")
        if is_new:
            self._ask_the_field(plan)
        return plan, self._token(plan, ALPHA)

    def _ask_the_field(self, plan: str) -> None:
        url = f"/microplans/{plan}"
        [standard] = [
            t for t in self.call("GET", f"{url}/form/templates")["templates"] if t["code"] == "standard"
        ]
        form = {"based_on": "standard", "fields": standard["fields"], "required": standard["required"]}
        self.call("PUT", f"{url}/form", json=form | {"own_questions": []})
        self.call("POST", f"{url}/form/finish")
        deadline = (date.today() + timedelta(days=5)).isoformat()
        self.call("PUT", f"{url}/collection", json={"deadline": deadline})
        self.call("POST", f"{url}/collection/people/fill")
        token = self._token(plan, BETA)
        number = self.call("GET", "/fill", token=token)["save_number"]
        self.call("POST", "/fill/submit", token=token, json={"save_number": number, "answers": BETA_ANSWER})

    def _token(self, plan: str, area_code: str) -> str:
        areas = self.call("GET", f"/microplans/{plan}/collection")["areas"]
        return next(str(a["token"]) for a in areas if a["boundary_code"] == area_code)


def page(collect_plan: str, token: str, file_plan: str) -> str:
    template = Template(PAGE.read_text(encoding="utf-8"))
    return template.substitute(collect_plan=collect_plan, token=token, file_plan=file_plan)


def make_district() -> None:
    settings = get_settings()
    tenant = Tenant(settings.hcm_tenant_id, settings.hcm_hierarchy_type, settings.hcm_locale)
    engine = create_engine(settings.require_database_url())
    try:
        with engine.begin() as connection:
            load_district(connection, tenant)
    finally:
        engine.dispose()


def make_plans(api: str, to: Path) -> None:
    with httpx.Client(base_url=api, timeout=60) as client:
        demo = Demo(client)
        collect_plan, token = demo.from_the_field()
        to.write_text(page(collect_plan, token, demo.from_a_file()), encoding="utf-8")


def main() -> None:
    options = argparse.ArgumentParser(description=(__doc__ or "").split("\n")[0])
    steps = options.add_subparsers(dest="step", required=True)
    steps.add_parser("district", help="before the API starts")
    plans = steps.add_parser("plans", help="when the API runs")
    plans.add_argument("--api", default="http://127.0.0.1:8000")
    plans.add_argument("--page", type=Path, required=True, help="where to write the page with the links")
    given = options.parse_args()
    try:
        if given.step == "district":
            make_district()
        else:
            make_plans(given.api, given.page)
    except (LoadError, httpx.HTTPError) as exc:
        sys.exit(f"The demo is not ready: {exc}")
    print(f"The {given.step} of the demo: ready")


if __name__ == "__main__":
    main()
