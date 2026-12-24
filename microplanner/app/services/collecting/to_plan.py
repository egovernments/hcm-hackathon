"""Accepted answers -> the same rows, columns and places as an uploaded file (docs/database.md, Ch 14.8).

So the engine has one way to build a plan: the lineage of a number, the final checks and a corrected answer
work as they do for files. Each health area is one "file"; its places are matched by HCM code, not by name.
"""

from __future__ import annotations

import json
from collections import Counter
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import partial
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    EXTRA_INFO,
    BoundaryMatch,
    BoundaryMatchStatus,
    CollectionAnswer,
    ColumnMapping,
    FileSheet,
    FileStatus,
    FileType,
    FormDefinition,
    MappingMethod,
    Microplan,
    MicroplanStatus,
    RowStatus,
    SheetStatus,
    SkipReason,
    UploadedFile,
)
from app.adapters.db.session import undo_on_failure
from app.adapters.file_readers import RawSheet
from app.adapters.hcm.boundary import BoundaryNode, BoundarySource
from app.adapters.storage import FileStore
from app.core.config import Settings
from app.core.errors import ConflictError
from app.domain.actor import Actor
from app.domain.profile import Profile
from app.services.boundary_matching.area import Area
from app.services.boundary_matching.names import HEALTH_AREA, SETTLEMENT
from app.services.collecting.collection import AreaView, area_of_plan, collection_view, lock_collection
from app.services.collecting.forms import SITE, Layout, Question
from app.services.history.change_log import record
from app.services.mapping.clean_rows import CleanRow, read_cell
from app.services.mapping.sheets import plan_profile, refresh_plan, reset_sheet, save_clean_rows
from app.services.microplans.commands import change_status, get_microplan
from app.services.upload.receive import save_sheet
from app.utils.ids import row_id, sha256_bytes
from app.utils.text import norm

SHEET = "Answer"
SENT_BACK = "The answer was sent back"
_CAN_BUILD = (MicroplanStatus.DRAFT, MicroplanStatus.MAPPING_REVIEW, MicroplanStatus.ISSUE_REVIEW)


@dataclass(frozen=True)
class _Row:
    """One village as it goes into the plan."""

    name: str
    node: BoundaryNode | None  # empty: HCM does not know it
    values: Mapping[str, Any]


def use_answers(
    session: Session,
    store: FileStore,
    settings: Settings,
    microplan_id: str,
    actor: Actor,
    *,
    boundaries: BoundarySource,
) -> None:
    """Bring the rows of the plan in line with the accepted answers. The build comes after this."""
    lock_collection(session, microplan_id)
    plan = get_microplan(session, microplan_id)
    if plan.status not in _CAN_BUILD:
        raise ConflictError(f"the plan is {plan.status.value}; reopen it before you use other answers")
    views = collection_view(session, settings, microplan_id).areas
    if not any(view.accepted for view in views):
        raise ConflictError("accept at least one answer first")
    area = area_of_plan(session, plan, boundaries, fresh=True)
    plan.level_map = dict(area.level_map)
    if plan.status is not MicroplanStatus.MAPPING_REVIEW:
        change_status(session, plan.id, MicroplanStatus.MAPPING_REVIEW, actor)

    writer = _Writer(session, store, plan, actor, area=area, profile=plan_profile(session, plan))
    names = _distinct({v.area.boundary_code: v.area.boundary_name for v in views})
    added = [v for v in views if v.accepted and v.accepted.uploaded_file_id is None]
    for view in added:
        writer.add(view, names[view.area.boundary_code])
    left_out = [v for v in views if not v.accepted and _file_of(v)]
    for view in left_out:
        writer.leave_out(view, names[view.area.boundary_code])
    refresh_plan(session, plan, writer.profile)
    record(
        session,
        plan.id,
        actor,
        "use_answers",
        target_table="uploaded_file",
        after=f"{sum(v.accepted is not None for v in views)} health areas",
        payload={
            "added": [v.area.boundary_code for v in added],
            "left_out": [v.area.boundary_code for v in left_out],
            "without_an_answer": [v.area.boundary_code for v in views if not v.accepted],
        },
    )


def _file_of(view: AreaView) -> str | None:
    """The newest file of this health area in the plan."""
    return next((a.uploaded_file_id for a in reversed(view.answers) if a.uploaded_file_id), None)


