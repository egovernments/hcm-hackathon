"""Records mode: the observed footprint of a boundary code is the set of H3 cells where
records filed under that code are located.

Only a summary is ever read: a count per code per rounded coordinate. Rows, ids and exact
coordinates never reach this service. A code's count in a cell is dropped below the minimum
before anything else is done with it, so every later sum is over counts that were already
safe to show, and comparing two answers cannot single out a household."""

from __future__ import annotations

import json
import threading
import time
from collections import OrderedDict
from collections.abc import Callable, Iterable
from dataclasses import dataclass, replace
from datetime import date
from pathlib import Path
from typing import Protocol

import h3

from app.errors import CrosswalkError, invalid
from app.footprint import ATOM_CELL, SOURCE_RECORDS, SOURCE_TASKS, Finding, Footprint
from app.settings import Settings
from app.sources import safe_name
from app.tree import Tree

# code, rounded latitude, rounded longitude, all address records, those of households
Bin = tuple[str, float, float, int, int]
# The address table holds an address for every delivery task, individual and household.
# "all" counts every address filed under a code; "households" only those of households.
KINDS = ("all", "households")
Box = tuple[float, float, float, float]  # south, north, west, east
# A delivery task is one visit recorded against a project: project id, the boundary code its
# address was filed under, rounded latitude and longitude, and how many tasks.
TaskRow = tuple[str, str, float, float, int]
Span = tuple[int | None, int | None]  # epoch milliseconds, both ends counted, either open


class RecordsSource(Protocol):
    name: str

    def has(self, tenant: str) -> bool:
        """Whether records can be read for this tenant."""

    def bins(self, tenant: str, codes: list[str]) -> Iterable[Bin]:
        """The summary rows for these codes, with both counts in every row."""

    def near(self, tenant: str, codes: list[str], box: Box) -> Iterable[tuple[str, float, float]]:
        """(code, rounded latitude, rounded longitude) of these codes' records inside a box.
        Used only to find which codes are worth reading: no count comes back."""

    def task_bins(self, tenant: str, project_ids: list[str], span: Span) -> Iterable[TaskRow]:
        """Tasks of these projects that are not deleted, done within the span."""


@dataclass(frozen=True)
class CodeSummary:
    cells: dict[str, int]  # cell -> records, each at or above the minimum
    cells_below_minimum: int = 0  # cells with records of this kind that are not shown
    # Coordinates off the globe or exactly (0, 0). Zero when below the minimum count.
    records_not_located: int = 0


def summarise(bins: Iterable[Bin], codes: list[str], resolution: int, minimum: int) -> dict:
    """Map each rounded coordinate to its cell, add up per code, drop small counts.

    Returns, per code, a summary for each kind. Both kinds are decided together: a household
    count is also withheld when the other records in the cell (all minus households) are
    fewer than the minimum, or subtracting one answer from the other would show them."""
    counts: dict[str, dict[str, list[int]]] = {code: {} for code in codes}
    lost: dict[str, list[int]] = {code: [0, 0] for code in codes}
    for code, latitude, longitude, records, households in bins:
        if code not in counts:
            continue
        latitude, longitude = float(latitude), float(longitude)
        on_globe = -90 <= latitude <= 90 and -180 <= longitude <= 180
        if not on_globe or (latitude == 0 and longitude == 0):
            pair = lost[code]
        else:
            cell = h3.latlng_to_cell(latitude, longitude, resolution)
            pair = counts[code].setdefault(cell, [0, 0])
        pair[0] += int(records)
        pair[1] += int(households)

    def shown(pair: list[int], kind: str) -> int:
        """The count that may be released for this kind, or 0."""
        everything, households = pair
        if everything < minimum:
            return 0
        if kind == "all":
            return everything
        others = everything - households
        return households if households >= minimum and (others == 0 or others >= minimum) else 0

    def summary(code: str, kind: str) -> CodeSummary:
        cells = {cell: shown(pair, kind) for cell, pair in counts[code].items()}
        position = 0 if kind == "all" else 1
        return CodeSummary(
            cells={cell: n for cell, n in cells.items() if n},
            cells_below_minimum=sum(
                1 for cell, n in cells.items() if not n and counts[code][cell][position]
            ),
            records_not_located=shown(lost[code], kind),
        )

    return {code: {kind: summary(code, kind) for kind in KINDS} for code in codes}


