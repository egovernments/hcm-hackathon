"""L8 demo: the targets of a final plan, written into HCM's own campaign file.

    docker compose up -d db
    uv run python scripts/demo_L8.py [--file CAMPAIGN.xlsx] [--save FILLED.xlsx]

Uses its own database (``<name>_demo``, recreated on every run) and a temporary folder. The plan is the
invented one of the story, and so is the campaign file of the tests. ``--file``: look into a real campaign
file instead; only its columns and counts are printed. Compare the output with docs/database.md, Ch 13.3.
"""

from __future__ import annotations

import argparse
import io
import sys
import tempfile
from pathlib import Path

from demo_L4 import FIXTURES, USER, Demo, title
from demo_L5 import finalise, missing_village
from openpyxl import load_workbook
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url

from app.adapters.db import migrate
from app.adapters.db.session import make_session_factory
from app.adapters.file_readers import ReadLimits, read_bytes
from app.adapters.hcm.boundary import StaticBoundarySource
from app.adapters.hcm.target_sheet import find_target_sheet
from app.adapters.storage import LocalFileStore
from app.core.config import get_settings
from app.services.boundary_matching.commands import BoundaryTools
from app.services.export.hcm_export import CampaignFile, HcmExport, fill_hcm_file, preview_hcm_file
from app.services.history.change_log import history
from app.services.mapping.propose import MappingTools
from app.services.microplans.commands import get_microplan
from tests.hcm_file import SHEET, hcm_file


def look_into(path: Path) -> None:
    """The columns of a campaign file, and how full they are. Nothing else of it is shown."""
    sheets = read_bytes("", path.name, path.read_bytes(), ReadLimits.from_settings(get_settings()))
    sheet = find_target_sheet(sheets)
    print(f'Sheet "{sheet.name}": {len(sheet.rows)} villages')
    for column in sheet.columns:
        filled = sum(column.key in row.values for row in sheet.rows)
        print(f"  {column.letter}  {column.key:<42}{filled:>5} filled  {column.label}")


def show_preview(export: HcmExport) -> None:
    fill = export.fill
    print(
        f"Version {export.version}: {fill.villages_filled} of the {fill.villages_in_plan} villages of the "
        f"plan are in the file, which has {fill.villages_in_file}\n"
    )
    print(f"  {'':<3}{'HCM column':<44}{'our number':<14}{'plan':>7}{'written':>9}")
    for c in fill.columns:
        print(
            f"  {c.column.letter:<3}{c.column.label:<44}{c.measure_label or '-':<14}"
            f"{c.plan_total:>7,}{c.written_total:>9,}"
        )
    print()
    for village in fill.without_code:
        print(f"  not in HCM:          {village.name}, {village.numbers}")
    for village in fill.not_in_file:
        print(f"  not in this file:    {village.name} ({village.boundary_code}), {village.numbers}")
    for row in fill.not_in_plan:
        print(f"  not in the plan:     {row.name} ({row.boundary_code}), stays as it is")
    for refused in fill.refused:
        print(f"  refused by HCM:      {refused.name}, {refused.column} = {refused.value}")


def show_rows(data: bytes) -> None:
    for row in load_workbook(io.BytesIO(data))[SHEET].iter_rows(min_row=3, values_only=True):
        print("  " + "".join(f"{'' if v is None else v!s:<12}" for v in row[1:7]))


def main() -> None:
    parser = argparse.ArgumentParser(description="Fill HCM's campaign file")
    parser.add_argument("--file", type=Path, help="look into this campaign file and stop")
    parser.add_argument("--save", type=Path, help="keep the filled example, to open it in Excel")
    options = parser.parse_args()
    if options.file:
        look_into(options.file)
        return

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
        title("L4 and L5: build the plan and make it final")
        demo.build()
        demo.override("Kalgoa 1", "population", 1040, "The golden set is more recent")
        missing_village(demo)
        demo.accept("Tikem Sud")
        finalise(demo, store)

        file = CampaignFile("campaign.xlsx", hcm_file(), columns={})
        title("The campaign file as HCM made it")
        show_rows(file.data)
        title("Preview: what goes where, and what is left out")
        show_preview(
            demo.run(lambda db: preview_hcm_file(db, store, settings, get_microplan(db, demo.plan_id), file))
        )
        title("The same file, filled")
        filled = demo.run(
            lambda db: fill_hcm_file(db, store, settings, get_microplan(db, demo.plan_id), file, actor=USER)
        )
        show_rows(filled.data)
        if options.save:
            options.save.write_bytes(filled.data)
            print(f"\nSaved as {options.save}")
        title("Ch 12: the change log has the fingerprints, not the file")
        entry = demo.run(lambda db: history(db, demo.plan_id))[-1]
        print(f"{entry.seq:>3}  {entry.actor_id}  {entry.command}  {entry.after}")
        for key, value in entry.payload.items():
            print(f"     {key:<16}{value}")
    print(f"\nDemo database: {make_url(demo_url).database} (recreated on every run)")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    main()