def _distinct(names: Mapping[str, str]) -> dict[str, str]:
    """HCM can have two places with one name; in a plan the name has to say which one it is."""
    count = Counter(map(norm, names.values()))
    return {code: f"{name} ({code})" if count[norm(name)] > 1 else name for code, name in names.items()}


class _Writer:
    def __init__(
        self,
        session: Session,
        store: FileStore,
        plan: Microplan,
        actor: Actor,
        *,
        area: Area,
        profile: Profile,
    ) -> None:
        self._session, self._store, self._plan, self._actor = session, store, plan, actor
        self._area = area
        self.profile = profile

    def add(self, view: AreaView, area_name: str) -> None:
        answer = view.accepted
        assert answer is not None
        form = self._session.get_one(FormDefinition, answer.form_definition_id)
        layout = Layout.load(form.layout)
        rows = self._villages(view, answer)
        file = self._save_file(view, answer, form)
        self._save_rows(file, area_name, rows, layout, answer.answers["sites"])
        self._match(view, area_name, rows)
        answer.uploaded_file_id = file.id
        self._session.flush()

    def leave_out(self, view: AreaView, area_name: str) -> None:
        """It was in the plan, and then the planner sent it back."""
        for sheet in self._session.scalars(
            select(FileSheet).where(FileSheet.uploaded_file_id == _file_of(view))
        ).all():
            if sheet.status is not SheetStatus.IGNORED:
                reset_sheet(self._session, sheet, SheetStatus.IGNORED, SENT_BACK)
        self._forget_matches(area_name)

    # ------------------------------------------------------------ rows
    def _villages(self, view: AreaView, answer: CollectionAnswer) -> list[_Row]:
        nodes = self._area.settlements_under(view.area.boundary_code).nodes
        answers = answer.answers["villages"]
        if gone := sorted(answers.keys() - nodes.keys()):
            raise ConflictError(
                f"{view.area.boundary_name}: HCM no longer has {', '.join(gone)}. Send the answer back, so "
                "that it is filled in for the villages of today"
            )
        names = _distinct({n.code: n.name for n in nodes.values()})
        known = [_Row(names[code], nodes[code], values) for code, values in answers.items()]
        new = [_Row(str(v["name"]), None, v) for v in answer.answers["new_villages"]]
        return sorted(known, key=lambda r: r.name) + new

    def _save_file(self, view: AreaView, answer: CollectionAnswer, form: FormDefinition) -> UploadedFile:
        """The answer as it was accepted, kept like the bytes of any other file."""
        content = {
            "health_area": {"code": view.area.boundary_code, "name": view.area.boundary_name},
            "round": answer.round,
            "form_version": form.version,
            "answers": answer.answers,
        }
        data = json.dumps(content, ensure_ascii=False, sort_keys=True).encode()
        file_id = row_id("uf")
        path = f"uploads/{self._plan.id}/{file_id}.json"
        file = UploadedFile(
            id=file_id,
            microplan_id=self._plan.id,
            original_name=f"Answer of {view.area.boundary_name}, round {answer.round}",
            file_type=FileType.FORM,
            size_bytes=len(data),
            sha256=sha256_bytes(data),
            storage_path=path,
            status=FileStatus.OPENED,
            replaces_file_id=_file_of(view),
            uploaded_by=self._actor.id,
        )
        self._session.add(file)
        self._session.flush()
        undo_on_failure(self._session, partial(self._store.delete, path))
        self._store.save(path, data)
        return file

    def _save_rows(
        self,
        file: UploadedFile,
        area_name: str,
        rows: list[_Row],
        layout: Layout,
        sites: Iterable[Mapping[str, Any]],
    ) -> None:
        has_new = any(row.node is None for row in rows)
        questions = [*(layout.new_villages if has_new else layout.villages), *layout.sites]
        about_site = {norm(s["name"]): s for s in sites}
        header = ["Health area", "Village", *(q.label for q in questions)]
        cells = [
            [area_name, row.name, *(_cell(q, row.values, about_site, layout) for q in questions)]
            for row in rows
        ]
        sheet = save_sheet(
            self._session, file, 0, RawSheet(file_id=file.id, sheet=SHEET, rows=[header, *cells])
        )
        sheet.header_row_number = 1
        columns = [HEALTH_AREA, SETTLEMENT, *(q.key for q in questions)]
        self._save_columns(sheet, header, [*(None, None), *questions], columns)
        fields = [None if q.is_own else q.key for q in questions]
        clean = [CleanRow(1, RowStatus.SKIPPED, SkipReason.HEADER)]
        clean += [
            CleanRow(number, RowStatus.KEPT, values=self._clean([HEALTH_AREA, SETTLEMENT, *fields], row))
            for number, row in enumerate(cells, start=2)
        ]
        save_clean_rows(self._session, sheet, clean, self.profile)

    def _clean(self, fields: list[str | None], row: list[Any]) -> dict[str, Any]:
        """Read like the cell of a file, so that the final check finds the same."""
        return {
            field: read_cell(raw, field, self.profile, lambda *_: None)
            for field, raw in zip(fields, row, strict=True)
            if field is not None and raw is not None
        }

    def _save_columns(
        self, sheet: FileSheet, header: list[str], questions: list[Question | None], keys: list[str]
    ) -> None:
        """Nothing to propose: the form says what each column means."""
        now = datetime.now(UTC)
        letters = RawSheet(file_id="", sheet="", rows=[header]).cells_by_letter(0)
        for letter, question, key in zip(letters, questions, keys, strict=True):
            own = question is not None and question.is_own
            self._session.add(
                ColumnMapping(
                    id=f"{sheet.id}:{letter}",
                    microplan_id=sheet.microplan_id,
                    file_sheet_id=sheet.id,
                    column_letter=letter,
                    header_text=letters[letter],
                    field=EXTRA_INFO if own else key,
                    extra_label=letters[letter] if own else None,
                    method=MappingMethod.USER,
                    is_confirmed=True,
                    confirmed_by=self._actor.id,
                    confirmed_at=now,
                )
            )
        self._session.flush()

    # ------------------------------------------------------------ places
    def _match(self, view: AreaView, area_name: str, rows: list[_Row]) -> None:
        """By code. A village HCM does not know is new: the planner accepted it with the answer."""
        self._forget_matches(area_name)
        node = self._area.place(HEALTH_AREA, view.area.boundary_code)
        parent = self._place(HEALTH_AREA, None, area_name, node, len(rows))
        for row in rows:
            self._place(SETTLEMENT, parent.id, row.name, row.node, 1)

    def _forget_matches(self, area_name: str) -> None:
        """Not in the plan any more, unless the answer that comes now has them again."""
        area = self._match_of(HEALTH_AREA, None, area_name)
        if area is None:
            return
        area.row_count = 0
        self._session.execute(
            update(BoundaryMatch).where(BoundaryMatch.parent_match_id == area.id).values(row_count=0)
        )

    def _match_of(self, level: str, parent_id: str | None, name: str) -> BoundaryMatch | None:
        return self._session.scalar(
            select(BoundaryMatch).where(
                BoundaryMatch.microplan_id == self._plan.id,
                BoundaryMatch.level == level,
                BoundaryMatch.parent_match_id.is_not_distinct_from(parent_id),
                BoundaryMatch.name_in_file == name,
            )
        )

    def _place(
        self, level: str, parent_id: str | None, name: str, node: BoundaryNode | None, row_count: int
    ) -> BoundaryMatch:
        match = self._match_of(level, parent_id, name) or BoundaryMatch(
            microplan_id=self._plan.id, level=level, parent_match_id=parent_id, name_in_file=name
        )
        match.status = BoundaryMatchStatus.MATCHED if node else BoundaryMatchStatus.NEW_SETTLEMENT
        match.boundary_code = node.code if node else None
        match.boundary_name = node.name if node else None
        match.candidates = []
        match.decided_by = None if node else self._actor.id
        match.decided_at = None if node else datetime.now(UTC)
        match.row_count = row_count
        self._session.add(match)
        self._session.flush()
        return match


def _cell(
    question: Question, village: Mapping[str, Any], sites: Mapping[str, Mapping[str, Any]], layout: Layout
) -> Any:
    """What a site has, such as its vehicle, stands in the row of each of its villages."""
    values = village
    if question in layout.sites:
        values = sites.get(norm(village.get(SITE)), {})
    value = values.get(question.key)
    return {True: "Yes", False: "No"}[value] if isinstance(value, bool) else value