class SeedRecords:
    """The made-up summary in the seed folder."""

    name = "seed"

    def __init__(self, seed_dir: Path) -> None:
        self._dir = seed_dir

    def _path(self, tenant: str) -> Path:
        return self._dir / safe_name(tenant, "tenantId") / "records.json"

    def has(self, tenant: str) -> bool:
        return self._path(tenant).is_file()

    def bins(self, tenant: str, codes: list[str]) -> Iterable[Bin]:
        wanted = set(codes)
        stored = json.loads(self._path(tenant).read_text(encoding="utf-8"))["bins"]
        return [tuple(row) for row in stored if row[0] in wanted]

    def task_bins(self, tenant: str, project_ids: list[str], span: Span) -> Iterable[TaskRow]:
        path = self._path(tenant).with_name("tasks.json")
        if not path.is_file():
            return []
        wanted, (start, end) = set(project_ids), span
        found = []
        for project, code, latitude, longitude, day, count in json.loads(path.read_text())["tasks"]:
            at = (date.fromisoformat(day) - date(1970, 1, 1)).days * 86_400_000
            if project in wanted and (start is None or at >= start) and (end is None or at <= end):
                found.append((project, code, latitude, longitude, count))
        return found

    def near(self, tenant: str, codes: list[str], box: Box) -> Iterable[tuple[str, float, float]]:
        south, north, west, east = box
        return [
            (code, latitude, longitude)
            for code, latitude, longitude, *_ in self.bins(tenant, codes)
            if south <= latitude <= north and west <= longitude <= east
        ]


class RoutedRecords:
    """One records source per tenant: the default for most, another for the tenants named."""

    def __init__(self, default: RecordsSource, routes: dict[str, RecordsSource]) -> None:
        self._default = default
        self._routes = routes
        self.name = default.name

    def _for(self, tenant: str) -> RecordsSource:
        return self._routes.get(tenant, self._default)

    def has(self, tenant: str) -> bool:
        return self._for(tenant).has(tenant)

    def bins(self, tenant: str, codes: list[str]) -> Iterable[Bin]:
        return self._for(tenant).bins(tenant, codes)

    def near(self, tenant: str, codes: list[str], box: Box) -> Iterable[tuple[str, float, float]]:
        return self._for(tenant).near(tenant, codes, box)

    def task_bins(self, tenant: str, project_ids: list[str], span: Span) -> Iterable[TaskRow]:
        return self._for(tenant).task_bins(tenant, project_ids, span)


