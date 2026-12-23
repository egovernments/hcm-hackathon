"""Kept rows + matched places -> the tree of the plan, and which cell each fact comes from (Ch 7).

Pure: no database. A place that was in the plan before keeps its id, so the user's numbers, the decided
issues and the history stay with it. Places are recognised by health area and name. What a user added or
moved stays too, as long as the files still have the health area and the site it needs.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any

from app.adapters.db.models import LocationLevel, PointSource
from app.services.boundary_matching.names import HEALTH_AREA, SETTLEMENT
from app.services.planning.fields import PlanFields
from app.utils.ids import row_id
from app.utils.text import norm

MatchKey = tuple[str, str | None, str]  # (level, match of the health area, name in the file)


@dataclass(frozen=True, slots=True)
class FileRow:
    id: str
    sheet_id: str
    letters: Mapping[str, str]  # field -> column
    values: Mapping[str, Any]  # sheet_row.clean_values
    filled_down: Mapping[str, str]  # field -> the cell it was copied from


@dataclass(frozen=True, slots=True)
class Match:
    id: str
    boundary_code: str | None


@dataclass(frozen=True, slots=True)
class FileCell:
    value: Any
    row_id: str
    column: str
    copied_from: str | None
    has_code: bool  # False: a text the template has no code for


@dataclass(slots=True)
class Place:
    id: str
    level: LocationLevel
    name: str
    parent_id: str | None = None
    served_by_id: str | None = None
    boundary_code: str | None = None
    boundary_match_id: str | None = None
    sheet_row_id: str | None = None
    point: tuple[float, float] | None = None  # latitude, longitude
    added_by: str | None = None  # a user, not a file
    moved_by: str | None = None  # the user who chose served_by_id
    point_source: PointSource | None = None
    located_in_id: str | None = None  # a site: the village it stands in
    is_temporary: bool = False


@dataclass
class Tree:
    root: Place
    places: dict[str, Place] = field(default_factory=dict)  # parents before children
    cells: dict[str, dict[str, FileCell]] = field(default_factory=dict)  # place -> field -> cell
    # What the user should know about
    duplicates: list[list[str]] = field(default_factory=list)  # the same village, more than once in a sheet
    bad_points: list[str] = field(default_factory=list)
    site_conflicts: dict[str, dict[str, list[Any]]] = field(default_factory=dict)  # site -> field -> values
    lost_places: list[Place] = field(default_factory=list)  # added by a user, but their area or site is gone
    lost_moves: list[Place] = field(default_factory=list)  # as they were: moved to a site that is gone


class _Known:
    """The places of the last build, to find their ids again."""

    def __init__(self, places: Iterable[Place], rows_in_use: set[str]) -> None:
        self._by_name: dict[tuple[LocationLevel, str | None, str], list[Place]] = defaultdict(list)
        self._by_code: dict[tuple[LocationLevel, str], list[Place]] = defaultdict(list)
        self._taken: set[str] = set()
        self._rows_in_use = rows_in_use
        for p in places:
            # A health area can move under another root only with the plan itself, so its parent says nothing.
            parent = p.parent_id if p.level in (LocationLevel.SITE, LocationLevel.SETTLEMENT) else None
            self._by_name[p.level, parent, norm(p.name)].append(p)
            if p.boundary_code:
                self._by_code[p.level, p.boundary_code].append(p)

    def area(self, level: LocationLevel, name: str, code: str | None) -> str:
        return (
            self._first(self._by_name[level, None, norm(name)])
            or (self._first(self._by_code[level, code]) if code else None)
            or row_id("loc")
        )

    def root(self, level: LocationLevel, code: str) -> str:
        return self._first(self._by_code[level, code]) or row_id("loc")

    def site(self, area_id: str, name: str) -> str:
        return self._first(self._by_name[LocationLevel.SITE, area_id, norm(name)]) or row_id("loc")

    def village(self, area_id: str, name: str, sheet_row_id: str, code: str | None) -> str:
        same_name = self._by_name[LocationLevel.SETTLEMENT, area_id, norm(name)]
        same_row = [p for p in same_name if p.sheet_row_id == sheet_row_id]
        # The file has the village twice: never give one the numbers of the other.
        free = [p for p in same_name if p.sheet_row_id not in self._rows_in_use]
        # Added by a user, and now in the file under another spelling.
        added = [p for p in self._by_code[LocationLevel.SETTLEMENT, code] if p.added_by] if code else []
        return self._first(same_row) or self._first(free) or self._first(added) or row_id("loc")

    def _first(self, found: Iterable[Place]) -> str | None:
        for place in found:
            if place.id not in self._taken:
                self._taken.add(place.id)
                return place.id
        return None


def build_tree(
    rows: list[FileRow],
    matches: Mapping[MatchKey, Match],
    fields: PlanFields,
    *,
    root: tuple[LocationLevel, str, str],
    known: Iterable[Place] = (),
) -> Tree:
    """``root``: level, name and code of the plan's own area. ``known``: the places of the last build."""
    known = list(known)
    tree = _Builder(matches, fields, root, _Known(known, {r.id for r in rows})).build(rows)
    _keep_added(tree, known)
    _keep_moves(tree, known)
    _keep_positions(tree, known)
    return tree


def _keep_added(tree: Tree, known: list[Place]) -> None:
    """The ones a file has by now were recognised, and are places of the file from here on."""
    for level in (LocationLevel.SITE, LocationLevel.SETTLEMENT):  # an added site can serve an added village
        for place in known:
            if place.level is not level or place.added_by is None or place.id in tree.places:
                continue
            needs = {place.parent_id, place.served_by_id} - {None}
            if needs <= tree.places.keys():
                tree.places[place.id] = place
            else:
                tree.lost_places.append(place)


