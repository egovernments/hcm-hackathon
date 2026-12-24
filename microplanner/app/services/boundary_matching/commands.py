"""Link the places of the files to HCM boundaries (docs/database.md, Ch 6).

Top-down: health areas first, then villages only under their matched health area. As long as a health area
is not known in HCM, its villages only get suggestions from the whole area of the plan.

HCM is asked outside any database transaction. The save step then locks the plan and checks again.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import BoundaryMatch, BoundaryMatchStatus, Microplan
from app.adapters.db.session import transaction
from app.adapters.hcm.boundary import BoundaryNode, BoundarySource
from app.core.config import Settings
from app.core.errors import ConflictError, InvalidInputError, NotFoundError
from app.domain.actor import Actor
from app.services.boundary_matching.area import Area, LevelMap, check_level_map, guess_level_map
from app.services.boundary_matching.issues import check_places
from app.services.boundary_matching.names import HEALTH_AREA, SETTLEMENT, NameMatch, match_name
from app.services.boundary_matching.queries import villages_in_files
from app.services.history.change_log import record
from app.services.issues.commands import BOUNDARY_UNMATCHED, find_issue
from app.services.mapping.sheets import (
    active_sheets,
    check_mapping_open,
    lock_for_mapping,
    mapping_ready,
    plan_profile,
)
from app.services.microplans.commands import get_microplan
from app.utils.ids import row_id

SEARCH_RESULTS = 20


@dataclass(frozen=True)
class BoundaryTools:
    """What the matching needs from outside."""

    sessions: sessionmaker[Session]
    boundaries: BoundarySource
    settings: Settings


@dataclass(frozen=True)
class Found:
    """One HCM place for the search box."""

    node: BoundaryNode
    under: str | None


# ---------------------------------------------------------------- match everything
def match_places(
    tools: BoundaryTools, microplan_id: str, actor: Actor, *, level_map: Mapping[str, str] | None = None
) -> None:
    """Match every place of the confirmed sheets. Can run again: what a user decided stays."""
    with transaction(tools.sessions) as db:
        plan = get_microplan(db, microplan_id)
        check_mapping_open(plan)
        _check_mapping_done(db, microplan_id)
        scope = plan.boundary_code
    nodes = tools.boundaries.descendants(scope, fresh=True)
    types = tools.boundaries.levels()
    if not nodes:
        raise ConflictError(f"HCM does not know the boundary {scope} of this plan any more")
    with transaction(tools.sessions) as db:
        plan = lock_for_mapping(db, microplan_id)
        _check_mapping_done(db, microplan_id)
        before = plan.level_map
        plan.level_map = _choose_level_map(db, plan, types, level_map)
        matcher = _Matcher(Area(nodes, plan.level_map), tools.settings)
        changed = _match_all(db, plan, matcher)
        check_places(db, plan.id)
        counts = _counts(list(matcher.seen))
        record(
            db,
            microplan_id,
            Actor.system(),
            "resolve_boundary",
            target_table="boundary_match",
            after=f"{sum(counts.values())} places",
            payload={
                "counts": counts,
                "changed": changed,
                "level_map": plan.level_map,
                "level_map_before": before,
                "requested_by": actor.id,
            },
        )


def _check_mapping_done(session: Session, microplan_id: str) -> None:
    if not mapping_ready(active_sheets(session, microplan_id)):
        raise ConflictError("confirm or ignore every sheet first; places are matched after that")


def _choose_level_map(
    session: Session, plan: Microplan, types: list[str], wanted: Mapping[str, str] | None
) -> LevelMap:
    guess = guess_level_map(plan_profile(session, plan), types, plan.boundary_type)
    if wanted:
        chosen = guess | (plan.level_map or {}) | dict(wanted)
        check_level_map(chosen, types, plan.boundary_type)
        return chosen
    if plan.level_map:
        try:
            check_level_map(plan.level_map, types, plan.boundary_type)
        except InvalidInputError:
            return guess  # HCM's levels changed since
        return plan.level_map
    return guess


class _Matcher:
    """Gives rows what the engine thinks. Remembers every row it has seen."""

    def __init__(self, area: Area, settings: Settings) -> None:
        self.area = area
        self.seen: list[BoundaryMatch] = []
        self._auto, self._suggest = settings.boundary_auto_match, settings.boundary_suggest
        self._typo = settings.boundary_auto_typo
        self._comparisons_left = settings.max_boundary_comparisons

    def match(self, row: BoundaryMatch, parent: BoundaryMatch | None) -> None:
        self.seen.append(row)
        if self._user_decision_stands(row):
            return
        if row.level == HEALTH_AREA:
            self._save(row, match_name(row.name_in_file, self.area.pool(HEALTH_AREA), **self._limits))
        elif parent is not None and parent.boundary_code:
            pool = self.area.settlements_under(parent.boundary_code)
            self._save(row, match_name(row.name_in_file, pool, **self._limits))
        else:
            self._suggest_only(row, parent)

    @property
    def _limits(self) -> dict[str, float]:
        return {"auto": self._auto, "suggest": self._suggest, "typo": self._typo}

    def _user_decision_stands(self, row: BoundaryMatch) -> bool:
        """Unless the boundary they picked is gone, or is not of the right type any more."""
        if row.decided_by is None:
            return False
        return row.boundary_code is None or row.boundary_code in self.area.pool(row.level).nodes

    def _suggest_only(self, row: BoundaryMatch, parent: BoundaryMatch | None) -> None:
        """The health area is unknown, so a village with the same name may be another village."""
        pool = self.area.pool(SETTLEMENT)
        self._comparisons_left -= len(pool.nodes)
        close = []
        if self._comparisons_left >= 0:
            found = match_name(row.name_in_file, pool, **self._limits)
            close = [c for c in found.candidates if c.score >= self._suggest]
        status = BoundaryMatchStatus.SUGGESTED if close else BoundaryMatchStatus.UNMATCHED
        if not close and parent is not None and parent.status is BoundaryMatchStatus.NEW_SETTLEMENT:
            # The user said the whole health area is not in HCM, and nothing there looks like this village.
            status = BoundaryMatchStatus.NEW_SETTLEMENT
        self._save(row, NameMatch(status, close))

    def _save(self, row: BoundaryMatch, found: NameMatch) -> None:
        best = found.candidates[0] if found.candidates else None
        matched = best.node if best and found.status is BoundaryMatchStatus.MATCHED else None
        row.status = found.status
        row.boundary_code = matched.code if matched else None
        row.boundary_name = matched.name if matched else None
        row.score = best.score if best else None
        row.candidates = [c.as_json(self.area.parent_name(c.node)) for c in found.candidates]
        row.decided_by = row.decided_at = None


def _match_all(session: Session, plan: Microplan, matcher: _Matcher) -> dict[str, list[str | None]]:
    """Returns what is different for places that were matched before: id -> [code before, code now]."""
    villages = villages_in_files(session, active_sheets(session, plan.id))
    areas: Counter[str] = Counter()
    for (area, _), n in villages.items():
        if area is not None:
            areas[area] += n
    rows = {
        (m.level, m.parent_match_id, m.name_in_file): m
        for m in session.scalars(select(BoundaryMatch).where(BoundaryMatch.microplan_id == plan.id))
    }
    before = {m.id: m.boundary_code for m in rows.values()}
    for m in rows.values():
        m.row_count = 0

    def match(level: str, parent: BoundaryMatch | None, name: str, row_count: int) -> BoundaryMatch:
        key = (level, parent.id if parent else None, name)
        row = rows.get(key) or BoundaryMatch(
            id=row_id("bm"),
            microplan_id=plan.id,
            level=level,
            parent_match_id=parent.id if parent else None,
            name_in_file=name,
        )
        row.row_count = row_count
        matcher.match(row, parent)
        return row

    health_areas = {name: match(HEALTH_AREA, None, name, n) for name, n in areas.items()}
    session.add_all(health_areas.values())
    session.flush()  # villages point to them
    session.add_all(
        [
            match(SETTLEMENT, health_areas[area] if area is not None else None, village, n)
            for (area, village), n in villages.items()
        ]
    )
    session.flush()
    return {
        m.id: [before[m.id], m.boundary_code]
        for m in matcher.seen
        if m.id in before and before[m.id] != m.boundary_code
    }


def _counts(rows: list[BoundaryMatch]) -> dict[str, int]:
    return dict(sorted(Counter(m.status.value for m in rows).items()))


# ---------------------------------------------------------------- the user decides one place
def resolve_place(
    tools: BoundaryTools,
    microplan_id: str,
    match_id: str,
    boundary_code: str | None,
    actor: Actor,
    *,
    note: str | None = None,
) -> None:
    """Link a place to a boundary; None = it is not in HCM. A health area's villages are matched again."""
    with transaction(tools.sessions) as db:
        plan = get_microplan(db, microplan_id)
        check_mapping_open(plan)
        _get_match(db, microplan_id, match_id)
        scope = plan.boundary_code
    nodes = tools.boundaries.descendants(scope)
    with transaction(tools.sessions) as db:
        plan = lock_for_mapping(db, microplan_id)
        row = _get_match(db, microplan_id, match_id)
        assert plan.level_map is not None  # set by the matching that made this row
        area = Area(nodes, plan.level_map)
        before = {"status": row.status.value, "boundary_code": row.boundary_code}
        node = area.place(row.level, boundary_code) if boundary_code is not None else None
        row.status = BoundaryMatchStatus.USER_MATCHED if node else BoundaryMatchStatus.NEW_SETTLEMENT
        row.boundary_code = node.code if node else None
        row.boundary_name = node.name if node else None
        row.decided_by, row.decided_at = actor.id, datetime.now(UTC)
        db.flush()

        villages = db.scalars(
            select(BoundaryMatch).where(BoundaryMatch.parent_match_id == row.id, BoundaryMatch.row_count > 0)
        ).all()
        matcher = _Matcher(area, tools.settings)
        for village in villages:
            matcher.match(village, row)
        check_places(db, microplan_id)
        issue = find_issue(db, microplan_id, BOUNDARY_UNMATCHED)
        payload: dict[str, object] = {"level": row.level, "name_in_file": row.name_in_file}
        if villages:
            payload["villages"] = _counts(list(villages))
        record(
            db,
            microplan_id,
            actor,
            "resolve_boundary",
            target_table="boundary_match",
            target_id=row.id,
            before=before,
            after={"status": row.status.value, "boundary_code": row.boundary_code},
            issue_id=issue.id if issue else None,
            reason=note,
            payload=payload,
        )


def _get_match(session: Session, microplan_id: str, match_id: str) -> BoundaryMatch:
    row = session.get(BoundaryMatch, match_id, populate_existing=True)
    if row is None or row.microplan_id != microplan_id:
        raise NotFoundError(f"place {match_id!r} not found in microplan {microplan_id!r}")
    if not row.row_count:
        raise ConflictError("this place is no longer in the files of the plan")
    return row


# ---------------------------------------------------------------- search the HCM tree
def search_places(tools: BoundaryTools, microplan_id: str, level: str, text: str) -> list[Found]:
    with transaction(tools.sessions) as db:
        plan = get_microplan(db, microplan_id)
        scope, level_map = plan.boundary_code, plan.level_map
    if level_map is None:
        raise ConflictError("match the places first")
    area = Area(tools.boundaries.descendants(scope), level_map)
    suggest = tools.settings.boundary_suggest
    return [
        Found(node, area.parent_name(node))
        for node in area.search(level, text, suggest=suggest, limit=SEARCH_RESULTS)
    ]
