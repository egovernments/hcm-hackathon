"""L2 demo: what do the columns and values mean, and which rows are villages?

    docker compose up -d db
    uv run python scripts/demo_L2.py            # offline: prepared answers instead of Claude
    uv run python scripts/demo_L2.py --live     # asks Claude (needs MP_LLM_PROVIDER=claude), shows the cost

Uses its own database (``<name>_demo``, recreated on every run) and a temporary folder for the files, so
your dev data is never touched. All data is invented. Compare the output with docs/database.md, Ch 3
(moment B), 4 and 5.
"""

from __future__ import annotations

import io
import json
import sys
import tempfile
from pathlib import Path
from typing import Any

from openpyxl import Workbook
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url

from app.adapters.db import migrate
from app.adapters.db.models import FileSheet
from app.adapters.db.session import make_session_factory, transaction
from app.adapters.hcm.boundary import StaticBoundarySource
from app.adapters.llm import LLMProvider, build_llm
from app.adapters.llm.claude import ClaudeProvider
from app.adapters.llm.fake import FakeLLM
from app.adapters.storage import LocalFileStore
from app.core.config import PROJECT_DIR, get_settings
from app.domain.actor import Actor
from app.services.history.change_log import history
from app.services.issues.commands import list_issues
from app.services.mapping.commands import confirm_sheet, set_column, set_value
from app.services.mapping.propose import MappingTools, propose_plan, propose_values
from app.services.mapping.queries import MappingView, mapping_view
from app.services.master_data import sync_definitions
from app.services.microplans.commands import create_microplan, get_microplan
from app.services.templates.sync import active_templates
from app.services.upload.queries import list_rows
from app.services.upload.receive import receive_file

USER = Actor.user("u_91c2")
FIXTURES = PROJECT_DIR / "tests" / "fixtures"
USD_PER_MILLION_TOKENS = {"input_tokens": 4.0, "output_tokens": 20.0}  # claude-opus-5-5

SHOWN = (
    "health_area",
    "site",
    "settlement",
    "population",
    "residence_type",
    "distance_to_site_km",
    "transport_mode",
)

# What Claude would say, for the offline run: header -> field, value -> code.
PREPARED = {
    "Health Area": "health_area",
    "Site Name": "site",
    "Village": "settlement",
    "Population": "population",
    "Residence Type": "residence_type",
    "Distance (km)": "distance_to_site_km",
    "Transport": "transport_mode",
    "Contact Person": "personal_data",
    "Health facility": "health_area",
    "Locality": "settlement",
    "Pop. 2025 (est.)": "population",
    "Km to post": "distance_to_site_km",
    "Setting": "residence_type",
    "Vehicle": "transport_mode",
    "Villages": "settlement",
    "motorbike": "motorbike",
    "motor bike": "motorbike",
    "urban": "urban",
    "rural": "rural",
    "boat": "canoe",
    "camp": "refugee_camp",
}


def title(text: str) -> None:
    print(f"\n== {text} " + "=" * max(0, 78 - len(text)))


def prepared_llm() -> FakeLLM:
    def columns(prompt: str) -> dict[str, Any]:
        asked = json.loads(prompt)["columns"]
        return {
            "columns": [
                {"column": x, "field": PREPARED[h], "confidence": 0.95, "reason": f"{h} names it"}
                for x, h in asked.items()
                if h in PREPARED
            ],
            "unmapped": [x for x, h in asked.items() if h not in PREPARED],
        }

    def values(prompt: str) -> dict[str, Any]:
        return {
            "values": [
                {"field": f, "raw": raw, "code": PREPARED.get(raw, "unknown"), "confidence": 0.9}
                for f, question in json.loads(prompt).items()
                for raw in question["values_in_file"]
            ]
        }

    llm = FakeLLM()
    llm.register("ColumnAnswers", columns)
    llm.register("ValueAnswers", values)
    return llm


def harder_workbook() -> bytes:
    """Other words for the same things, a summary with counts, and notes (Ch 4.6 and 5.6)."""
    book = Workbook()
    villages = book.active
    villages.title = "Villages"
    for row in (
        ["Health facility", "Locality", "Pop. 2025 (est.)", "Km to post", "Setting", "Vehicle", "Remarks"],
        ["HA Gamma", "Old Port", "4,850", 4, "Camp", "Boat", "near the river"],
        [None, "Hill View", "about 900", 9, "Rural", None, None],
        [None, "Totalpur", 450, 7, None, "Bicycle", None],
    ):
        villages.append(row)
    summary = book.create_sheet("Summary")
    for row in (["Health facility", "Villages", "Population"], ["HA Gamma", 3, 6200]):
        summary.append(row)
    book.create_sheet("Notes").append(["Synthetic data"])
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


def show_screen(view: MappingView) -> None:
    for s in view.sheets:
        state = f"{s.sheet.status.value}" + (f": {s.sheet.ignore_reason}" if s.sheet.ignore_reason else "")
        print(f"\nsheet {s.sheet.sheet_name!r}  header row {s.sheet.header_row_number}  {state}")
        for c in s.columns if s.sheet.status.value != "ignored" else []:
            tick = "x" if c.is_confirmed else " "
            method = c.method.value
            print(
                f"  [{tick}] {c.column_letter}  {c.header_text or '':<18} -> {c.field:<20} {method:<12}"
                f" AI {c.ai_field or '-':<20} code {c.rule_field or '-'} {c.rule_score or ''}"
            )
        for point in s.open_points:
            print(f"      to do: {point}")
    print()
    for v in view.values:
        tick = "x" if v.is_confirmed else " "
        print(
            f"  [{tick}] {v.field:<15} {v.raw_value:<11} -> {v.code or '(no code)':<13} {v.method.value:<12}"
            f" code {v.rule_code} {v.rule_score}  rows {v.row_count}"
        )
    print(f"\nready: {view.ready}")


