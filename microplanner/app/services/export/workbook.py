"""The package as an Excel file, for people who plan in Excel (docs/database.md, Ch 13.3).

Made from the package only, so the two files of one version can't say different things.
"""

from __future__ import annotations

import io
from collections import defaultdict
from collections.abc import Iterable, Sequence
from itertools import zip_longest
from typing import Any

from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter

from app.domain.package import Fact, Measure, MicroplanPackage, Place, Settlement, Site, Value

BOLD = Font(bold=True)
WIDEST, NARROWEST = 60, 10  # characters
WIDTH_SAMPLE = 200  # rows that decide how wide a column is
Rows = Sequence[Sequence[Any]]


def build_workbook(package: MicroplanPackage) -> bytes:
    book = write_only_book()
    pages = _Pages(package)
    write_sheet(book, "Summary", pages.summary(), pages.areas())
    write_sheet(book, "Sites", pages.sites())
    write_sheet(book, "Villages", pages.villages())
    write_sheet(book, "Rates", pages.rates())
    write_sheet(book, "Issues", pages.issues())
    write_sheet(book, "Checks", pages.checks())
    write_sheet(book, "Outside data", pages.outside_data())
    return to_bytes(book)


def write_only_book() -> Any:
    """Fill it with :func:`write_sheet`."""
    return Workbook(write_only=True)


def to_bytes(book: Any) -> bytes:
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


class _Pages:
    """Each page is a table; its first row is the header."""

    def __init__(self, package: MicroplanPackage) -> None:
        self._p = package
        self._facts: dict[str, dict[str, Fact]] = defaultdict(dict)
        for section in package.results.values():
            for fact in section:
                self._facts[fact.entity][fact.measure] = fact
        geography = package.geography
        self._places: dict[str | None, Place] = {
            place.id: place for place in (*geography.areas, *geography.sites, *geography.settlements)
        }

    def _name(self, id_: str | None) -> str | None:
        return self._places[id_].name if id_ in self._places else None

    def _measures(self, entities: Iterable[str]) -> list[Measure]:
        used = {measure for entity in entities for measure in self._facts.get(entity, ())}
        return [m for m in self._p.dictionary.measures if m.code in used]

    def _numbers(self, entity: str, measures: list[Measure]) -> list[Any]:
        facts = self._facts.get(entity, {})
        return [facts[m.code].value if m.code in facts else None for m in measures]

    def summary(self) -> Rows:
        h = self._p.header
        rows: list[list[Any]] = [
            ["Microplan", h.name],
            ["Area", h.scope.name],
            ["Campaign", h.template.label],
            ["Version", h.plan_version],
            ["Made on", f"{h.generated_at:%Y-%m-%d %H:%M} UTC"],
            ["Made final by", h.finalised_by],
            ["Quality score (1 = no village or site has a warning)", self._p.quality.score],
            [
                "Open warnings",
                sum(i.status == "open" and i.severity == "warning" for i in self._p.quality.issues),
            ],
        ]
        return rows + [[n.label, n.value] for n in h.headline]

    def areas(self) -> Rows:
        ids = [a.id for a in self._p.geography.areas if a.id in self._facts]
        measures = self._measures(ids)
        rows = [[self._name(id_), *self._numbers(id_, measures)] for id_ in ids]
        total = ["Total", *self._numbers(self._p.header.plan_id, measures)]
        return [["Health area", *_titles(measures)], *rows, total]

    def sites(self) -> Rows:
        sites = self._p.geography.sites
        measures, extra = self._measures(s.id for s in sites), _attributes(sites)
        header = ["Health area", "Site", "Villages", *_titles(measures), *map(_title, extra), "Notes"]
        return [
            header,
            *(
                [
                    self._name(s.parent_id),
                    s.name,
                    len(s.serves),
                    *self._numbers(s.id, measures),
                    *(s.attributes[f].value if f in s.attributes else None for f in extra),
                    self._notes(s, moved=False),
                ]
                for s in sites
            ),
        ]

    def villages(self) -> Rows:
        villages = self._p.geography.settlements
        measures, extra = self._measures(v.id for v in villages), _attributes(villages)
        kept = list(dict.fromkeys(label for v in villages for label in v.extras))  # in the order of the files
        fixed = ["Health area", "Site", "Village", "HCM code", "Latitude", "Longitude"]
        return [
            [*fixed, *_titles(measures), *map(_title, extra), *kept, "Notes"],
            *(
                [
                    self._name(v.parent_id),
                    self._name(v.served_by_id),
                    v.name,
                    v.boundary_code,
                    v.latitude,
                    v.longitude,
                    *self._numbers(v.id, measures),
                    *(v.attributes[f].value if f in v.attributes else None for f in extra),
                    *(v.extras.get(label) for label in kept),
                    self._notes(v, moved=v.moved_by is not None),
                ]
                for v in villages
            ),
        ]

    def _notes(self, place: Site | Settlement, *, moved: bool) -> str | None:
        """What a user changed here."""
        notes = ["Added by the user"] if place.added_by else []
        if moved:
            notes.append("Moved to this site by the user")
        labels = {m.code: m.label for m in self._p.dictionary.measures}
        values: list[tuple[str, Value]] = [
            *((labels[code], fact) for code, fact in self._facts.get(place.id, {}).items()),
            *((_title(field), value) for field, value in place.attributes.items()),
        ]
        for label, v in values:
            if v.origin == "user" and not place.added_by:
                was = f" (file: {v.file_value})" if v.file_value is not None else ""
                notes.append(f"{label} set by the user{was}" + (f": {v.reason}" if v.reason else ""))
        return "; ".join(notes) or None

    def rates(self) -> Rows:
        return [
            [
                "Group",
                "Rate",
                "Where",
                "Value",
                "Unit",
                "Value in the template",
                "Source",
                "Confirmed",
                "Note",
            ],
            *(
                [
                    r.category,
                    r.key,
                    self._name(r.location_id) or "whole plan",
                    r.value,
                    r.unit,
                    r.template_value,
                    r.source,
                    _yes(r.is_confirmed),
                    r.note,
                ]
                for r in self._p.strategy.rates
            ),
        ]

    def issues(self) -> Rows:
        return [
            ["Severity", "Place", "What", "Decision", "Note", "Decided by"],
            *(
                [i.severity, self._name(i.entity), i.message, i.status, i.decision_note, i.decided_by]
                for i in self._p.quality.issues
            ),
        ]

    def checks(self) -> Rows:
        return [
            ["Check", "Must pass", "Passed", "Expected", "Found"],
            *(
                [c.name, _yes(c.is_hard), _yes(c.passed), _plain(c.expected), _plain(c.actual)]
                for c in self._p.quality.checks
            ),
        ]

    def outside_data(self) -> Rows:
        """What the plan was compared with; the licence of WorldPop asks to name it."""
        return [
            ["Source", "What", "Year", "Records", "Licence"],
            *(
                [_title(d.source), d.label, d.data_year, d.record_count, d.licence]
                for d in self._p.quality.outside_data
            ),
        ]


