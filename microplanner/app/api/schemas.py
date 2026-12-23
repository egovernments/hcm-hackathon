"""Request and response bodies. Field names match the table columns in docs/database.md."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

# Limits for untrusted input. Codes and ids are short tokens; free text is bounded.
CODE_PATTERN = r"^[A-Za-z0-9_.:-]+$"
CODE_MAX = 64
NAME_MAX = 200
NOTE_MAX = 1000


class _FromRow(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class TemplateOut(_FromRow):
    id: str
    code: str
    version: int
    label: str


class CreateMicroplan(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=NAME_MAX, examples=["LLIN 2026 - Test District"])
    campaign_template_id: str = Field(
        max_length=CODE_MAX, pattern=CODE_PATTERN, examples=["tpl_3f9a1c2b7d4e"]
    )
    boundary_code: str = Field(max_length=CODE_MAX, pattern=CODE_PATTERN, examples=["TST_DIST"])


class MicroplanOut(_FromRow):
    id: str
    campaign_template_id: str
    tenant_id: str
    name: str
    boundary_code: str
    boundary_type: str
    boundary_name: str
    status: str
    level_map: dict[str, Any] | None
    reference_sources: list[str]
    created_by: str
    created_at: datetime
    updated_at: datetime


class ChangeLogOut(_FromRow):
    seq: int
    at: datetime
    actor_type: str
    actor_id: str
    command: str
    target_table: str
    target_id: str | None
    field: str | None
    before: Any
    after: Any
    issue_id: str | None
    reason: str | None
    payload: dict[str, Any]


class IssueOut(_FromRow):
    id: str
    type: str
    severity: str
    rule: str
    message: str
    location_id: str | None
    field: str | None
    evidence: dict[str, Any]
    suggested_fix: dict[str, Any] | None
    status: str
    decision_note: str | None
    decided_by: str | None
    decided_at: datetime | None
    dedupe_key: str
    created_at: datetime


class DecideIssue(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # "edited" arrives in L5, together with running the suggested fix.
    decision: Literal["accepted", "rejected"]
    note: str | None = Field(default=None, max_length=NOTE_MAX)
