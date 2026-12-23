"""Put the numbers of a final plan into HCM's campaign file (docs/database.md, Ch 13.3).

HCM reads the targets of a campaign from an Excel file that it made itself. We fill the target columns of
that file; the user uploads it to HCM. Rules:

1. A village is found by its HCM code, never by its name.
2. A village that the plan does not have keeps what its cells hold. It never gets a 0.
3. What could not be written is listed, so the totals can be checked: plan = written + left out + refused.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping
from dataclasses import dataclass, field

from app.adapters.file_writers.xlsx_cells import Cell, Number
from app.adapters.hcm.target_sheet import TargetColumn, TargetRow, TargetSheet
from app.core.errors import InvalidInputError
from app.domain.package import MicroplanPackage
from app.domain.profile import PlaceKind

# What HCM's own file marks as wrong: anything but a number between these.
SMALLEST, LARGEST = 1, 100_000_000


@dataclass(frozen=True)
class PlanVillage:
    name: str
    boundary_code: str | None
    numbers: dict[str, Number]  # by measure


@dataclass
class ColumnResult:
    column: TargetColumn
    measure: str | None  # None: we don't fill it
    measure_label: str | None = None
    plan_total: Number = 0
    written_total: Number = 0
    villages_written: int = 0
    replaced: int = 0  # cells that had another value


@dataclass(frozen=True)
class RefusedNumber:
    """HCM would not take it, so the cell is empty."""

    name: str
    boundary_code: str
    column: str  # its key
    value: Number | None


@dataclass
class TargetFill:
    sheet: str
    columns: list[ColumnResult]
    villages_in_plan: int
    villages_in_file: int
    villages_filled: int = 0  # rows of the file
    without_code: list[PlanVillage] = field(default_factory=list)  # HCM does not have them
    not_in_file: list[PlanVillage] = field(default_factory=list)
    not_in_plan: list[TargetRow] = field(default_factory=list)
    added_together: list[list[PlanVillage]] = field(default_factory=list)  # several places, one HCM village
    refused: list[RefusedNumber] = field(default_factory=list)
    cells: dict[Cell, Number | None] = field(default_factory=dict)


# ---------------------------------------------------------------- what goes where
def village_measures(package: MicroplanPackage) -> dict[str, str]:
    """Code -> label of what a village has a number for."""
    return {m.code: m.label for m in package.dictionary.measures if m.level == PlaceKind.SETTLEMENT}


def choose_columns(
    sheet: TargetSheet,
    suggested: Mapping[str, str],
    chosen: Mapping[str, str | None],
    measures: Mapping[str, str],
) -> dict[str, str]:
    """Column key -> measure. What the user chose wins; ``None`` leaves the column alone."""
    keys = {c.key for c in sheet.columns}
    if chosen.keys() - keys:
        raise InvalidInputError(f"not a target column of this file; it has {', '.join(sorted(keys))}")
    if {m for m in chosen.values() if m is not None} - measures.keys():
        raise InvalidInputError(f"not a number of a village; it has {', '.join(sorted(measures))}")
    wanted = {k: m for k, m in suggested.items() if k in keys and m in measures} | dict(chosen)
    result = {key: measure for key, measure in wanted.items() if measure is not None}
    if not result:
        raise InvalidInputError(
            f"say which number goes into which column; the file has {', '.join(sorted(keys))}"
        )
    return result


def plan_villages(package: MicroplanPackage) -> list[PlanVillage]:
    numbers: dict[str, dict[str, Number]] = defaultdict(dict)
    measures = village_measures(package)
    for facts in package.results.values():
        for fact in facts:
            if fact.measure in measures and fact.value is not None:
                numbers[fact.entity][fact.measure] = fact.value
    return [
        PlanVillage(village.name, village.boundary_code, numbers[village.id])
        for village in package.geography.settlements
    ]


# ---------------------------------------------------------------- the numbers
def fill_targets(
    sheet: TargetSheet,
    villages: list[PlanVillage],
    columns: Mapping[str, str],
    labels: Mapping[str, str],
) -> TargetFill:
    """``columns``: see :func:`choose_columns`; ``labels``: of the measures."""
    results = [_column_result(c, columns.get(c.key), villages, labels) for c in sheet.columns]
    fill = TargetFill(sheet.name, results, len(villages), len(sheet.rows))
    by_code: dict[str, list[PlanVillage]] = defaultdict(list)
    for village in villages:
        if village.boundary_code is None:
            fill.without_code.append(village)
        else:
            by_code[village.boundary_code].append(village)
    for row in sheet.rows:
        places = by_code.pop(row.boundary_code, None)
        if places is None:
            fill.not_in_plan.append(row)
            continue
        fill.villages_filled += 1
        if len(places) > 1:
            fill.added_together.append(places)
        for result in results:
            if result.measure is not None:
                _fill_cell(fill, result, result.measure, row, places)
    fill.not_in_file = [village for places in by_code.values() for village in places]
    if not fill.villages_filled:
        raise InvalidInputError(
            "No village of this plan is in the file. Is it the file of another campaign or another area?"
        )
    return fill


def _column_result(
    column: TargetColumn, measure: str | None, villages: list[PlanVillage], labels: Mapping[str, str]
) -> ColumnResult:
    if measure is None:
        return ColumnResult(column, None)
    total = sum(v.numbers.get(measure, 0) for v in villages)
    return ColumnResult(column, measure, labels[measure], plan_total=total)


def _fill_cell(
    fill: TargetFill, result: ColumnResult, measure: str, row: TargetRow, places: list[PlanVillage]
) -> None:
    numbers = [p.numbers[measure] for p in places if measure in p.numbers]
    value = sum(numbers) if numbers else None
    key = result.column.key
    before = row.values.get(key)
    if value is None or not SMALLEST <= value <= LARGEST:
        name = ", ".join(p.name for p in places)
        fill.refused.append(RefusedNumber(name, row.boundary_code, key, value))
        value = None
    else:
        result.written_total += value
        result.villages_written += 1
    if before is not None and before != value:
        result.replaced += 1
    fill.cells[row.number, result.column.index] = value
