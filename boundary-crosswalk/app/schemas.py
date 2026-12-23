"""Request bodies. Field names follow HCM's own spelling (RequestInfo, tenantId)."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

Name = Field(min_length=1, max_length=128)


class BoundarySubject(BaseModel):
    kind: Literal["boundary"] = "boundary"
    hierarchyType: str = Name
    code: str = Name
    label: str | None = Field(default=None, min_length=1, max_length=128)


class Signed(BaseModel):
    RequestInfo: dict[str, Any] = Field(default_factory=dict)
    tenantId: str = Name


class FootprintRequest(Signed):
    subject: BoundarySubject
    includeAtoms: bool = False


class CompareRequest(Signed):
    subjects: list[BoundarySubject] = Field(min_length=2)
    includeAtoms: bool = False


class LocateRequest(Signed):
    code: str = Name
    hierarchyTypes: list[str] | Literal["all"]


class Target(BaseModel):
    hierarchyType: str = Name
    boundaryType: str = Name


class TranslateRequest(Signed):
    subject: BoundarySubject
    target: Target
