"""The nine checks before a plan becomes final (docs/database.md, Ch 13.2). Pure code, no AI (D2).

Each one compares what the plan says with what it should follow from, and does not trust the code that
built the plan: file numbers are read from their cells again, sums are added up again by the database.
"""

from __future__ import annotations

import math
from collections import Counter
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import and_, func, select
from sqlalchemy.orm import Session, aliased

from app.adapters.db.models import (
    ChangeLog,
    IntegrityCheck,
    Issue,
    IssueSeverity,
    IssueStatus,
    IssueType,
    Location,
    LocationLevel,
    LocationValue,
    Microplan,
    PlanAssumption,
    RowStatus,
    SheetRow,
)
from app.domain.actor import ActorType
from app.domain.profile import Profile
from app.services.integrity.source import SourceSheet, load_source
from app.services.integrity.subtotals import subtotals
from app.services.issues.commands import TOTALS_MISMATCH, NewIssue, sync_issues
from app.services.mapping.clean_rows import CodeOf, read_cell
from app.services.mapping.sheets import codes_from, plan_profile, value_rows
from app.services.planning.fields import PlanFields
from app.services.planning.store import as_number

FAILURES_KEPT = 100
POPULATION = "population"
CHECK_ORDER = (
    "cell_round_trip",
    "row_accounting",
    "population_total",
    "difference_explained",
    "subtotal_match",
    "rollup_match",
    "ai_wrote_no_numbers",
    "no_blocking_issues",
    "coverage",
)


@dataclass(frozen=True)
class Result:
    name: str
    passed: bool
    expected: Any
    actual: Any
    failures: list[Any] = field(default_factory=list)
    is_hard: bool = True


@dataclass(frozen=True)
class CheckRun:
    number: int
    change_log_seq: int
    results: list[Result]

    @property
    def failed(self) -> list[str]:
        return [r.name for r in self.results if r.is_hard and not r.passed]


def run_checks(session: Session, plan: Microplan) -> CheckRun:
    """Run them all and save the results, passed or not. A failed one raises a blocking issue."""
    seq = select(func.coalesce(func.max(ChangeLog.seq), 0)).where(ChangeLog.microplan_id == plan.id)
    last = select(func.coalesce(func.max(IntegrityCheck.run), 0)).where(
        IntegrityCheck.microplan_id == plan.id
    )
    change_log_seq, number = session.scalar(seq) or 0, (session.scalar(last) or 0) + 1
    source, profile = load_source(session, plan.id), plan_profile(session, plan)
    numbers = [
        cell_round_trip(session, plan.id, source, profile, codes_from(value_rows(session, plan.id))),
        row_accounting(session, plan.id, source),
        population_total(session, plan.id, source),
        difference_explained(session, plan.id),
        subtotal_match(source),
        rollup_match(session, plan.id, PlanFields(profile)),
        ai_wrote_no_numbers(session, plan.id),
    ]
    _report(session, plan.id, [r for r in numbers if r.is_hard and not r.passed])
    results = [*numbers, no_blocking_issues(session, plan.id), coverage(session, plan.id)]
    session.add_all(
        IntegrityCheck(
            microplan_id=plan.id,
            run=number,
            check_name=r.name,
            is_hard=r.is_hard,
            passed=r.passed,
            expected=r.expected,
            actual=r.actual,
            failures=r.failures[:FAILURES_KEPT],
            change_log_seq=change_log_seq,
        )
        for r in results
    )
    session.flush()
    return CheckRun(number, change_log_seq, results)


def _report(session: Session, microplan_id: str, failed: list[Result]) -> None:
    """Also closes the issue of an earlier run, which would otherwise block this one."""
    found = []
    if failed:
        what = "; ".join(f"{r.name}: expected {r.expected}, found {r.actual}" for r in failed)
        found = [
            NewIssue(
                type=IssueType.PROBLEM,
                severity=IssueSeverity.BLOCKING,
                rule=TOTALS_MISMATCH,
                message=f"The final check found numbers that do not add up ({what}). Open the mapping again "
                "and build the plan. If it comes back, the tool has a fault: do not use this plan.",
                dedupe_key=TOTALS_MISMATCH,
                evidence={"checks": {r.name: r.failures[:FAILURES_KEPT] for r in failed}},
            )
        ]
    sync_issues(session, microplan_id, found, rules=(TOTALS_MISMATCH,))


