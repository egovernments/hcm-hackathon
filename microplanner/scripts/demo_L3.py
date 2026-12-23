"""L3 demo: which HCM boundary is each place of the files?

    docker compose up -d db
    uv run python scripts/demo_L3.py

Uses its own database (``<name>_demo``, recreated on every run), a temporary folder and the sample HCM tree
of the tests. All data is invented. Compare the output with docs/database.md, Ch 6.
"""

from __future__ import annotations

import io
import sys
import tempfile
from collections.abc import Callable
from pathlib import Path

from openpyxl import Workbook
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.adapters.db import migrate
from app.adapters.db.session import make_session_factory, transaction
from app.adapters.hcm.boundary import StaticBoundarySource
from app.adapters.storage import LocalFileStore
from app.core.config import PROJECT_DIR, get_settings
from app.domain.actor import Actor
from app.services.boundary_matching.commands import BoundaryTools, match_places, resolve_place, search_places
from app.services.boundary_matching.queries import PlacesView, places_view
from app.services.history.change_log import history
from app.services.issues.commands import list_issues
from app.services.mapping.commands import confirm_sheet
from app.services.mapping.propose import MappingTools, propose_plan
from app.services.mapping.queries import mapping_view
from app.services.master_data import sync_definitions
from app.services.microplans.commands import create_microplan, get_microplan
from app.services.templates.sync import active_templates
from app.services.upload.receive import receive_file

USER = Actor.user("u_91c2")
FIXTURES = PROJECT_DIR / "tests" / "fixtures"


def title(text: str) -> None:
    print(f"\n== {text} " + "=" * max(0, 78 - len(text)))


def harder_workbook() -> bytes:
    """A health area HCM does not know, a short village name, and a look-alike with another number."""
    book = Workbook()
    sheet = book.active
    sheet.title = "Villages"
    for row in (
        ["Health Area", "Village", "Population"],
        ["HA Beta", "Tikem", 470],
        ["Alpha", "Kalgoa 11", 120],
        ["HA Gamma", "Mouroum", 300],
        [None, "Old Port", 80],
    ):
        sheet.append(row)
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


class Demo:
    def __init__(self, mapping: MappingTools, places: BoundaryTools) -> None:
        self.mapping, self.places = mapping, places
        with transaction(mapping.sessions) as db:
            sync_definitions(db, mapping.settings)
            self.plan_id = create_microplan(
                db,
                name="LLIN 2026 – Test District",
                campaign_template_id=active_templates(db)[0].id,
                boundary_code="TST_DIST",
                tenant_id=mapping.settings.hcm_tenant_id,
                actor=USER,
                boundaries=places.boundaries,
            ).id

    def _read[T](self, use: Callable[[Session], T]) -> T:
        with transaction(self.mapping.sessions) as db:
            return use(db)

    def add_file(self, name: str, data: bytes) -> None:
        """L1 and L2: upload, map with the code's own matches, confirm."""
        t = self.mapping
        with transaction(t.sessions) as db:
            receive_file(db, t.store, t.settings, self.plan_id, original_name=name, data=data, actor=USER)
        propose_plan(t, self.plan_id, USER)
        with transaction(t.sessions) as db:
            view = mapping_view(
                db, get_microplan(db, self.plan_id), auto_accept=t.settings.column_auto_accept
            )
            for sheet in [s.sheet for s in view.sheets if s.sheet.status.value == "pending"]:
                confirm_sheet(db, self.plan_id, sheet.id, USER)

    def view(self) -> PlacesView:
        return self._read(lambda db: places_view(db, get_microplan(db, self.plan_id), limit=100))

    def match(self) -> None:
        match_places(self.places, self.plan_id, USER)
        self.show()

    def show(self) -> None:
        view = self.view()
        print(f"level_map: {view.level_map}\n")
        for p in view.places:
            m = p.match
            place = (
                f"{p.parent_name or '-':<9}> {m.name_in_file}" if m.level == "settlement" else m.name_in_file
            )
            others = ", ".join(
                f"{c['name']} {c['score']}" + (f" (other {c['differs']})" if "differs" in c else "")
                for c in m.candidates
                if c["code"] != m.boundary_code
            )
            code = f"{m.boundary_code} {m.boundary_name}" if m.boundary_code else "-"
            print(f"  {m.status.value:<15}{place:<27}{code:<21}{m.score or '':<6} also: {others or '-'}")
        print(f"\n{view.counts}  ready: {view.ready}")

    def decide(self, name: str, code: str | None, note: str | None = None) -> None:
        match_id = next(p.match.id for p in self.view().places if p.match.name_in_file == name)
        resolve_place(self.places, self.plan_id, match_id, code, USER, note=note)
        print(f"  {name} -> {code or 'not in HCM'}")

    def search(self, level: str, text: str) -> None:
        found = search_places(self.places, self.plan_id, level, text)
        print(
            f"  search {text!r}: " + ", ".join(f"{f.node.code} {f.node.name} (in {f.under})" for f in found)
        )

    def summary(self) -> None:
        with transaction(self.mapping.sessions) as db:
            title("Ch 11: issues")
            for i in list_issues(db, self.plan_id):
                print(f"{i.severity.value} / {i.status.value}: {i.message}")
            title("Ch 12: the change history of this layer")
            for e in history(db, self.plan_id):
                if e.command in ("resolve_boundary", "decide_issue"):
                    change = f"{e.before} -> {e.after}" if e.before is not None else f"-> {e.after}"
                    print(f"{e.seq:>3}  {e.actor_type.value} {e.actor_id:<7} {e.command:<17} {change}")


def main() -> None:
    settings = get_settings()
    url = make_url(settings.require_database_url())
    demo_url = url.set(database=f"{url.database}_demo").render_as_string(hide_password=False)
    migrate.recreate_database(demo_url)
    migrate.upgrade(demo_url)
    sessions = make_session_factory(create_engine(demo_url))
    boundaries = StaticBoundarySource(FIXTURES / "boundaries.json")

    with tempfile.TemporaryDirectory() as folder:
        demo = Demo(
            MappingTools(sessions, LocalFileStore(Path(folder)), settings, llm=None),
            BoundaryTools(sessions, boundaries, settings),
        )
        demo.add_file("messy_microplan.csv", (FIXTURES / "messy_microplan.csv").read_bytes())
        title("Ch 6.4: the messy CSV. Seven of eight places match by themselves")
        demo.match()
        title("Ch 6.5: the user marks New Settlement as not in HCM")
        demo.decide("New Settlement", None, "New village, not in HCM yet")

        demo.add_file("late_villages.xlsx", harder_workbook())
        title("A harder file. The first decision stays; HA Gamma is not in HCM")
        demo.match()
        title("The user searches, picks, and marks HA Gamma as not in HCM")
        demo.search("settlement", "tikem")
        demo.decide("Tikem", "TST_B_V3")
        demo.decide("Kalgoa 11", None)
        demo.decide("HA Gamma", None)
        print("  (Old Port followed its health area; Mouroum looks like an HCM village, so the user decides)")
        mouroum = next(p for p in demo.view().places if p.parent_name == "HA Gamma" and p.match.candidates)
        resolve_place(demo.places, demo.plan_id, mouroum.match.id, "TST_B_V1", USER)
        print("  Mouroum in HA Gamma -> TST_B_V1\n")
        demo.show()
        demo.summary()
    print(f"\nDemo database: {make_url(demo_url).database} (recreated on every run)")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    main()
