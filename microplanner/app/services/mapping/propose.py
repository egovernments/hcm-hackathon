"""Propose what the columns and values of the stored sheets mean (docs/database.md, Ch 4 and 5).

Waiting for Claude can take seconds, so it never happens inside a database transaction. Each step is
read (short transaction) -> ask (no transaction) -> save (short transaction, plan locked). What was read
may have changed by then, so the save step checks again.
"""

from __future__ import annotations

import logging
import threading
from collections import defaultdict
from collections.abc import Mapping
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field

from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import (
    PERSONAL_DATA,
    UNMAPPED,
    ColumnMapping,
    FileSheet,
    SheetStatus,
    ValueMapping,
)
from app.adapters.db.session import transaction
from app.adapters.llm import LLMProvider, LLMUnavailableError
from app.adapters.storage import FileStore
from app.core.config import Settings
from app.core.errors import InvalidInputError
from app.domain.actor import Actor
from app.domain.profile import Profile
from app.services.history.change_log import record
from app.services.mapping.ai import UNKNOWN, ask_columns, ask_values
from app.services.mapping.clean_rows import why_ignore
from app.services.mapping.matching import (
    ColumnProposal,
    GridRow,
    Guess,
    ValueProposal,
    find_header_row,
    headers_of,
    propose_columns,
    propose_value,
)
from app.services.mapping.personal_data import remove_cells, restore_cells
from app.services.mapping.sheets import (
    ValueKey,
    active_sheets,
    check_mapping_open,
    columns_by_sheet,
    get_active_sheet,
    load_rows,
    lock_for_mapping,
    plan_profile,
    refresh_plan,
    reset_sheet,
    value_rows,
)
from app.services.microplans.commands import get_microplan
from app.utils.ids import row_id

log = logging.getLogger(__name__)


@dataclass
class Asker:
    """Asks Claude, and stops asking once it turns out to be unreachable."""

    llm: LLMProvider | None
    parallel: int
    _down: threading.Event = field(default_factory=threading.Event)

    def columns(self, sheets: list[SheetToMap], profile: Profile) -> list[dict[str, Guess] | None]:
        def ask(sheet: SheetToMap) -> dict[str, Guess] | None:
            if sheet.header_row is None or self._down.is_set():
                return None
            try:
                return ask_columns(self.llm, headers_of(sheet.rows, sheet.header_row), profile)
            except LLMUnavailableError as exc:
                self._give_up(exc)
                return None

        with ThreadPoolExecutor(max_workers=self.parallel) as pool:
            return list(pool.map(ask, sheets))

    def values(self, new: Mapping[str, list[str]], profile: Profile) -> dict[ValueKey, Guess] | None:
        if self._down.is_set():
            return None
        try:
            return ask_values(self.llm, new, profile)
        except LLMUnavailableError as exc:
            self._give_up(exc)
            return None

    def _give_up(self, exc: LLMUnavailableError) -> None:
        if not self._down.is_set():
            log.warning("mapping goes on without the AI: %s", exc)
        self._down.set()


@dataclass(frozen=True)
class SheetToMap:
    id: str
    rows: list[GridRow]
    header_row: int | None


@dataclass(frozen=True)
class MappingTools:
    """What the mapping steps need from outside."""

    sessions: sessionmaker[Session]
    store: FileStore
    settings: Settings
    llm: LLMProvider | None

    def asker(self) -> Asker:
        return Asker(self.llm, self.settings.llm_parallel_calls)


# ---------------------------------------------------------------- commands
def propose_plan(tools: MappingTools, microplan_id: str, actor: Actor) -> None:
    """Map every sheet nobody has looked at yet, and propose which sheets to use."""
    with transaction(tools.sessions) as db:
        plan = get_microplan(db, microplan_id)
        check_mapping_open(plan)
        profile = plan_profile(db, plan)
        waiting = [_to_map(tools, db, s, profile) for s in _not_looked_at(db, microplan_id)]
    asker = tools.asker()
    answers = asker.columns(waiting, profile)
    with transaction(tools.sessions) as db:
        lock_for_mapping(db, microplan_id)
        still_waiting = {s.id: s for s in _not_looked_at(db, microplan_id)}
        for read, answer in zip(waiting, answers, strict=True):
            if sheet := still_waiting.get(read.id):
                _save_columns(tools, db, sheet, read, answer, profile=profile, actor=actor, on_request=False)
    propose_values(tools, microplan_id, asker)


def propose_sheet(
    tools: MappingTools,
    microplan_id: str,
    sheet_id: str,
    actor: Actor,
    *,
    header_row_number: int | None = None,
) -> None:
    """Map one sheet again from scratch. Asking for it also switches an ignored sheet back on."""
    with transaction(tools.sessions) as db:
        plan = get_microplan(db, microplan_id)
        check_mapping_open(plan)
        profile = plan_profile(db, plan)
        sheet = get_active_sheet(db, microplan_id, sheet_id)
        read = _to_map(tools, db, sheet, profile, header_row_number)
    asker = tools.asker()
    [answer] = asker.columns([read], profile)
    with transaction(tools.sessions) as db:
        lock_for_mapping(db, microplan_id)
        sheet = get_active_sheet(db, microplan_id, sheet_id)
        _save_columns(tools, db, sheet, read, answer, profile=profile, actor=actor, on_request=True)
    propose_values(tools, microplan_id, asker)