# ---------------------------------------------------------------- 1 to 3: the files
def cell_round_trip(
    session: Session, microplan_id: str, source: Mapping[str, SourceSheet], profile: Profile, codes: CodeOf
) -> Result:
    """Every file number in the plan is what its cell says. No number was invented."""
    stmt = (
        select(
            Location.id,
            Location.name,
            LocationValue.field,
            LocationValue.file_value,
            LocationValue.source_column,
            LocationValue.filled_down_from,
            SheetRow.file_sheet_id,
            SheetRow.row_number,
        )
        .join(LocationValue, LocationValue.location_id == Location.id)
        .join(SheetRow, LocationValue.source_row_id == SheetRow.id)
        .where(Location.microplan_id == microplan_id)
    )
    checked, failures = 0, []
    for id_, name, key, value, column, copied_from, sheet_id, number in session.execute(stmt):
        checked += 1
        cell = copied_from or f"{column}{number}"
        in_cell = _read(source.get(sheet_id), cell, key, profile, codes)
        if in_cell != value:
            found = {"location_id": id_, "place": name, "field": key, "cell": cell}
            failures.append(found | {"in_plan": value, "in_cell": in_cell})
    return Result("cell_round_trip", not failures, checked, checked - len(failures), failures)


def _read(source: SourceSheet | None, cell: str, key: str, profile: Profile, codes: CodeOf) -> Any | None:
    meaning, raw = source.at(cell) if source else (None, None)
    if raw is None or meaning != key:
        return None  # empty, or a column that means something else
    return read_cell(raw, key, profile, codes)


def row_accounting(session: Session, microplan_id: str, source: Mapping[str, SourceSheet]) -> Result:
    """Every row of the sheets is a village of the plan, or skipped with a reason. No row was lost."""
    planned = Counter(
        session.scalars(
            select(SheetRow.file_sheet_id)
            .join(Location, Location.sheet_row_id == SheetRow.id)
            .where(Location.microplan_id == microplan_id, Location.level == LocationLevel.SETTLEMENT)
        )
    )
    failures, total, kept, skipped = [], 0, 0, 0
    for id_, sheet in source.items():
        rows = sheet.rows.values()
        used = sum(r.status is RowStatus.KEPT for r in rows)
        explained = sum(r.status is RowStatus.SKIPPED and r.skip_reason is not None for r in rows)
        total, kept, skipped = total + sheet.sheet.total_rows, kept + used, skipped + explained
        if used + explained != sheet.sheet.total_rows or used != planned[id_]:
            failures.append(
                {
                    "sheet": sheet.sheet.sheet_name,
                    "rows": sheet.sheet.total_rows,
                    "kept": used,
                    "skipped": explained,
                    "villages": planned[id_],
                }
            )
    # No village at all would make every other sum "0 = 0".
    return Result(
        "row_accounting", not failures and kept > 0, total, {"kept": kept, "skipped": skipped}, failures
    )


def population_total(session: Session, microplan_id: str, source: Mapping[str, SourceSheet]) -> Result:
    in_file = sum(
        row.values[POPULATION]
        for sheet in source.values()
        for row in sheet.rows.values()
        if row.status is RowStatus.KEPT
    )
    in_plan = session.scalar(
        select(func.coalesce(func.sum(as_number(LocationValue.file_value)), 0))
        .join(Location, LocationValue.location_id == Location.id)
        .where(
            Location.microplan_id == microplan_id,
            Location.level == LocationLevel.SETTLEMENT,
            LocationValue.field == POPULATION,
        )
    )
    return Result("population_total", _same(in_file, in_plan), _tidy(in_file), _tidy(in_plan))


# ---------------------------------------------------------------- 4 to 7: what happened to the numbers
def difference_explained(session: Session, microplan_id: str) -> Result:
    """Every village that differs from the file does so because of a change somebody made and explained.

    Village by village, not as the sum of all changes: after a corrected file, the old changes no longer
    add up to the difference.
    """
    final, in_file = as_number(LocationValue.final_value), as_number(LocationValue.file_value)
    villages = session.execute(
        select(Location.id, Location.name, final, func.coalesce(in_file, 0))
        .join(LocationValue, LocationValue.location_id == Location.id)
        .where(
            Location.microplan_id == microplan_id,
            Location.level == LocationLevel.SETTLEMENT,
            LocationValue.field == POPULATION,
            LocationValue.final_value.is_distinct_from(LocationValue.file_value),
        )
    ).all()
    # The last change per village, by its id: "loc_1:population" for a number, "loc_1" for a new village.
    log = select(ChangeLog.target_id, ChangeLog.after).where(
        ChangeLog.microplan_id == microplan_id,
        ChangeLog.field == POPULATION,
        ChangeLog.actor_type == ActorType.USER,
    )
    logged = {
        str(target).removesuffix(f":{POPULATION}"): after
        for target, after in session.execute(log.order_by(ChangeLog.seq))
    }
    expected = explained = 0.0
    failures = []
    for id_, name, now, before in villages:
        expected += now - before
        last = logged.get(id_)
        explained += (last if isinstance(last, int | float) else before) - before
        if last != now:
            failures.append({"location_id": id_, "place": name, "in_file": before, "in_plan": now})
    return Result("difference_explained", not failures, _tidy(expected), _tidy(explained), failures)


