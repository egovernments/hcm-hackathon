"""L1 demo: upload files, see their sheets and every raw row.

    docker compose up -d db
    uv run python scripts/demo_L1.py

Uses its own database (``<name>_demo``, recreated on every run) and a temporary folder for the files, so
your dev data is never touched. Compare the output with docs/database.md, Chapters 2 and 3 (moment A).
"""

from __future__ import annotations

import io
import tempfile
from pathlib import Path

from openpyxl import Workbook
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db import migrate
from app.adapters.db.session import make_session_factory, transaction
from app.adapters.hcm.boundary import StaticBoundarySource
from app.adapters.storage import FileStore, LocalFileStore
from app.core.config import PROJECT_DIR, get_settings
from app.domain.actor import Actor
from app.services.history.change_log import history
from app.services.issues.commands import list_issues
from app.services.master_data import sync_definitions
from app.services.microplans.commands import create_microplan, get_microplan
from app.services.templates.sync import active_templates
from app.services.upload.queries import get_file, list_files, list_rows
from app.services.upload.receive import receive_file

USER = Actor.user("u_91c2")
FIXTURES = PROJECT_DIR / "tests" / "fixtures"


def title(text: str) -> None:
    print(f"\n== {text} " + "=" * max(0, 70 - len(text)))


def old_plan_workbook(kalgoa_population: int | str) -> bytes:
    """Two tabs: "Villages" has the data, "Notes" is only text (S7 and S8 in the story)."""
    book = Workbook()
    villages = book.active
    villages.title = "Villages"
    for row in (["Village", "Population"], ["Kalgoa 1", kalgoa_population], ["Kalgoa 2", 831]):
        villages.append(row)
    book.create_sheet("Notes").append(["Synthetic data"])
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


def create_plan(factory: sessionmaker[Session]) -> str:
    with transaction(factory) as db:
        sync_definitions(db, get_settings())
        plan = create_microplan(
            db,
            name="LLIN 2026 – Test District",
            campaign_template_id=active_templates(db)[0].id,
            boundary_code="TST_DIST",
            tenant_id=get_settings().hcm_tenant_id,
            actor=USER,
            boundaries=StaticBoundarySource(FIXTURES / "boundaries.json"),
        )
        print(f"{plan.id}  {plan.name}  status={plan.status.value}")
        return plan.id


def upload(
    factory: sessionmaker[Session],
    store: FileStore,
    plan_id: str,
    name: str,
    data: bytes,
    *,
    replaces: str | None = None,
) -> str:
    """What POST /microplans/{id}/files does. Prints the file and its sheets, returns the file id."""
    with transaction(factory) as db:
        file_id = receive_file(
            db,
            store,
            get_settings(),
            plan_id,
            original_name=name,
            data=data,
            actor=USER,
            replaces_file_id=replaces,
        ).id
        view = get_file(db, plan_id, file_id)
        f = view.file
        print(f"{f.id}  {f.original_name}  {f.size_bytes} bytes  sha256 {f.sha256[:8]}...  {f.status.value}")
        if f.error_message:
            print(f"  reason: {f.error_message}")
        if view.duplicate_of_file_id:
            print(f"  WARNING: same content as {view.duplicate_of_file_id}")
        for s in view.sheets:
            print(
                f"  sheet {s.sheet_index} {s.sheet_name!r}: "
                f"{s.total_rows} rows, {s.total_columns} columns, {s.status.value}"
            )
        return file_id


def show_rows(factory: sessionmaker[Session], plan_id: str, file_id: str) -> None:
    with transaction(factory) as db:
        [sheet] = get_file(db, plan_id, file_id).sheets
        for row in list_rows(db, sheet.id, limit=100):
            print(f"{row.row_number:>3}  {row.status.value}  {row.raw_cells}")


def show_summary(factory: sessionmaker[Session], plan_id: str) -> None:
    with transaction(factory) as db:
        title("Every upload of the plan")
        for v in list_files(db, plan_id):
            note = f"replaced by {v.replaced_by_file_id}" if v.replaced_by_file_id else ""
            print(f"{v.file.id}  {v.file.original_name:<24} {v.file.status.value:<7} {note}")
        title("Ch 11: issues")
        for i in list_issues(db, plan_id):
            print(f"{i.severity.value} / {i.status.value}: {i.message}\n  note: {i.decision_note}")
        title("Ch 12: the change history")
        print(f"plan status: {get_microplan(db, plan_id).status.value}")
        for e in history(db, plan_id):
            change = f"{e.before} -> {e.after}" if e.before is not None else f"-> {e.after}"
            print(f"{e.seq:>3}  {e.actor_type.value} {e.actor_id:<8} {e.command:<17} {change}")


def main() -> None:
    url = make_url(get_settings().require_database_url())
    demo_url = url.set(database=f"{url.database}_demo").render_as_string(hide_password=False)
    migrate.recreate_database(demo_url)
    migrate.upgrade(demo_url)
    factory = make_session_factory(create_engine(demo_url))
    messy = (FIXTURES / "messy_microplan.csv").read_bytes()

    with tempfile.TemporaryDirectory() as folder:
        store = LocalFileStore(Path(folder))
        title("Ch 1: the plan")
        plan_id = create_plan(factory)
        title("Ch 2: upload the messy CSV (F1, sheet S1)")
        messy_id = upload(factory, store, plan_id, "messy_microplan.csv", messy)
        title("Ch 3, moment A: all 11 rows, exactly as typed")
        show_rows(factory, plan_id, messy_id)
        title("The same file again: a warning, not an error")
        upload(factory, store, plan_id, "messy_microplan_copy.csv", messy)
        title("A photo (F2): recorded as failed, its bytes are not kept")
        upload(factory, store, plan_id, "photo_of_register.jpg", b"\xff\xd8\xff\xe0")
        title("Two tabs; one formula was saved without its result")
        old_id = upload(factory, store, plan_id, "ha_beta_2025.xlsx", old_plan_workbook("=450*2"))
        title("The corrected version replaces it (F7 -> F8)")
        upload(factory, store, plan_id, "ha_beta_2025_fixed.xlsx", old_plan_workbook(900), replaces=old_id)
        show_summary(factory, plan_id)
    print(f"\nDemo database: {make_url(demo_url).database} (recreated on every run)")


if __name__ == "__main__":
    main()
