"""Canonical domain model (Layer 2). Pure data: no I/O, no LangGraph, no HCM.

Graph state stores these as plain dicts (``model.model_dump(mode="json")``) so it can be checkpointed;
convert back with ``Model.model_validate(d)`` when you need behaviour.
"""

from __future__ import annotations

import hashlib
import re
import unicodedata
import uuid
from datetime import UTC, datetime
from enum import StrEnum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


def new_id(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:10]}"


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def slug(text: str) -> str:
    """Stable, accent-free slug used to build our internal entity IDs from name paths."""
    ascii_text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", ascii_text.lower()).strip("-") or "x"


def stable_id(*parts: str) -> str:
    return "/".join(slug(p) for p in parts)


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=False)


# ---------------------------------------------------------------- enums
class EntityKind(StrEnum):
    AREA = "area"
    SETTLEMENT = "settlement"
    DELIVERY_POINT = "delivery_point"


class ValueChoice(StrEnum):
    SUBMITTED = "submitted"
    COMPUTED = "computed"
    OVERRIDE = "override"


class Severity(StrEnum):
    FATAL = "fatal"
    ERROR = "error"
    WARNING = "warning"
    INFO = "info"


class IssueStatus(StrEnum):
    OPEN = "open"
    ACCEPTED = "accepted"
    EDITED = "edited"
    REJECTED = "rejected"


class ActorType(StrEnum):
    USER = "user"
    AGENT = "agent"
    SYSTEM = "system"


class MatchStatus(StrEnum):
    MATCHED = "matched"
    SUGGESTED = "suggested"
    UNMATCHED = "unmatched"
    NEW_SETTLEMENT = "new_settlement"


# ---------------------------------------------------------------- provenance
class UploadedFile(_Model):
    file_id: str
    filename: str
    path: str
    sha256: str
    uploaded_at: str = Field(default_factory=now_iso)


class Lineage(_Model):
    """Where one value came from: the exact cell plus the transforms applied to its raw text."""

    lineage_id: str
    file_id: str
    sheet: str
    cell: str
    raw: str | None
    transforms: list[str] = Field(default_factory=list)


# ---------------------------------------------------------------- plan content
class Entity(_Model):
    entity_id: str
    kind: EntityKind
    level: str
    name: str
    parent_id: str | None = None
    boundary_code: str | None = None  # HCM boundary code (D12); None when unmatched
    lat: float | None = None
    lon: float | None = None


class FieldValue(_Model):
    """Every number lives in this wrapper (D7): file value, engine value and user value are all kept."""

    submitted: Any = None
    computed: Any = None
    override: Any = None
    chosen: ValueChoice = ValueChoice.SUBMITTED
    lineage_id: str | None = None
    flags: list[str] = Field(default_factory=list)

    @property
    def effective(self) -> Any:
        return {
            ValueChoice.SUBMITTED: self.submitted,
            ValueChoice.COMPUTED: self.computed,
            ValueChoice.OVERRIDE: self.override,
        }[self.chosen]


class Assumption(_Model):
    key: str
    value: float | int | str
    unit: str | None = None
    source: str = "profile"  # profile | user | hcm_mdms | past_campaign
    note: str | None = None


class FormulaRule(_Model):
    output: str
    level: EntityKind
    expression: str
    source: str = "profile"


class Issue(_Model):
    issue_id: str
    layer: int
    rule: str
    severity: Severity
    message: str
    entity_id: str | None = None
    field: str | None = None
    evidence: dict[str, Any] = Field(default_factory=dict)
    suggested_fix: dict[str, Any] | None = None  # a ready-to-run command, see domain/commands.py
    status: IssueStatus = IssueStatus.OPEN
    decision_note: str | None = None
    decided_by: str | None = None
    dedupe_key: str | None = None  # same key => same finding; prevents re-raising decided issues


class Event(_Model):
    event_id: str = Field(default_factory=lambda: new_id("E"))
    at: str = Field(default_factory=now_iso)
    actor_type: ActorType = ActorType.SYSTEM
    actor_id: str = "system"
    command: str
    payload: dict[str, Any] = Field(default_factory=dict)
    before: Any = None
    after: Any = None
    reason: str | None = None


class BoundaryMatch(_Model):
    record_key: str  # health_area/village name path from the file
    level: str
    name_in_file: str
    status: MatchStatus
    boundary_code: str | None = None
    boundary_name: str | None = None
    score: float | None = None
    candidates: list[dict[str, Any]] = Field(default_factory=list)