def propose_values(tools: MappingTools, microplan_id: str, asker: Asker | None = None) -> None:
    """Propose a code for every category value of the plan that has no row yet, and recount them all."""
    asker = asker or tools.asker()
    with transaction(tools.sessions) as db:
        plan = lock_for_mapping(db, microplan_id)
        profile = plan_profile(db, plan)
        usage = refresh_plan(db, plan, profile)
        known = value_rows(db, microplan_id).keys()
        new = sorted({key for used in usage.values() for key in used} - known)
    if not new:
        return
    by_field: dict[str, list[str]] = defaultdict(list)
    for f, raw in new:
        by_field[f].append(raw)
    answers = asker.values(by_field, profile)
    auto = tools.settings.column_auto_accept
    proposals = [propose_value(raw, f, profile, answers, auto_accept=auto) for f, raw in new]
    with transaction(tools.sessions) as db:
        plan = lock_for_mapping(db, microplan_id)
        added = _save_values(db, microplan_id, proposals)
        if not added:
            return
        refresh_plan(db, plan, profile)
        record(
            db,
            microplan_id,
            Actor.agent() if answers is not None else Actor.system(),
            "map_value",
            target_table="value_mapping",
            after=f"{len(added)} values",
            payload={"codes": [{"field": p.field, "raw_value": p.raw_value, "code": p.code} for p in added]},
        )


# ---------------------------------------------------------------- read
def _not_looked_at(session: Session, microplan_id: str) -> list[FileSheet]:
    pending = [s for s in active_sheets(session, microplan_id) if s.status is SheetStatus.PENDING]
    mapped = columns_by_sheet(session, [s.id for s in pending])
    return [s for s in pending if s.id not in mapped]


def _to_map(
    tools: MappingTools, session: Session, sheet: FileSheet, profile: Profile, header_row: int | None = None
) -> SheetToMap:
    rows = load_rows(session, sheet.id)
    if header_row is None:
        header_row = find_header_row(rows, profile, auto_accept=tools.settings.column_auto_accept)
    elif not any(row.number == header_row and row.cells for row in rows):
        raise InvalidInputError(f"row {header_row} of this sheet is empty or does not exist")
    return SheetToMap(sheet.id, rows, header_row)


# ---------------------------------------------------------------- save
def _save_columns(
    tools: MappingTools,
    session: Session,
    sheet: FileSheet,
    read: SheetToMap,
    answers: dict[str, Guess] | None,
    *,
    profile: Profile,
    actor: Actor,
    on_request: bool,
) -> None:
    before = columns_by_sheet(session, [sheet.id])[sheet.id]
    hidden = [c.column_letter for c in before if c.field == PERSONAL_DATA]
    restore_cells(session, tools.store, tools.settings, sheet, hidden)
    for column in before:
        session.delete(column)
    session.flush()  # the new rows get the same ids

    proposals: list[ColumnProposal] = []
    if read.header_row is not None:
        proposals = propose_columns(
            read.rows,
            read.header_row,
            profile,
            answers,
            auto_accept=tools.settings.column_auto_accept,
            max_category_values=tools.settings.max_category_values,
        )
    columns = [_column_row(sheet, p) for p in proposals]
    session.add_all(columns)
    sheet.header_row_number = read.header_row
    session.flush()
    remove_cells(session, sheet, [c.column_letter for c in columns if c.field == PERSONAL_DATA])

    reason = why_ignore(read.rows, read.header_row, proposals, profile)
    if on_request and columns:
        reason = None  # the user wants this sheet, so they decide what is missing
    reset_sheet(session, sheet, SheetStatus.IGNORED if reason else SheetStatus.PENDING, reason)
    record(
        session,
        sheet.microplan_id,
        Actor.agent() if answers is not None else Actor.system(),
        "map_column",
        target_table="file_sheet",
        target_id=sheet.id,
        after=f"{len(columns)} columns",
        payload={
            "header_row_number": read.header_row,
            "columns": {c.column_letter: c.field for c in columns},
            "ignore_reason": reason,
            "requested_by": actor.id,
        },
    )


def _column_row(sheet: FileSheet, p: ColumnProposal) -> ColumnMapping:
    return ColumnMapping(
        id=f"{sheet.id}:{p.letter}",
        microplan_id=sheet.microplan_id,
        file_sheet_id=sheet.id,
        column_letter=p.letter,
        header_text=p.header,
        field=p.field,
        ai_field=(p.ai.pick or UNMAPPED) if p.ai else None,
        ai_confidence=p.ai.score / 100 if p.ai and p.ai.pick else None,
        ai_reason=p.ai.reason if p.ai else None,
        rule_field=p.rule.pick,
        rule_score=p.rule.score if p.rule.pick else None,
        method=p.method,
        is_confirmed=p.confirmed,
    )


def _save_values(session: Session, microplan_id: str, proposals: list[ValueProposal]) -> list[ValueProposal]:
    """Returns the added ones. Somebody else may have added a value in the meantime: theirs stays."""
    rows = [
        {
            "id": row_id("vm"),
            "microplan_id": microplan_id,
            "field": p.field,
            "raw_value": p.raw_value,
            "code": p.code,
            "ai_code": (p.ai.pick or UNKNOWN) if p.ai else None,
            "ai_confidence": p.ai.score / 100 if p.ai else None,
            "rule_code": p.rule.pick,
            "rule_score": p.rule.score if p.rule.pick else None,
            "method": p.method,
            "is_confirmed": p.confirmed,
            "row_count": 0,
        }
        for p in proposals
    ]
    stmt = pg_insert(ValueMapping).values(rows).on_conflict_do_nothing()
    returned = session.execute(stmt.returning(ValueMapping.field, ValueMapping.raw_value))
    added = {(row.field, row.raw_value) for row in returned}
    return [p for p in proposals if (p.field, p.raw_value) in added]
