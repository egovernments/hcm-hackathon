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
from pathlib import Path
from typing import Protocol

import h3

from app.errors import invalid
from app.footprint import ATOM_CELL, SOURCE_RECORDS, Finding, Footprint
from app.settings import Settings
from app.sources import safe_name

Bin = tuple[str, float, float, int]  # code, rounded latitude, rounded longitude, records
# The address table holds an address for every delivery task, individual and household.
# "all" counts every address filed under a code; "households" only those of households.
KINDS = ("all", "households")


class RecordsSource(Protocol):
    name: str

    def has(self, tenant: str) -> bool:
        """Whether records can be read for this tenant."""

    def bins(self, tenant: str, codes: list[str], kind: str) -> Iterable[Bin]:
        """The summary rows for these codes, for one kind of record."""


@dataclass(frozen=True)
class CodeSummary:
    cells: dict[str, int]  # cell -> records, each at or above the minimum
    cells_below_minimum: int = 0
    # Coordinates off the globe or exactly (0, 0). Zero when below the minimum count.
    records_not_located: int = 0


def summarise(bins: Iterable[Bin], codes: list[str], resolution: int, minimum: int) -> dict:
    """Map each rounded coordinate to its cell, add up per code, drop small counts."""
    counts: dict[str, dict[str, int]] = {code: {} for code in codes}
    lost: dict[str, int] = dict.fromkeys(codes, 0)
    for code, latitude, longitude, records in bins:
        if code not in counts:
            continue
        latitude, longitude, records = float(latitude), float(longitude), int(records)
        on_globe = -90 <= latitude <= 90 and -180 <= longitude <= 180
        if not on_globe or (latitude == 0 and longitude == 0):
            lost[code] += records
            continue
        cell = h3.latlng_to_cell(latitude, longitude, resolution)
        counts[code][cell] = counts[code].get(cell, 0) + records
    return {
        code: CodeSummary(
            cells={cell: n for cell, n in cells.items() if n >= minimum},
            cells_below_minimum=sum(1 for n in cells.values() if n < minimum),
            # The same minimum as for a cell: a small count here would point at a household.
            records_not_located=lost[code] if lost[code] >= minimum else 0,
        )
        for code, cells in counts.items()
    }


class SeedRecords:
    """The made-up summary in the seed folder."""

    name = "seed"

    def __init__(self, seed_dir: Path) -> None:
        self._dir = seed_dir

    def _path(self, tenant: str) -> Path:
        return self._dir / safe_name(tenant, "tenantId") / "records.json"

    def has(self, tenant: str) -> bool:
        return self._path(tenant).is_file()

    def bins(self, tenant: str, codes: list[str], kind: str) -> Iterable[Bin]:
        wanted = set(codes)
        key = "householdBins" if kind == "households" else "bins"
        stored = json.loads(self._path(tenant).read_text(encoding="utf-8"))[key]
        return [tuple(row) for row in stored if row[0] in wanted]


class Observer:
    """Summaries per (tenant, code), read in batches and kept for a limited time."""

    def __init__(
        self, settings: Settings, source: RecordsSource, clock: Callable[[], float] = time.monotonic
    ) -> None:
        self._settings = settings
        self._source = source
        self._clock = clock
        self._lock = threading.Lock()
        self._kept: OrderedDict[tuple[str, str, str], tuple[float, CodeSummary]] = OrderedDict()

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
        found: dict[str, CodeSummary] = {}
        with self._lock:
            now = self._clock()
            for code in codes:
                entry = self._kept.get((tenant, kind, code))
                if entry and now - entry[0] < settings.records_cache_seconds:
                    found[code] = entry[1]
        missing = [code for code in codes if code not in found]
        for start in range(0, len(missing), settings.records_batch_codes):
            batch = missing[start : start + settings.records_batch_codes]
            fresh = summarise(
                self._source.bins(tenant, batch, kind),
                batch,
                settings.records_cell_resolution,
                settings.records_min_count,
            )
            found.update(fresh)
            with self._lock:
                for code, summary in fresh.items():
                    self._kept[(tenant, kind, code)] = (self._clock(), summary)
                while len(self._kept) > settings.records_cache_max_codes:
                    self._kept.popitem(last=False)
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