def _attributes(places: Sequence[Site | Settlement]) -> list[str]:
    return sorted({field for place in places for field in place.attributes})


def _titles(measures: list[Measure]) -> list[str]:
    return [m.label for m in measures]


def _title(field: str) -> str:
    """distance_to_site_km -> Distance to site km"""
    return field.replace("_", " ").capitalize()


def _yes(value: bool) -> str:
    return "yes" if value else "no"


def _plain(value: Any) -> Any:
    """{"kept": 6, "skipped": 5} -> kept 6, skipped 5"""
    if isinstance(value, dict):
        return ", ".join(f"{key.replace('_', ' ')} {number}" for key, number in value.items())
    return value


def write_sheet(book: Any, title: str, *tables: Rows) -> None:
    """The first row of the last table is the header that stays in view."""
    sheet = book.create_sheet(title)
    columns = zip_longest(*(row for table in tables for row in table[:WIDTH_SAMPLE]))
    for index, column in enumerate(columns, start=1):
        longest = max(len(str(value)) for value in column if value is not None)  # a header has no gaps
        sheet.column_dimensions[get_column_letter(index)].width = min(max(longest + 2, NARROWEST), WIDEST)
    if len(tables) == 1:
        sheet.freeze_panes = "A2"
    for number, table in enumerate(tables):
        if number:
            sheet.append([])
        for row_number, row in enumerate(table):
            is_header = row_number == 0 and table is tables[-1]
            sheet.append([_cell(sheet, value, bold=is_header) for value in row])


def _cell(sheet: Any, value: Any, *, bold: bool) -> Any:
    """A text stays a text: a village called "=1+1" must not become a formula."""
    if not isinstance(value, str):
        return value
    cell = WriteOnlyCell(sheet, ILLEGAL_CHARACTERS_RE.sub("", value))
    cell.data_type = "s"
    if bold:
        cell.font = BOLD
    return cell