class Observer:
    """Summaries per (tenant, code), read in batches and kept for a limited time."""

    def __init__(
        self, settings: Settings, source: RecordsSource, clock: Callable[[], float] = time.monotonic
    ) -> None:
        self._settings = settings
        self._source = source
        self._clock = clock
        self._lock = threading.Lock()
        self._kept: OrderedDict[tuple[str, str], tuple[float, dict]] = OrderedDict()

    @property
    def source_name(self) -> str:
        return self._source.name

    def has(self, tenant: str) -> bool:
        return self._source.has(tenant)

    def observe(self, tenant: str, codes: list[str], kind: str = "all") -> dict[str, CodeSummary]:
        settings = self._settings
        if not self._source.has(tenant):
            raise invalid(f"records mode is not set up for tenant {tenant}")
        if len(codes) > settings.records_max_codes:
            raise invalid(
                f"records mode reads at most {settings.records_max_codes} boundary codes in one "
                f"request and this one needs {len(codes)}; ask about smaller areas"
            )
        found: dict[str, dict[str, CodeSummary]] = {}
        with self._lock:
            now = self._clock()
            for code in codes:
                entry = self._kept.get((tenant, code))
                if entry and now - entry[0] < settings.records_cache_seconds:
                    found[code] = entry[1]
        missing = [code for code in codes if code not in found]
        deadline = self._clock() + settings.records_total_timeout_seconds
        for start in range(0, len(missing), settings.records_batch_codes):
            self._in_time(deadline)
            batch = missing[start : start + settings.records_batch_codes]
            fresh = summarise(
                self._source.bins(tenant, batch),
                batch,
                settings.records_cell_resolution,
                settings.records_min_count,
            )
            found.update(fresh)
            with self._lock:
                for code, summary in fresh.items():
                    self._kept[(tenant, code)] = (self._clock(), summary)
                while len(self._kept) > settings.records_cache_max_codes:
                    self._kept.popitem(last=False)
        return {code: kinds[kind] for code, kinds in found.items()}

    def tasks(self, tenant: str, project_ids: list[str], span: Span) -> list[TaskRow]:
        """The task summary of these projects. Not kept: it depends on the projects and dates."""
        settings = self._settings
        if not self._source.has(tenant):
            raise invalid(f"records mode is not set up for tenant {tenant}")
        rows: list[TaskRow] = []
        deadline = self._clock() + settings.records_total_timeout_seconds
        for start in range(0, len(project_ids), settings.records_batch_codes):
            self._in_time(deadline)
            batch = project_ids[start : start + settings.records_batch_codes]
            rows.extend(self._source.task_bins(tenant, batch, span))
        return rows

    def _in_time(self, deadline: float) -> None:
        """Codes differ greatly in size, so time, not their number, is what bounds a read.
        What was read before the limit stays cached, so asking again gets further."""
        if self._clock() > deadline:
            raise CrosswalkError(
                504, "DATABASE_TIMEOUT", "reading records took too long; ask about a smaller area"
            )

    def codes_near(self, tenant: str, codes: list[str], cells: frozenset[str]) -> set[str]:
        """Which of these codes have any record in the given cells. The codes of a whole tree
        can be asked about: each query is limited to the box around the cells."""
        settings = self._settings
        if len(codes) > settings.records_max_scan_codes:
            raise invalid(
                f"the target tree has {len(codes)} boundary codes and at most "
                f"{settings.records_max_scan_codes} are looked through"
            )
        if not cells:
            return set()
        corners = [corner for cell in cells for corner in h3.cell_to_boundary(cell)]
        latitudes, longitudes = [c[0] for c in corners], [c[1] for c in corners]
        box = (min(latitudes), max(latitudes), min(longitudes), max(longitudes))
        found: set[str] = set()
        deadline = self._clock() + settings.records_total_timeout_seconds
        for start in range(0, len(codes), settings.records_scan_batch_codes):
            self._in_time(deadline)
            batch = codes[start : start + settings.records_scan_batch_codes]
            for code, latitude, longitude in self._source.near(tenant, batch, box):
                cell = h3.latlng_to_cell(
                    float(latitude), float(longitude), settings.records_cell_resolution
                )
                if cell in cells:
                    found.add(code)
        return found


def observed_footprint(intended: Footprint, summaries: dict[str, CodeSummary]) -> Footprint:
    """The same subject, placed by where records filed under its boundary codes are located."""
    weights: dict[str, int] = {}
    silent = below = lost = 0
    for code in intended.atoms:
        summary = summaries[code]
        silent += not summary.cells
        below += summary.cells_below_minimum
        lost += summary.records_not_located
        for cell, records in summary.cells.items():
            weights[cell] = weights.get(cell, 0) + records
    notes = [
        (
            "intended, not observed",
            "boundary codes with no cell at the minimum count",
            silent,
        ),
        ("cells below minimum", "cells left out because a code had too few records there", below),
        ("records not located", "records with no usable coordinates, left out", lost),
    ]
    findings = [Finding(kind, text, n, intended.label) for kind, text, n in notes if n]
    return replace(
        intended,
        atoms=frozenset(weights),
        atom_kind=ATOM_CELL,
        source=SOURCE_RECORDS,
        weights=weights,
        findings=(*intended.findings, *findings),
        details={
            **intended.details,
            "intendedUnits": len(intended.atoms),
            "intendedUnitsObserved": len(intended.atoms) - silent,
            "records": sum(weights.values()),
        },
    )


