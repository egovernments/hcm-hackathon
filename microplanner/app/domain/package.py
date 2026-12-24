"""The microplan package: the one full output of a final plan (docs/database.md, Ch 13.3).

The structure is the same for every campaign. Campaign words (nets, doses, vaccinators) only appear as
codes, which ``dictionary`` explains. Raise ``PACKAGE_VERSION`` when a reader of the file would break.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

# 2.1: quality.outside_data. 2.2: where a site stands and if it is a camp. 2.3: settlements.extras
# 2.4: issues say their step, and if the field team is still checking them
PACKAGE_VERSION = "2.4"

Origin = Literal["file", "computed", "user"]


class _Part(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Template(_Part):
    code: str
    version: int
    label: str


class Area(_Part):
    boundary_code: str
    boundary_type: str
    name: str


class HeadlineNumber(_Part):
    measure: str
    label: str
    unit: str | None
    value: float | int


class Header(_Part):
    package_version: str = PACKAGE_VERSION
    plan_id: str
    plan_version: int
    name: str
    tenant_id: str
    template: Template
    scope: Area
    generated_at: datetime
    finalised_by: str  # HCM user id
    change_log_seq: int  # the last change that is in here
    headline: list[HeadlineNumber]


class Measure(_Part):
    code: str
    field: str
    label: str
    section: str
    unit: str | None
    level: str  # the level it is made for; at the other levels it is a sum


class FieldDef(_Part):
    """A value that is not a measure, such as the residence type."""

    field: str
    description: str
    unit: str | None
    codes: list[str]


class Dictionary(_Part):
    measures: list[Measure]
    fields: list[FieldDef]
    units: list[dict[str, Any]]
    target_groups: list[dict[str, Any]]
    products: list[dict[str, Any]]
    roles: list[dict[str, Any]]
    activities: list[dict[str, Any]]


class Value(_Part):
    """A final value, and why it is not the one of the file."""

    value: Any
    unit: str | None
    origin: Origin
    file_value: Any = None  # only if another value won
    reason: str | None = None  # what the user wrote
    flags: list[str] = Field(default_factory=list)
    source: str | None = None  # a key of ``lineage.cells``


class Place(_Part):
    id: str
    name: str
    boundary_code: str | None  # empty: HCM does not have it
    parent_id: str | None
    latitude: float | None
    longitude: float | None
    added_by: str | None  # HCM user id; empty: from a file


class Site(Place):
    located_in_id: str | None  # the settlement it stands in; empty: a pin, or nobody said where it is
    is_temporary: bool  # a camp for this campaign
    serves: list[str]  # settlement ids
    attributes: dict[str, Value]


class Settlement(Place):
    served_by_id: str
    moved_by: str | None  # HCM user id; empty: the file says who serves it
    attributes: dict[str, Value]
    extras: dict[str, Any]  # columns of the files the user keeps, by name; nothing is calculated from them


class Geography(_Part):
    areas: list[Place]
    sites: list[Site]
    settlements: list[Settlement]


class Rate(_Part):
    key: str
    category: str
    value: float
    unit: str | None
    template_value: float
    source: str
    location_id: str | None  # empty: the whole plan
    is_confirmed: bool
    note: str | None


class Formula(_Part):
    field: str
    level: str
    expression: str


class Strategy(_Part):
    rates: list[Rate]
    formulas: list[Formula]


class Fact(Value):
    """One number of one place. Add up only the ones without ``rollup``: the others are sums already."""

    measure: str
    entity: str  # a place id, or the plan id
    rollup: bool = False


class Check(_Part):
    name: str
    is_hard: bool
    passed: bool
    expected: Any
    actual: Any
    failures: list[Any]


class PlanIssue(_Part):
    id: str
    type: str
    severity: str
    rule: str
    message: str
    entity: str | None
    field: str | None
    status: str
    decision_note: str | None
    decided_by: str | None
    decided_at: datetime | None
    step: str  # "decision": answered at the desk; "suggestion": to check on the ground
    asked_team_at: datetime | None  # the field team is still checking it


class OutsideData(_Part):
    """A source the plan was compared with. What it found is in ``issues``."""

    source: str
    label: str
    data_year: int
    record_count: int  # households, or grid squares with people
    licence: str | None  # name the source when you publish numbers that come from it
    sha256: str  # of the file it was loaded from


class Quality(_Part):
    score: float  # the share of sites and settlements that no open warning names
    coverage: dict[str, int]
    integrity_run: int
    checks: list[Check]
    issues: list[PlanIssue]
    outside_data: list[OutsideData]


class Source(_Part):
    file: str
    sheet: str
    sha256: str  # of the uploaded file


class SourceCell(_Part):
    source: str  # a key of ``lineage.sources``
    cell: str
    text: Any  # as written there


class Lineage(_Part):
    sources: dict[str, Source]
    cells: dict[str, SourceCell]


class MicroplanPackage(_Part):
    header: Header
    dictionary: Dictionary
    geography: Geography
    strategy: Strategy
    results: dict[str, list[Fact]]  # by section: targets, commodities, workforce, logistics
    quality: Quality
    lineage: Lineage

    def to_json(self) -> bytes:
        return self.model_dump_json(indent=1).encode()