def subtotal_match(source: Mapping[str, SourceSheet]) -> Result:
    found = [(sheet.sheet.sheet_name, s) for sheet in source.values() for s in subtotals(sheet)]
    wrong = [{"sheet": name} | s.as_json() for name, s in found if not s.fits]
    return Result("subtotal_match", not wrong, len(found), len(found) - len(wrong), wrong, is_hard=False)


def rollup_match(session: Session, microplan_id: str, fields: PlanFields) -> Result:
    """What a site gets from its villages is their sum, added up again."""
    sums = fields.sums_of_site()  # of the site -> of the village
    site, value = aliased(Location), aliased(LocationValue)
    ours = dict(
        ((id_, key), number)
        for id_, key, number in session.execute(
            select(value.location_id, value.field, as_number(value.computed_value))
            .join(site, value.location_id == site.id)
            .where(
                site.microplan_id == microplan_id,
                site.level == LocationLevel.SITE,
                value.field.in_(sums),
            )
        )
    )
    stmt = (
        select(site.id, site.name, LocationValue.field, func.sum(as_number(LocationValue.final_value)))
        .join(Location, Location.served_by_id == site.id)
        .join(
            LocationValue,
            and_(LocationValue.location_id == Location.id, LocationValue.field.in_(sums.values())),
        )
        .where(site.microplan_id == microplan_id)
        .group_by(site.id, site.name, LocationValue.field)
    )
    checked, failures = 0, []
    for id_, name, of_village, total in session.execute(stmt):
        for of_site in (s for s, v in sums.items() if v == of_village):
            checked += 1
            if not _same(ours.get((id_, of_site)), total):
                found = {"location_id": id_, "place": name, "field": of_site}
                failures.append(found | {"site": ours.get((id_, of_site)), "villages": _tidy(total)})
    return Result("rollup_match", not failures, checked, checked - len(failures), failures)


def ai_wrote_no_numbers(session: Session, microplan_id: str) -> Result:
    tables = (LocationValue.__tablename__, PlanAssumption.__tablename__, Location.__tablename__)
    rows = session.execute(
        select(ChangeLog.seq, ChangeLog.command).where(
            ChangeLog.microplan_id == microplan_id,
            ChangeLog.actor_type == ActorType.AGENT,
            ChangeLog.target_table.in_(tables),
        )
    ).all()
    failures = [{"seq": seq, "command": command} for seq, command in rows]
    return Result("ai_wrote_no_numbers", not failures, 0, len(failures), failures)


# ---------------------------------------------------------------- 8 and 9
def no_blocking_issues(session: Session, microplan_id: str) -> Result:
    rows = session.execute(
        select(Issue.id, Issue.rule, Issue.message)
        .where(
            Issue.microplan_id == microplan_id,
            Issue.status == IssueStatus.OPEN,
            Issue.severity == IssueSeverity.BLOCKING,
            Issue.rule != TOTALS_MISMATCH,  # the check it is about says so itself
        )
        .order_by(Issue.created_at, Issue.id)
    ).all()
    failures = [{"issue_id": id_, "rule": rule, "message": message} for id_, rule, message in rows]
    return Result("no_blocking_issues", not failures, 0, len(failures), failures)


def coverage(session: Session, microplan_id: str) -> Result:
    """Reported, not judged."""
    villages, matched, on_map = session.execute(
        select(func.count(), func.count(Location.boundary_code), func.count(Location.point)).where(
            Location.microplan_id == microplan_id, Location.level == LocationLevel.SETTLEMENT
        )
    ).one()
    actual = {"villages": villages, "matched_to_hcm": matched, "on_the_map": on_map}
    return Result("coverage", True, None, actual, is_hard=False)


def _same(a: float | None, b: float | None) -> bool:
    return a is not None and b is not None and math.isclose(a, b, abs_tol=1e-6)


def _tidy(value: float | None) -> float | int | None:
    """4281.0 -> 4281"""
    return int(value) if value is not None and float(value).is_integer() else value
