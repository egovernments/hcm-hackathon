"""L4 demo: the plan with its numbers, and what happens when one of them changes.

    docker compose up -d db
    uv run python scripts/demo_L4.py

Uses its own database (``<name>_demo``, recreated on every run), a temporary folder and the sample HCM tree
of the tests. All data is invented. Compare the output with docs/database.md, Ch 7, 8, 9 and 11.
"""

from __future__ import annotations

import sys
import tempfile
from collections.abc import Callable
from pathlib import Path

from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.adapters.db import migrate
from app.adapters.db.models import Location, LocationLevel
from app.adapters.db.session import make_session_factory, transaction
from app.adapters.geo import PopulationGrid, RoofSource
from app.adapters.hcm.boundary import StaticBoundarySource
from app.adapters.storage import LocalFileStore
from app.core.config import PROJECT_DIR, get_settings
from app.domain.actor import Actor
from app.services.boundary_matching.commands import BoundaryTools, match_places, resolve_place
from app.services.boundary_matching.queries import places_view
from app.services.history.change_log import history
from app.services.issues.commands import list_issues
from app.services.mapping.commands import confirm_sheet
from app.services.mapping.propose import MappingTools, propose_plan
from app.services.mapping.sheets import active_sheets
from app.services.master_data import sync_definitions
from app.services.microplans.commands import create_microplan, get_microplan
from app.services.outside_data.commands import collect
from app.services.planning.build import build_plan
from app.services.planning.commands import reopen_plan, set_assumption, set_override
from app.services.planning.fixes import decide_and_fix
from app.services.planning.queries import list_places, list_rates, place_detail, plan_view
from app.services.templates.sync import active_templates
from app.services.upload.receive import receive_file

USER = Actor.user("u_91c2")
FIXTURES = PROJECT_DIR / "tests" / "fixtures"
SITE_NUMBERS = (
    "population",
    "households",
    "nets",
    "bales",
    "teams",
    "agents",
    "days",
    "transport_mode",
    "trips",
)


def title(text: str) -> None:
    print(f"\n== {text} " + "=" * max(0, 78 - len(text)))


class Demo:
    def __init__(
        self,
        tools: MappingTools,
        places: BoundaryTools,
        *,
        file: Path = FIXTURES / "messy_microplan.csv",
        boundary_code: str = "TST_DIST",
        not_in_hcm: tuple[str, ...] = ("New Settlement",),
    ) -> None:
        """L0 to L3: a plan whose sheet is confirmed and whose places are decided."""
        self.sessions, self.boundaries = tools.sessions, places.boundaries
        self.grid: PopulationGrid | None = None  # L6 brings one
        self.roofs: RoofSource | None = None  # and L7 this
        with transaction(self.sessions) as db:
            sync_definitions(db, tools.settings)
            self.plan_id = create_microplan(
                db,
                name="LLIN 2026 – Test District",
                campaign_template_id=active_templates(db)[0].id,
                boundary_code=boundary_code,
                tenant_id=tools.settings.hcm_tenant_id,
                actor=USER,
                boundaries=places.boundaries,
            ).id
            receive_file(
                db,
                tools.store,
                tools.settings,
                self.plan_id,
                original_name=file.name,
                data=file.read_bytes(),
                actor=USER,
            )
        propose_plan(tools, self.plan_id, USER)
        with transaction(self.sessions) as db:
            [sheet] = active_sheets(db, self.plan_id)
            confirm_sheet(db, self.plan_id, sheet.id, USER)
        match_places(places, self.plan_id, USER)
        with transaction(self.sessions) as db:
            view = places_view(db, get_microplan(db, self.plan_id), limit=100)
            unknown = [p.match.id for p in view.places if p.match.name_in_file in not_in_hcm]
        assert len(unknown) == len(not_in_hcm), "a place of the sample file was not found"
        for match_id in unknown:
            resolve_place(places, self.plan_id, match_id, None, USER)

    def run[T](self, command: Callable[[Session], T]) -> T:
        with transaction(self.sessions) as db:
            return command(db)

    def place_id(self, name: str) -> str:
        return next(
            r.place.id
            for r in self.run(lambda db: list_places(db, self.plan_id, limit=100))
            if r.place.name == name
        )

    def override(self, name: str, field: str, value: object, reason: str) -> None:
        place = self.place_id(name)
        self.run(
            lambda db: set_override(
                db, self.plan_id, USER, location_id=place, field=field, value=value, reason=reason
            )
        )
        print(f"{name}: {field} = {value} ({reason})\n")
        self.show_sites()

    def rate(self, key: str, value: float | None, area: str | None = None) -> None:
        place = self.place_id(area) if area else None
        self.run(lambda db: set_assumption(db, self.plan_id, USER, key=key, value=value, location_id=place))
        print(f"{key} = {value or 'back to the template'}{f' in {area} only' if area else ''}\n")
        self.show_sites()

    def show_tree(self) -> None:
        def code(place: Location) -> str:
            is_site = place.level is LocationLevel.SITE  # HCM has no boundaries for sites
            return place.boundary_code or ("" if is_site else "not in HCM")

        for r in self.run(lambda db: list_places(db, self.plan_id, limit=100)):
            served = f"  served by {r.site_name}" if r.site_name else ""
            print(
                f"  {r.place.level.value:<12}{r.place.name:<16}in {r.parent_name or '-':<15}"
                f"{code(r.place):<11}{len(r.values):>2} numbers{served}"
            )

    def show_sites(self) -> None:
        def cell(value: object) -> str:
            return f"{value:>{width}}"

        width = 11
        print(
            "  " + " " * 14 + "".join(cell("vehicle" if f == "transport_mode" else f) for f in SITE_NUMBERS)
        )
        for r in self.run(lambda db: list_places(db, self.plan_id, level=LocationLevel.SITE, limit=100)):
            numbers = {v.field: v.final_value for v in r.values}
            print(f"  {r.place.name:<14}" + "".join(cell(numbers.get(f, "-")) for f in SITE_NUMBERS))

    def show_origin(self, name: str, *fields: str) -> None:
        place = self.place_id(name)
        detail = self.run(lambda db: place_detail(db, self.plan_id, place))
        for v in detail.row.values:
            if v.field not in fields:
                continue
            source = detail.cells.get(v.field)
            origin = (
                f"{source.file} · {source.sheet} · {source.cell} · {source.text!r}" if source else v.formula
            )
            slots = f"file {v.file_value} | computed {v.computed_value} | user {v.user_value}"
            print(f"  {name}, {v.field} = {v.final_value} ({v.chosen.value} counts: {slots})")
            print(f"      from {origin}{f', reason: {v.user_reason}' if v.user_reason else ''}")

    def show_issues(self) -> None:
        for i in self.run(lambda db: list_issues(db, self.plan_id)):
            print(f"  {i.severity.value} / {i.status.value}: {i.message}")

    def accept(self, start: str) -> None:
        issue = next(
            i for i in self.run(lambda db: list_issues(db, self.plan_id)) if i.message.startswith(start)
        )
        self.run(
            lambda db: decide_and_fix(
                db, self.plan_id, issue.id, "accepted", USER, boundaries=self.boundaries
            )
        )
        print(f"Accepted: {issue.message}\n")
        self.show_sites()

    def build(self) -> None:
        self.run(
            lambda db: build_plan(
                db,
                self.plan_id,
                USER,
                outside=collect(db, self.plan_id, self.boundaries, self.grid, self.roofs),
            )
        )
        view = self.run(lambda db: plan_view(db, get_microplan(db, self.plan_id)))
        print(f"{view.status.value}: {view.places}")
        print("  " + ", ".join(f"{t.label} {t.value:,.0f}" for t in view.totals))


