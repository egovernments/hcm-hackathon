"""A subject's intended footprint by position: the H3 cells of its boundaries' geometry.

Children win. A node's footprint is the union of its leaf descendants' cells; its own polygon
is used only when no descendant has geometry. Where both exist they are never merged: the
difference is reported as a gap (in the parent's polygon, in no child) and a spill (in a
child, outside the parent's polygon)."""

from __future__ import annotations

import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass, replace

import h3

from app.errors import CrosswalkError, invalid
from app.footprint import ATOM_CELL, Finding, Footprint
from app.geometry import (
    CENTROID_CELL,
    POINT_ONLY,
    POINT_RADIUS,
    GeometryProblem,
    cells_of,
    contains,
    read_shape,
)
from app.settings import Settings
from app.sources import BoundarySource, RequestInfo

SOURCE_GEOMETRY = "geometry"
_LABELS = {
    POINT_ONLY: "boundaries given as a point, placed in the one cell that holds it",
    POINT_RADIUS: "boundaries given as a point, placed in the cells within the radius asked for",
    CENTROID_CELL: "polygons too small to hold a cell centre, placed in the cell of their middle",
}


class GeometryStore:
    """Raw geometry per (tenant, code), kept for a limited time. Fetching it proves nothing
    about the caller, so it is only ever asked for codes of a tree whose own access check
    this caller has just passed."""

    def __init__(
        self,
        settings: Settings,
        source: BoundarySource,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._settings = settings
        self._source = source
        self._clock = clock
        self._lock = threading.Lock()
        self._kept: OrderedDict[tuple[str, str], tuple[float, object]] = OrderedDict()

    def get(self, tenant: str, codes: list[str], request_info: RequestInfo) -> dict[str, object]:
        """code -> its geometry as the boundary service gave it, or None."""
        settings, found = self._settings, {}
        with self._lock:
            now = self._clock()
            for code in codes:
                entry = self._kept.get((tenant, code))
                if entry and now - entry[0] < settings.tree_cache_seconds:
                    found[code] = entry[1]
        missing = [code for code in codes if code not in found]
        if missing:
            answered = {
                b.get("code"): b.get("geometry")
                for b in self._source.boundaries(tenant, missing, request_info)
            }
            with self._lock:
                for code in missing:
                    found[code] = answered.get(code)
                    self._kept[(tenant, code)] = (self._clock(), found[code])
                while len(self._kept) > settings.geometry_cache_max_codes:
                    self._kept.popitem(last=False)
        return found


@dataclass(frozen=True)
class LeafCells:
    cells: dict[str, frozenset[str]]  # code -> its cells, for codes with usable geometry
    labels: dict[str, str]  # code -> how a point or a very small polygon was placed
    problems: dict[str, str]  # code -> why its geometry was not used


def place(
    raws: dict[str, object], codes, settings: Settings, radius_metres: float | None = None
) -> LeafCells:
    """Cells for each code that has usable geometry; the reason for each that does not.

    The cell cap is one allowance for all the codes together, counted as cells are made and
    not after: each boundary may only use what the ones before it left."""
    cells, labels, problems = {}, {}, {}
    most = left = settings.geometry_max_cells
    for code in codes:
        try:
            shape = read_shape(raws.get(code), settings.geometry_max_vertices)
        except GeometryProblem as problem:
            problems[code] = str(problem)
            continue
        if shape is None:
            continue
        if left <= 0:
            raise invalid(
                f"these boundaries cover more than {most} cells; ask about a smaller area"
            )
        try:
            placed = cells_of(shape, settings.geometry_cell_resolution, left, radius_metres)
        except CrosswalkError:
            raise invalid(
                f"these boundaries cover more than {most} cells; ask about a smaller area"
            ) from None
        left -= len(placed.cells)
        cells[code] = placed.cells
        if placed.label:
            labels[code] = placed.label
    return LeafCells(cells, labels, problems)


def geometry_footprint(
    intended: Footprint,
    raws: dict[str, object],
    settings: Settings,
    radius_metres: float | None = None,
) -> Footprint:
    """The same subject placed by geometry. `intended.atoms` are its leaf codes."""
    label, leaves = intended.label, sorted(intended.atoms)
    own_code = intended.code if intended.kind in ("boundary", "project") else None
    own_is_parent = own_code is not None and own_code not in intended.atoms
    found = place(raws, [*leaves, own_code] if own_is_parent else leaves, settings, radius_metres)
    with_geometry = [code for code in leaves if code in found.cells]
    own = found.cells.get(own_code) if own_is_parent else None
    findings: list[Finding] = []

    def note(kind: str, message: str, count: int) -> None:
        if count:
            findings.append(Finding(kind, message, count, label))

    claims: dict[str, int] = {}
    for code in with_geometry:
        for cell in found.cells[code]:
            claims[cell] = claims.get(cell, 0) + 1
    used_own = not with_geometry and own is not None
    cells = own if used_own else frozenset(claims)
    if len(cells) > settings.geometry_max_cells:
        most = settings.geometry_max_cells
        raise invalid(f"{label} covers more than {most} cells; ask about a smaller area")
    coverage = len(with_geometry) / len(leaves) if leaves else 0.0
    placed = used_own or (bool(with_geometry) and coverage >= settings.geometry_min_coverage)
    if used_own:
        note("own geometry", "no descendant has geometry, so the boundary's own was used", 1)
    note(
        "no geometry",
        "leaf boundaries with no usable geometry, left out",
        len(leaves) - len(with_geometry),
    )
    for reason in sorted(set(found.problems.values())):
        count = sum(1 for why in found.problems.values() if why == reason)
        note("geometry not read", reason, count)
    for kind, message in _LABELS.items():
        note(kind, message, sum(1 for code in with_geometry if found.labels.get(code) == kind))
    note(
        "sibling overlap",
        "cells claimed by more than one leaf boundary; each keeps them",
        sum(1 for times in claims.values() if times > 1),
    )
    if own is not None and with_geometry:
        note(
            "gap", "cells in the boundary's own polygon that no descendant covers", len(own - cells)
        )
        note("spill", "cells of descendants outside the boundary's own polygon", len(cells - own))
    if not placed:
        note(
            "not placed by geometry",
            f"fewer than {settings.geometry_min_coverage:.0%} of its leaf boundaries have geometry",
            1,
        )
    return replace(
        intended,
        atoms=cells if placed else frozenset(),
        atom_kind=ATOM_CELL,
        source=SOURCE_GEOMETRY,
        weights=None,
        findings=(*intended.findings, *findings),
        details={
            **intended.details,
            "intendedUnits": len(leaves),
            "leavesWithGeometry": len(with_geometry),
            "geometryCoverage": round(coverage, 4),
            "placedByGeometry": placed,
        },
    )


def restate_by_cells(
    subject: frozenset[str], units: dict[str, frozenset[str]], boundary_type: str
) -> dict:
    """A footprint of cells in another tree's units. A cell that several target units contain
    is split equally among them, so the shares add up to at most 1. What is left is
    unplaced: the subject's cells that no target unit contains."""
    holders: dict[str, int] = {}
    for cells in units.values():
        for cell in cells & subject:
            holders[cell] = holders.get(cell, 0) + 1
    total, rows = len(subject), []
    for code, cells in units.items():
        common = cells & subject
        if not common:
            continue
        split = sum(1 / holders[cell] for cell in common)
        rows.append(
            {
                "code": code,
                "boundaryType": boundary_type,
                "shareOfSubjectInUnit": round(split / total, 4),
                "subjectCellsSplitToUnit": round(split, 2),
                "cellsInCommon": len(common),
                "unitCells": len(cells),
                "overlapShareOfSubject": round(len(common) / total, 4),
                "overlapShareOfUnit": round(len(common) / len(cells), 4),
            }
        )
    rows.sort(key=lambda row: (-row["shareOfSubjectInUnit"], row["code"]))
    alone = len(subject) - len(holders)
    return {
        "sharesAre": "split: each cell of the subject is divided equally among the target "
        "units that contain it",
        "units": rows,
        "subjectCells": total,
        "placedShare": round(len(holders) / total, 4) if total else None,
        "unplaced": {"share": round(alone / total, 4) if total else None, "cells": alone},
    }


def leaves_at(
    raws: dict[str, object], leaves, settings: Settings, latitude: float, longitude: float
) -> dict[str, str]:
    """The leaves a position falls in, each with how it was decided.

    Cells only narrow the search: a leaf is looked at when its cells include the position's
    cell or a neighbour of it. The decision is an exact point-in-polygon test, so a position
    near a cell edge is placed in the right boundary. A boundary with no extent (a point, or
    a polygon too small to hold a cell centre) can only be matched by sharing the cell."""
    home = h3.latlng_to_cell(latitude, longitude, settings.geometry_cell_resolution)
    around = set(h3.grid_disk(home, 1))
    found = place(raws, leaves, settings)
    matched: dict[str, str] = {}
    for code, cells in found.cells.items():
        if not cells & around:
            continue
        shape = read_shape(raws[code], settings.geometry_max_vertices)
        if contains(shape, latitude, longitude):
            matched[code] = "inside its polygon"
        elif code in found.labels and home in cells:
            matched[code] = f"same cell as a boundary placed as: {found.labels[code]}"
    return matched