def observed_from_tasks(
    intended: Footprint, tree: Tree, rows: Iterable[TaskRow], resolution: int, minimum: int
) -> tuple[Footprint, frozenset[str], dict[str, int]]:
    """A project or campaign placed by its own tasks: one campaign's own work.

    Returns the observed footprint, the intended leaf codes with nothing shown, and the tasks
    per boundary code that were filed outside the boundary of the project they belong to
    ("observed, not intended").

    A caller chooses the projects and the dates, so two answers could be subtracted to give
    a count of a few tasks. Every count is therefore rounded down to a multiple of the
    minimum after the minimum is applied: subtracting two answers then cannot give a count
    below the minimum. A change between two answers can still show that something was filed
    in a cell in that period; only fixed periods with aligned windows would prevent that."""

    def rounded(count: int) -> int:
        return count - count % minimum

    places = intended.project_places or {}
    per_code: dict[tuple[str, float, float], int] = {}
    outside: dict[str, int] = {}
    for project, code, latitude, longitude, count in rows:
        key = (code, float(latitude), float(longitude))
        per_code[key] = per_code.get(key, 0) + int(count)
        place = places.get(project)
        if place in tree.nodes and (code not in tree.nodes or place not in tree.nodes[code].path):
            outside[code] = outside.get(code, 0) + int(count)
    codes = sorted({code for code, _, _ in per_code})
    bins = [
        (code, latitude, longitude, n, 0) for (code, latitude, longitude), n in per_code.items()
    ]
    summaries = {
        code: kinds["all"] for code, kinds in summarise(bins, codes, resolution, minimum).items()
    }
    weights: dict[str, int] = {}
    for summary in summaries.values():
        for cell, records in summary.cells.items():
            weights[cell] = weights.get(cell, 0) + rounded(records)
    silent = frozenset(c for c in intended.atoms if c not in summaries or not summaries[c].cells)
    outside = {code: rounded(n) for code, n in outside.items() if n >= minimum}
    notes = [
        ("intended, not observed", "boundary codes with no cell at the minimum count", len(silent)),
        (
            "observed, not intended",
            "boundary codes with tasks filed outside the boundary of their own project",
            len(outside),
        ),
        (
            "cells below minimum",
            "cells left out because a code had too few tasks there",
            sum(summary.cells_below_minimum for summary in summaries.values()),
        ),
        (
            "records not located",
            "tasks with no usable coordinates, left out",
            sum(rounded(summary.records_not_located) for summary in summaries.values()),
        ),
    ]
    findings = [Finding(kind, text, n, intended.label) for kind, text, n in notes if n]
    observed = replace(
        intended,
        atoms=frozenset(weights),
        atom_kind=ATOM_CELL,
        source=SOURCE_TASKS,
        weights=weights,
        findings=(*intended.findings, *findings),
        details={
            **intended.details,
            "intendedUnits": len(intended.atoms),
            "intendedUnitsObserved": len(intended.atoms) - len(silent),
            "records": sum(weights.values()),
        },
    )
    return observed, silent, outside


def restate(subject: Footprint, units: dict[str, dict[str, int]], boundary_type: str) -> dict:
    """An observed footprint in another tree's units.

    Each of the subject's cells is split among the target units that have records in it, in
    proportion to their own counts there, so the shares over the units add up to at most 1.
    What is left is unplaced: the subject's cells where no target unit has records shown.
    The plain overlap figures are returned beside the split, under their own names."""
    total = subject.weight()
    present: dict[str, int] = {}  # cell -> records of all target units together
    for cells in units.values():
        for cell, records in cells.items():
            if cell in subject.atoms:
                present[cell] = present.get(cell, 0) + records
    rows = []
    for code, cells in units.items():
        common = frozenset(cells) & subject.atoms
        if not common:
            continue
        split = sum(subject.weight(frozenset({c})) * cells[c] / present[c] for c in common)
        mine, theirs = subject.weight(common), sum(cells[cell] for cell in common)
        rows.append(
            {
                "code": code,
                "boundaryType": boundary_type,
                "shareOfSubjectInUnit": round(split / total, 4),
                "subjectRecordsSplitToUnit": round(split, 1),
                "cellsInCommon": len(common),
                "unitCells": len(cells),
                "overlapShareOfSubject": round(mine / total, 4),
                "overlapShareOfUnit": round(theirs / sum(cells.values()), 4),
                "recordsInCommonCells": {"subject": mine, "unit": theirs},
            }
        )
    rows.sort(key=lambda row: (-row["shareOfSubjectInUnit"], row["code"]))
    alone = subject.atoms - frozenset(present)
    return {
        "sharesAre": "split: each cell of the subject is divided among the target units in it",
        "units": rows,
        "subjectCells": len(subject.atoms),
        "placedShare": round(subject.weight(frozenset(present)) / total, 4) if total else None,
        "unplaced": {
            "share": round(subject.weight(alone) / total, 4) if total else None,
            "cells": len(alone),
            "records": subject.weight(alone),
        },
    }
