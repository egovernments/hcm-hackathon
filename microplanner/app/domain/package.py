"""Microplan package: the ONE fixed output of the engine (docs: MICROPLAN_PACKAGE_SPEC).

Rules: the structure is fixed and campaign-neutral. Campaign words (nets, doses, vaccinators...) appear
only as *codes* declared in ``dictionary``. The UI and the AI read labels/units from there.
Bump ``PACKAGE_VERSION`` on any breaking change.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

PACKAGE_VERSION = "1.0"

Section = Literal["targets", "workforce", "commodities", "logistics", "cost"]


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Header(_Model):
    package_version: str = PACKAGE_VERSION
    plan_id: str
    name: str
    tenant: str
    campaign_type: str
    profile_version: int
    scope_boundary: str
    scenario: dict[str, Any] = Field(default_factory=lambda: {"id": "base", "status": "draft"})
    generated_at: str
    totals_headline: list[str] = Field(default_factory=list)


class MeasureDef(_Model):
    code: str
    label: str
    section: Section
    unit: str
    level: str  # settlement | delivery_point | area


class Dictionary(_Model):
    units: list[dict[str, Any]] = Field(default_factory=list)
    target_groups: list[dict[str, Any]] = Field(default_factory=list)
    products: list[dict[str, Any]] = Field(default_factory=list)
    roles: list[dict[str, Any]] = Field(default_factory=list)
    activities: list[dict[str, Any]] = Field(default_factory=list)
    vehicles: list[dict[str, Any]] = Field(default_factory=list)
    measures: list[MeasureDef] = Field(default_factory=list)


class Geography(_Model):
    boundaries: list[dict[str, Any]] = Field(default_factory=list)
    settlements: list[dict[str, Any]] = Field(default_factory=list)
    sites: list[dict[str, Any]] = Field(default_factory=list)


class Strategy(_Model):
    assumptions: list[dict[str, Any]] = Field(default_factory=list)
    formulas: list[dict[str, Any]] = Field(default_factory=list)
    lookups: list[dict[str, Any]] = Field(default_factory=list)


class Fact(_Model):
    """One number. Same shape for every section and every campaign."""

    measure: str
    entity: str
    slice: dict[str, Any] = Field(default_factory=dict)  # activity / round / product / role / target_group
    value: float | int | str | None
    unit: str
    origin: Literal["submitted", "computed", "override"]
    formula: str | None = None
    rollup: bool = False
    lineage: str | None = None


class Results(_Model):
    targets: list[Fact] = Field(default_factory=list)
    workforce: list[Fact] = Field(default_factory=list)
    commodities: list[Fact] = Field(default_factory=list)
    logistics: list[Fact] = Field(default_factory=list)
    cost: list[Fact] = Field(default_factory=list)


class Quality(_Model):
    score: float
    coverage: dict[str, float] = Field(default_factory=dict)
    gate: dict[str, Any] = Field(default_factory=dict)
    issues: list[dict[str, Any]] = Field(default_factory=list)
    comparison: list[dict[str, Any]] = Field(default_factory=list)
    missed_settlements: list[dict[str, Any]] = Field(default_factory=list)


class MicroplanPackage(_Model):
    header: Header
    dictionary: Dictionary
    geography: Geography
    strategy: Strategy
    results: Results
    schedule: list[dict[str, Any]] = Field(default_factory=list)
    quality: Quality
    lineage: dict[str, dict[str, Any]] = Field(default_factory=dict)
