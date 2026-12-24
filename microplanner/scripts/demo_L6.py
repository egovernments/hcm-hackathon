"""L6 demo: the plan next to last campaign's households and WorldPop, and what accepting changes.

    docker compose up -d db
    uv run python scripts/demo_L6.py

Uses its own database (``<name>_demo``, recreated on every run), a temporary folder and the invented data of
the tests: HCM tree, golden set and population grid. Compare the output with docs/database.md, Ch 10 and 11.
"""

from __future__ import annotations

import sys
import tempfile
from pathlib import Path

from demo_L4 import FIXTURES, USER, Demo, title
from demo_L5 import finalise
from invented_points import HOUSEHOLDS, households
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url

from app.adapters.db import migrate
from app.adapters.db.models import IssueStatus
from app.adapters.db.session import make_session_factory
from app.adapters.geo import RasterGrid
from app.adapters.hcm.boundary import StaticBoundarySource
from app.adapters.storage import LocalFileStore
from app.core.config import get_settings
from app.services.boundary_matching.commands import BoundaryTools
from app.services.issues.commands import list_issues
from app.services.mapping.propose import MappingTools
from app.services.outside_data.checks import RULES
from app.services.outside_data.commands import load_golden_set
from app.services.outside_data.queries import list_comparisons, list_datasets


def load(demo: Demo) -> None:
    """Before the build, as in Ch 10.2. The answer says what was used."""
    demo.run(
        lambda db: load_golden_set(
            db,
            get_settings(),
            demo.plan_id,
            USER,
            file_name=HOUSEHOLDS,
            data=households(),
            label="LLIN 2025 registrations (synthetic)",
            data_year=2025,
            boundaries=demo.boundaries,
        )
    )


def show_sources(demo: Demo) -> None:
    for d in demo.run(lambda db: list_datasets(db, demo.plan_id)):
        records = f"{d.record_count:>5,} records"
        print(f"  {d.source.value:<16}{d.label:<38}{d.data_year}  {records}  {d.licence or ''}".rstrip())


def show_comparison(demo: Demo) -> None:
    print(f"  {'source':<16}{'place in HCM':<16}{'their number':>12}{'gap':>9}")
    for r in demo.run(lambda db: list_comparisons(db, demo.plan_id, limit=100)):
        gap = (
            "missing" if r.location_id is None else "-" if r.gap_percent is None else f"{r.gap_percent:+.1f}%"
        )
        print(f"  {r.source.value:<16}{r.boundary_name:<16}{r.value:>12,.0f}{gap:>9}")


def show_findings(demo: Demo) -> None:
    for i in demo.run(lambda db: list_issues(db, demo.plan_id)):
        if i.rule in RULES:
            closed = "" if i.status is IssueStatus.OPEN else f" by {i.decided_by}"
            print(f"  {i.severity.value} / {i.status.value}{closed}: {i.message}")


def main() -> None:
    settings = get_settings()
    url = make_url(settings.require_database_url())
    demo_url = url.set(database=f"{url.database}_demo").render_as_string(hide_password=False)
    migrate.recreate_database(demo_url)
    migrate.upgrade(demo_url)
    sessions = make_session_factory(create_engine(demo_url))
    with tempfile.TemporaryDirectory() as folder:
        store = LocalFileStore(Path(folder))
        demo = Demo(
            MappingTools(sessions, store, settings, llm=None),
            BoundaryTools(sessions, StaticBoundarySource(FIXTURES / "boundaries.json"), settings),
        )
        demo.grid = RasterGrid(FIXTURES / "worldpop.asc", 2025)
        title("Ch 10.2: load the golden set, build the plan")
        load(demo)
        demo.build()
        show_sources(demo)
        title("Ch 10.7 and 10.8: every source next to the plan")
        show_comparison(demo)
        title("Ch 11: what that means")
        show_findings(demo)
        title("The user accepts the number of Kalgoa 1")
        demo.accept("Kalgoa 1")
        title("The user accepts the missing village")
        demo.accept("Tikem Sud")
        title("The notes about the areas closed by themselves")
        show_comparison(demo)
        print()
        show_findings(demo)
        title("Ch 13: the plan can be final")
        finalise(demo, store)
    print(f"\nDemo database: {make_url(demo_url).database} (recreated on every run)")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    main()