class Demo:
    def __init__(self, tools: MappingTools) -> None:
        self.tools = tools
        with transaction(tools.sessions) as db:
            sync_definitions(db, tools.settings)
            self.plan_id = create_microplan(
                db,
                name="LLIN 2026 – Test District",
                campaign_template_id=active_templates(db)[0].id,
                boundary_code="TST_DIST",
                tenant_id=tools.settings.hcm_tenant_id,
                actor=USER,
                boundaries=StaticBoundarySource(FIXTURES / "boundaries.json"),
            ).id

    def upload(self, name: str, data: bytes) -> None:
        t = self.tools
        with transaction(t.sessions) as db:
            receive_file(db, t.store, t.settings, self.plan_id, original_name=name, data=data, actor=USER)

    def view(self) -> MappingView:
        with transaction(self.tools.sessions) as db:
            plan = get_microplan(db, self.plan_id)
            return mapping_view(db, plan, auto_accept=self.tools.settings.column_auto_accept)

    def propose(self) -> None:
        propose_plan(self.tools, self.plan_id, USER)
        show_screen(self.view())

    def sheet(self, name: str) -> FileSheet:
        return next(s.sheet for s in self.view().sheets if s.sheet.sheet_name == name)

    def set_column(self, sheet: str, letter: str, field: str) -> None:
        t = self.tools
        sheet_id = self.sheet(sheet).id
        with transaction(t.sessions) as db:
            set_column(
                db, t.store, t.settings, self.plan_id, sheet_id, letter=letter, field=field, actor=USER
            )
        propose_values(t, self.plan_id)

    def set_value(self, raw: str, code: str | None) -> None:
        value = next(v for v in self.view().values if v.raw_value == raw)
        with transaction(self.tools.sessions) as db:
            set_value(db, self.plan_id, value.id, code, USER)
        print(f"  {raw} -> {code or '(no code)'}")

    def confirm(self, sheet: str) -> None:
        sheet_id = self.sheet(sheet).id
        with transaction(self.tools.sessions) as db:
            confirm_sheet(db, self.plan_id, sheet_id, USER)
        with transaction(self.tools.sessions) as db:
            for row in list_rows(db, sheet_id, limit=100):
                if row.clean_values:
                    clean = " · ".join(str(row.clean_values[f]) for f in SHOWN if f in row.clean_values)
                    print(f"{row.row_number:>3}  kept     {clean}")
                    if row.filled_down:
                        print(f"               copied: {row.filled_down}")
                else:
                    reason = row.skip_reason.value if row.skip_reason else ""
                    print(f"{row.row_number:>3}  skipped  {reason}")
        done = self.sheet(sheet)
        print(f"\n{done.rows_kept} kept, {done.rows_skipped} skipped")

    def summary(self) -> None:
        with transaction(self.tools.sessions) as db:
            title("Ch 11: issues")
            for i in list_issues(db, self.plan_id):
                print(f"{i.severity.value} / {i.status.value}: {i.message}")
            title("Ch 12: the change history")
            for e in history(db, self.plan_id):
                change = f"{e.before} -> {e.after}" if e.before is not None else f"-> {e.after}"
                print(f"{e.seq:>3}  {e.actor_type.value} {e.actor_id:<8} {e.command:<17} {change}")


def show_cost(llm: LLMProvider) -> None:
    if isinstance(llm, ClaudeProvider):
        title("What Claude cost")
        cost = sum(llm.usage.get(k, 0) * price / 1e6 for k, price in USD_PER_MILLION_TOKENS.items())
        print(f"{llm.usage or 'no answer from Claude: see the warnings above'}  about {cost:.4f} USD")


def main(*, live: bool) -> None:
    settings = get_settings()
    if live and settings.llm_provider != "claude":
        sys.exit("--live needs MP_LLM_PROVIDER=claude and ANTHROPIC_API_KEY in microplanner/.env")
    llm = build_llm() if live else prepared_llm()
    url = make_url(settings.require_database_url())
    demo_url = url.set(database=f"{url.database}_demo").render_as_string(hide_password=False)
    migrate.recreate_database(demo_url)
    migrate.upgrade(demo_url)
    sessions = make_session_factory(create_engine(demo_url))

    with tempfile.TemporaryDirectory() as folder:
        demo = Demo(MappingTools(sessions, LocalFileStore(Path(folder)), settings, llm))
        demo.upload("messy_microplan.csv", (FIXTURES / "messy_microplan.csv").read_bytes())
        title("Ch 4 and 5: the messy CSV. AI and code agree, so everything is ticked")
        demo.propose()
        title("Ch 3, moment B: the user confirms, and every row gets an answer")
        demo.confirm("messy_microplan")

        demo.upload("ha_gamma_2025.xlsx", harder_workbook())
        title("A harder file: other words, a summary with counts, notes")
        demo.propose()
        if live:
            print("\nWith --live the answers can differ, so the corrections below are left out.")
        else:
            title("The user ticks what Claude got right, and corrects the camp")
            demo.set_column("Villages", "C", "population")
            demo.set_column("Villages", "D", "distance_to_site_km")
            demo.set_value("boat", "canoe")
            demo.set_value("camp", "nomadic_camp")
            demo.set_value("bicycle", None)
            title('The harder sheet: "4,850" is 4850, "about 900" is not a number, Totalpur is a village')
            demo.confirm("Villages")
        demo.summary()
    show_cost(llm)
    print(f"\nDemo database: {make_url(demo_url).database} (recreated on every run)")


if __name__ == "__main__":
    main(live="--live" in sys.argv[1:])
