"""L5 demo: from the messy file to a final plan with its files.

    docker compose up -d db
    uv run python scripts/demo_L5.py

Uses its own database (``<name>_demo``, recreated on every run), a temporary folder and the sample HCM tree
of the tests. All data is invented. Compare the output with docs/database.md, Ch 13.
"""

from __future__ import annotations

import io
import json
import sys
import tempfile
from pathlib import Path

from demo_L4 import FIXTURES, USER, Demo, title
from openpyxl import load_workbook
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url

from app.adapters.db import migrate
from app.adapters.db.models import IssueSeverity, IssueType, OutputFormat
from app.adapters.db.session import make_session_factory
from app.adapters.hcm.boundary import StaticBoundarySource
from app.adapters.storage import FileStore, LocalFileStore
from app.core.config import get_settings
from app.services.boundary_matching.commands import BoundaryTools
from app.services.export.outputs import list_outputs, read_output
from app.services.history.change_log import history
from app.services.issues.commands import NewIssue, raise_issue
from app.services.mapping.propose import MappingTools
from app.services.microplans.finalise import finalise_plan, last_checks, reopen_review


def missing_village(demo: Demo) -> None:
    """L6 will find this by comparing the plan with outside data. Until then, the demo raises it by hand."""
    fix = {
        "command": "add_settlement",
        "name": "Tikem Sud",
        "health_area_id": demo.place_id("HA Beta"),
        "served_by_id": demo.place_id("Site Beta 1"),
        "population": 470,
        "boundary_code": "TST_B_V3",
    }
    issue = NewIssue(
        type=IssueType.SOURCE_GAP,
        severity=IssueSeverity.BLOCKING,
        rule="missing_from_file",
        message="Tikem Sud (470 people) is in HCM, but not in the file",
        dedupe_key="missing_from_file:TST_B_V3",
        suggested_fix=fix,
    )
    demo.run(lambda db: raise_issue(db, demo.plan_id, issue))


def finalise(demo: Demo, store: FileStore) -> None:
    run = demo.run(lambda db: finalise_plan(db, store, demo.plan_id, USER))
    print(f"Run {run.number}: {'BLOCKED by ' + ', '.join(run.failed) if run.failed else 'passed'}\n")
    for c in demo.run(lambda db: last_checks(db, demo.plan_id)):
        mark = "info" if c.expected is None else "ok" if c.passed else "FAILED" if c.is_hard else "warning"
        print(f"  {mark:<8}{c.check_name:<22}expected {c.expected!s:<8}found {c.actual}")


def show_outputs(demo: Demo, store: FileStore) -> None:
    for o in demo.run(lambda db: list_outputs(db, demo.plan_id)):
        file = demo.run(lambda db, id_=o.id: read_output(db, store, demo.plan_id, id_))  # type: ignore[misc]
        print(
            f"  version {o.version}  {o.format.value:<13}{len(file.data):>7,} bytes  "
            f"check run {o.integrity_run}  sha256 {o.sha256[:12]}…"
        )
        if o.format is OutputFormat.PACKAGE_JSON:
            header = json.loads(file.data)["header"]
            print("      " + ", ".join(f"{n['label']} {n['value']:,}" for n in header["headline"]))
        else:
            book = load_workbook(io.BytesIO(file.data), read_only=True)
            print(f"      tabs: {', '.join(book.sheetnames)}")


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
        title("L4: build the plan, correct one village, take the better vehicle")
        demo.build()
        demo.override("Kalgoa 1", "population", 1040, "The golden set is more recent")
        demo.accept("Site Alpha 1")
        title("Ch 13.2, run 1: a village is missing")
        missing_village(demo)
        finalise(demo, store)
        title("The user accepts the missing village")
        demo.accept("Tikem Sud")
        title("Ch 13.2, run 2")
        finalise(demo, store)
        title("Ch 13.3: the files of the final plan")
        show_outputs(demo, store)
        title("The district counts again: open the review, version 2")
        demo.run(lambda db: reopen_review(db, demo.plan_id, USER, reason="Dembe was counted again"))
        demo.override("Dembe", "population", 650, "Counted again")
        print()
        finalise(demo, store)
        print()
        show_outputs(demo, store)
        title("Ch 12: the change history of this layer")
        for e in demo.run(lambda db: history(db, demo.plan_id)):
            if e.command in ("add_settlement", "decide_issue", "finalise", "export", "change_status"):
                print(f"{e.seq:>3}  {e.actor_type.value} {e.actor_id:<7} {e.command:<16} {e.after or ''}")
        print(f"\nDemo database: {make_url(demo_url).database} (recreated on every run)")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    main()