def _keep_moves(tree: Tree, known: list[Place]) -> None:
    for before in known:
        place = tree.places.get(before.id)
        if before.moved_by is None or place is None or place is before:
            continue
        if before.served_by_id == place.served_by_id:
            continue  # the file says the same by now
        if before.served_by_id in tree.places:
            place.served_by_id, place.moved_by = before.served_by_id, before.moved_by
        else:
            tree.lost_moves.append(before)


def _keep_positions(tree: Tree, known: list[Place]) -> None:
    """Where the user put a place, and which sites are camps: no file says that."""
    for before in known:
        place = tree.places.get(before.id)
        if place is None:
            continue
        place.is_temporary = before.is_temporary
        if before.located_in_id or before.point_source is PointSource.USER:
            place.point, place.point_source = before.point, before.point_source
            place.located_in_id = before.located_in_id
            if place.point and place.id in tree.bad_points:
                tree.bad_points.remove(place.id)
        if place.located_in_id is not None and place.located_in_id not in tree.places:
            # The village is gone, not the site.
            place.located_in_id, place.point_source = None, PointSource.USER


class _Builder:
    def __init__(
        self,
        matches: Mapping[MatchKey, Match],
        fields: PlanFields,
        root: tuple[LocationLevel, str, str],
        known: _Known,
    ) -> None:
        level, name, code = root
        self._matches, self._fields, self._ids = matches, fields, known
        self._tree = Tree(Place(known.root(level, code), level, name, boundary_code=code))
        self._tree.places[self._tree.root.id] = self._tree.root
        self._areas: dict[str, Place] = {}  # HCM code or name -> health area
        self._sites: dict[tuple[str, str], Place] = {}

    def build(self, rows: list[FileRow]) -> Tree:
        seen: dict[tuple[str, str, str], list[str]] = defaultdict(list)
        villages = []
        for row in rows:
            area, area_match = self._area(row.values.get(HEALTH_AREA))
            site = self._site(area, row)
            village = self._village(row, area, area_match, site)
            villages.append(village)
            seen[row.sheet_id, area.id, norm(village.name)].append(village.id)
        self._tree.places |= {v.id: v for v in villages}
        self._tree.duplicates = [ids for ids in seen.values() if len(ids) > 1]
        return self._tree

    def _area(self, name: str | None) -> tuple[Place, str | None]:
        """Two spellings of one HCM health area are one place."""
        if name is None:
            return self._tree.root, None
        match = self._matches[HEALTH_AREA, None, name]
        code = match.boundary_code
        if code is not None and code == self._tree.root.boundary_code:
            return self._tree.root, match.id  # the plan is about this one health area
        key = f"code:{code}" if code else f"name:{norm(name)}"
        if key not in self._areas:
            place = Place(
                self._ids.area(LocationLevel.HEALTH_AREA, name, code),
                LocationLevel.HEALTH_AREA,
                name,
                parent_id=self._tree.root.id,
                boundary_code=code,
                boundary_match_id=match.id,
            )
            self._areas[key] = self._tree.places[place.id] = place
        return self._areas[key], match.id

    def _site(self, area: Place, row: FileRow) -> Place:
        name = str(row.values.get("site") or f"{area.name} (site)")  # every village needs a site
        key = (area.id, norm(name))
        if key not in self._sites:
            place = Place(self._ids.site(area.id, name), LocationLevel.SITE, name, parent_id=area.id)
            self._sites[key] = self._tree.places[place.id] = place
        site = self._sites[key]
        self._add_site_cells(site, row)
        return site

    def _add_site_cells(self, site: Place, row: FileRow) -> None:
        """A value of the site stands in the rows of its villages. The first one that can be used counts."""
        cells = self._tree.cells.setdefault(site.id, {})
        for name, new in self._cells(LocationLevel.SITE, row).items():
            first = cells.setdefault(name, new)
            if new.value != first.value:
                values = self._tree.site_conflicts.setdefault(site.id, {}).setdefault(name, [first.value])
                if new.value not in values:
                    values.append(new.value)
                if new.has_code and not first.has_code:
                    cells[name] = new

    def _village(self, row: FileRow, area: Place, area_match: str | None, site: Place) -> Place:
        name = str(row.values[SETTLEMENT])
        match = self._matches[SETTLEMENT, area_match, name]
        village = Place(
            self._ids.village(area.id, name, row.id, match.boundary_code),
            LocationLevel.SETTLEMENT,
            name,
            parent_id=area.id,
            served_by_id=site.id,
            boundary_code=match.boundary_code,
            boundary_match_id=match.id,
            sheet_row_id=row.id,
        )
        self._tree.cells[village.id] = self._cells(LocationLevel.SETTLEMENT, row)
        latitude, longitude = row.values.get("lat"), row.values.get("lon")
        if latitude is not None or longitude is not None:
            village.point = usable_point(latitude, longitude)
            if village.point is None:
                self._tree.bad_points.append(village.id)
            else:
                village.point_source = PointSource.FILE
        return village

    def _cells(self, level: LocationLevel, row: FileRow) -> dict[str, FileCell]:
        return {
            name: FileCell(
                value=row.values[name],
                row_id=row.id,
                column=row.letters[name],
                copied_from=row.filled_down.get(name),
                has_code=column.type != "enum" or row.values[name] in column.values,
            )
            for name, column in self._fields.from_file(level).items()
            if name in row.values
        }


def usable_point(latitude: Any, longitude: Any) -> tuple[float, float] | None:
    if latitude is None or longitude is None:
        return None
    if not (-90 <= latitude <= 90 and -180 <= longitude <= 180) or (latitude, longitude) == (0, 0):
        return None  # 0, 0 is in the sea: an empty GPS reading
    return float(latitude), float(longitude)