def main() -> None:
    settings = get_settings()
    url = make_url(settings.require_database_url())
    demo_url = url.set(database=f"{url.database}_demo").render_as_string(hide_password=False)
    migrate.recreate_database(demo_url)
    migrate.upgrade(demo_url)
    sessions = make_session_factory(create_engine(demo_url))
    with tempfile.TemporaryDirectory() as folder:
        demo = Demo(
            MappingTools(sessions, LocalFileStore(Path(folder)), settings, llm=None),
            BoundaryTools(sessions, StaticBoundarySource(FIXTURES / "boundaries.json"), settings),
        )
    title("Ch 9.4: the rates of the plan, from its template")
    for r in demo.run(lambda db: list_rates(db, demo.plan_id)):
        print(f"  {r.rate.category:<12}{r.rate.key:<34}{r.rate.value:>5g} {r.rate.unit or ''}")
    title("Ch 7.5: build the plan")
    demo.build()
    demo.show_tree()
    title("Ch 8.6: the numbers of the sites")
    demo.show_sites()
    title("Where a number comes from")
    demo.show_origin("Kalgoa 1", "population", "households")
    title("Ch 8.7: the user corrects a population")
    demo.override("Kalgoa 1", "population", 1040, "Counted again in March")
    demo.show_origin("Kalgoa 1", "population")
    title("Ch 9.5: another supplier, 40 nets per bale")
    demo.rate("nets_per_bale", 40)
    demo.rate("nets_per_bale", None)
    title("Ch 9.6: larger households in one health area")
    demo.rate("people_per_household", 6, "HA Beta")
    demo.rate("people_per_household", None, "HA Beta")
    title("Ch 11: the tool suggests another vehicle, the user accepts one")
    demo.show_issues()
    print()
    demo.accept("Site Alpha 1")
    title("Open the mapping again and rebuild: what the user set stays")
    demo.run(lambda db: reopen_plan(db, demo.plan_id, USER))
    demo.build()
    demo.show_sites()
    title("Ch 12: the change history of this layer")
    for e in demo.run(lambda db: history(db, demo.plan_id)):
        if e.command in ("create_plan_from_ingest", "set_override", "set_assumption", "recalculate"):
            change = f"{e.field}: {e.before} -> {e.after}" if e.field else e.after
            print(f"{e.seq:>3}  {e.actor_type.value} {e.actor_id:<7} {e.command:<24} {change}")
    print(f"\nDemo database: {make_url(demo_url).database} (recreated on every run)")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    main()
