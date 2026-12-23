"""Do the totals a file has itself fit its villages? A hint about the file, so it never blocks (Ch 13.2).

Files write totals in many ways, so one fits if it equals any of the sums it can stand for: the rows since
the last total, the site or health area above it, everything above it, the site or health area it names, or
the whole sheet.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from sqlalchemy.orm import Session

from app.adapters.db.models import IssueSeverity, IssueType, RowStatus, SkipReason
from app.services.integrity.source import SourceRow, SourceSheet
from app.services.issues.commands import NewIssue, sync_issues
from app.services.mapping.clean_rows import LABEL_FIELDS
from app.utils.numbers import to_number
from app.utils.text import norm

SUBTOTAL = "subtotal_differs"
SHOWN = 5
KEPT_IN_EVIDENCE = 100
ROUNDING = 0.5
Key = tuple[str, Any, Any]  # ("site", health area, site) or ("health_area", health area, None)
ALL: Key = ("all", None, None)
NEW: Key = ("new", None, None)  # since the last total


@dataclass(frozen=True)
class Subtotal:
    cell: str
    in_file: float
    closest: float  # the sum of villages that comes closest

    @property
    def fits(self) -> bool:
        return abs(self.in_file - self.closest) < ROUNDING

    def as_json(self) -> dict[str, Any]:
        return {"cell": self.cell, "in_file": self.in_file, "villages": self.closest}


def subtotals(source: SourceSheet) -> list[Subtotal]:
    column = source.column_of("population")
    if column is None:
        return []
    of_sheet = _sums(source.rows)
    named = [(f" {norm(site or area)} ", n) for (_, area, site), n in of_sheet.items() if site or area]
    labels = [letter for f in LABEL_FIELDS if (letter := source.column_of(f))]
    found: list[Subtotal] = []
    above: dict[Key, float] = {ALL: 0.0, NEW: 0.0}
    current: list[Key] = []
    for row in source.rows.values():
        if row.status is RowStatus.KEPT:
            current = _keys(row)
            for key in (ALL, NEW, *current):
                above[key] = above.get(key, 0.0) + row.values["population"]
        elif row.skip_reason is SkipReason.SUBTOTAL:
            value = to_number(row.cells.get(column))
            if value is None:
                continue
            label = f" {' '.join(norm(row.cells.get(x)) for x in labels)} "
            sums = [above[key] for key in (NEW, ALL, *current)] + [of_sheet.get(ALL, 0.0)]
            sums += [total for name, total in named if name in label]
            found.append(Subtotal(f"{column}{row.number}", value, min(sums, key=lambda s: abs(s - value))))
            above[NEW] = 0.0
    return found


def _keys(row: SourceRow) -> list[Key]:
    area, site = row.values.get("health_area"), row.values.get("site")
    return [("health_area", area, None), ("site", area, site)]


def _sums(rows: Mapping[int, SourceRow]) -> dict[Key, float]:
    totals: dict[Key, float] = {}
    for row in rows.values():
        if row.status is RowStatus.KEPT:
            for key in (ALL, *_keys(row)):
                totals[key] = totals.get(key, 0.0) + row.values["population"]
    return totals


def report_subtotals(session: Session, microplan_id: str, source: Mapping[str, SourceSheet]) -> None:
    """One warning per sheet, right after a build: then the user can still correct the file."""
    issues = []
    for id_, sheet in source.items():
        wrong = [s for s in subtotals(sheet) if not s.fits]
        if not wrong:
            continue
        shown = [f"{s.cell} says {s.in_file:,g}, the villages have {s.closest:,g}" for s in wrong[:SHOWN]]
        issues.append(
            NewIssue(
                type=IssueType.PROBLEM,
                severity=IssueSeverity.WARNING,
                rule=SUBTOTAL,
                message=(
                    f'Sheet "{sheet.sheet.sheet_name}": {len(wrong)} total(s) in the file do not fit the '
                    f"villages: {'; '.join(shown)}{'; ...' if len(wrong) > SHOWN else ''}. The plan uses the "
                    "villages. Check that none is missing."
                ),
                dedupe_key=f"{SUBTOTAL}:{id_}",
                field="population",
                evidence={
                    "file_sheet_id": id_,
                    "total_count": len(wrong),
                    "totals": [s.as_json() for s in wrong[:KEPT_IN_EVIDENCE]],
                },
            )
        )
    sync_issues(session, microplan_id, issues, rules=(SUBTOTAL,))
