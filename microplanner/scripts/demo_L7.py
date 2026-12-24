"""L7 demo: whose is every building, a village the plan missed, where an extra camp helps, the overview.

    docker compose up -d db
    uv run python scripts/demo_L7.py

Uses its own database (``<name>_demo``, recreated on every run), a temporary folder and the invented data of
the tests: HCM tree, households, outlines and buildings. Compare with docs/database.md, Ch 10.9 and 10.12
(without WorldPop: this demo has no grid).
"""

from __future__ import annotations

import sys
import tempfile
from pathlib import Path

import invented_points
from demo_L4 import FIXTURES, USER, Demo, title
from demo_L6 import load
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url

from app.adapters.db import migrate
from app.adapters.db.models import Issue, IssueStatus
from app.adapters.db.session import make_session_factory
from app.adapters.geo import OpenBuildingsFile
from app.adapters.hcm.boundary import StaticBoundarySource
from app.adapters.storage import LocalFileStore
from app.core.config import get_settings
from app.services.boundary_matching.commands import BoundaryTools
from app.services.buildings.checks import RULES
from app.services.buildings.queries import buildings_view, camps_view
from app.services.buildings.shapes import load_shapes
from app.services.buildings.switch import switch_on
from app.services.issues.commands import list_issues
from app.services.mapping.propose import MappingTools
from app.services.microplans.commands import get_microplan
from app.services.outside_data.dashboard import AreaFigures, Source, dashboard_view
from app.services.planning.fixes import decide_and_fix
from app.services.planning.places import Placement, Position, set_positions


def load_outlines(demo: Demo) -> None:
    demo.run(
        lambda db: load_shapes(
            db,
            get_settings(),
            demo.plan_id,
            USER,
            file_name="shapes.geojson",
            data=(FIXTURES / "shapes.geojson").read_bytes(),
            label="Village outlines (synthetic)",
            data_year=2026,
            licence=None,
            boundaries=demo.boundaries,
            roofs=demo.roofs,
        )
    )


def _source(source: Source | None) -> str:
    if source is None:
        return "—"
    return f"{source.value:,.0f}" + (
        f" ({source.gap_percent:+.1f}%)" if source.gap_percent is not None else ""
    )


def show_dashboard(demo: Demo) -> None:
    board = demo.run(lambda db: dashboard_view(db, get_microplan(db, demo.plan_id)))
    print(
        f"  {'Area':<14} {'People':>7} {'Registered':>16} {'Buildings → people':>22} {'In reach':>9}  Needs"
    )
    rows: list[AreaFigures] = [*board.areas, board.total]
    for area in rows:
        buildings = (
            f"{area.buildings:,} → {_source(area.building_people)}" if area.buildings is not None else "—"
        )
        reach = f"{area.in_reach:.0%}" if area.in_reach is not None else "—"
        registered = _source(area.registered)
        print(
            f"  {area.name:<14} {area.people:>7,.0f} {registered:>16} {buildings:>22} {reach:>9}"
            f"  {area.attention.value}: {', '.join(area.reasons) or 'nothing'}"
        )


def show_colours(demo: Demo) -> None:
    view = demo.run(lambda db: buildings_view(db, get_microplan(db, demo.plan_id)))
    for status, count in view.counts.items():
        if count:
            print(f"  {status:<16}{count:>6,}")
    print(f"  {'together':<16}{sum(view.counts.values()):>6,}")


def open_issues(demo: Demo) -> list[Issue]:
    issues = demo.run(lambda db: list_issues(db, demo.plan_id))
    return [i for i in issues if i.rule in RULES and i.status is IssueStatus.OPEN]


def show_findings(demo: Demo) -> None:
    for i in open_issues(demo):
        print(f"  {i.severity.value}, {i.rule}: {i.message}")


def show_camps(demo: Demo) -> None:
    view = demo.run(lambda db: camps_view(db, get_microplan(db, demo.plan_id), 5))
    for step in view.steps:
        places = ", ".join(c.place for c in step.camps) or "-"
        print(f"  {step.extra_camps} extra: {step.people_in_reach:>6,} people, {step.share:>6.1%}   {places}")


def stand_in(demo: Demo, site: str, village: str) -> None:
    where = Position(located_in_id=demo.place_id(village))
    placement = Placement(demo.place_id(site), where, "Said by the health area")
    demo.run(lambda db: set_positions(db, demo.plan_id, USER, [placement]))
    print(f"  {site} stands in {village}")


def add_missed_village(demo: Demo) -> None:
    [gap] = [i for i in open_issues(demo) if i.rule == "missed_settlement"]
    edit = {"name": "Ndaba", "population": 160}
    demo.run(
        lambda db: decide_and_fix(
            db, demo.plan_id, gap.id, "edited", USER, note="Counted by the health worker", edit=edit
        )
    )
    print(f"  Added: {edit}\n")
    demo.show_sites()


def main() -> None:
    settings = get_settings()
    url = make_url(settings.require_database_url())
    demo_url = url.set(database=f"{url.database}_demo").render_as_string(hide_password=False)
    migrate.recreate_database(demo_url)
    migrate.upgrade(demo_url)
    sessions = make_session_factory(create_engine(demo_url))
    boundaries = StaticBoundarySource(FIXTURES / "boundaries.json")
    with tempfile.TemporaryDirectory() as folder:
        store = LocalFileStore(Path(folder))
        demo = Demo(
            MappingTools(sessions, store, settings, llm=None), BoundaryTools(sessions, boundaries, settings)
        )
        invented_points.write(Path(folder))
        demo.roofs = OpenBuildingsFile(Path(folder) / invented_points.BUILDINGS, 2023)
        title("Load households, outlines and buildings, build the plan")
        load(demo)
        load_outlines(demo)
        demo.run(lambda db: switch_on(db, demo.plan_id, USER, demo.roofs))
        demo.build()
        title("Every building has one owner and one colour")
        show_colours(demo)
        title("What that means")
        show_findings(demo)
        title("The user says where the sites are")
        stand_in(demo, "Site Alpha 1", "Kalgoa 1")
        stand_in(demo, "Site Beta 1", "Mouroum")
        print()
        show_colours(demo)
        print()
        show_findings(demo)
        title("The districts overview: which areas need someone first")
        show_dashboard(demo)
        title("What each extra camp would bring")
        show_camps(demo)
        title("The user adds the missed village, with the number of people")
        add_missed_village(demo)
        title("The user accepts a camp: it takes its village over, everything is calculated again")
        demo.accept("An extra camp would bring 600")
        print()
        show_colours(demo)
        show_camps(demo)
        print(f"\nDemo database: {make_url(demo_url).database} (recreated on every run)")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    main()
