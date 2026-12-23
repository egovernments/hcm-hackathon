"""Tables, one class each. Names and columns follow docs/database.md exactly; the chapter is noted.

L0 (this layer): ``campaign_template``, ``microplan`` (Ch 1), ``issue`` (Ch 11), ``change_log`` (Ch 12).
Later layers add their own tables in their own migration.
"""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Any

from geoalchemy2 import Geometry
from sqlalchemy import ForeignKey, Index, Text, UniqueConstraint, func, text
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.adapters.db.base import Base, text_enum
from app.domain.actor import ActorType
from app.utils.ids import row_id


# ---------------------------------------------------------------- Ch 1
class CampaignTemplate(Base):
    """One version of a campaign template. Rows are never edited: a change is a new version."""

    __tablename__ = "campaign_template"
    __table_args__ = (UniqueConstraint("code", "version"),)

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("tpl"))
    code: Mapped[str] = mapped_column(Text)  # = profile_id in the JSON file
    version: Mapped[int]
    label: Mapped[str] = mapped_column(Text)
    definition: Mapped[dict[str, Any]]  # the whole template file
    definition_sha256: Mapped[str] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(default=True)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class MicroplanStatus(StrEnum):
    DRAFT = "draft"
    MAPPING_REVIEW = "mapping_review"
    ENGINE_RUNNING = "engine_running"
    ISSUE_REVIEW = "issue_review"
    FINAL = "final"


DEFAULT_REFERENCE_SOURCES = ["hcm_golden_set", "worldpop"]


class Microplan(Base):
    __tablename__ = "microplan"
    __table_args__ = (Index(None, "tenant_id", "created_by"),)

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("mp"))
    campaign_template_id: Mapped[str] = mapped_column(ForeignKey("campaign_template.id"))
    tenant_id: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    boundary_code: Mapped[str] = mapped_column(Text)
    boundary_type: Mapped[str] = mapped_column(Text)
    boundary_name: Mapped[str] = mapped_column(Text)  # display copy; HCM owns it
    status: Mapped[MicroplanStatus] = mapped_column(
        text_enum(MicroplanStatus, "status"), default=MicroplanStatus.DRAFT
    )
    level_map: Mapped[dict[str, Any] | None]  # our level -> HCM boundaryType (filled in L3, Ch 6)
    reference_sources: Mapped[list[str]] = mapped_column(
        ARRAY(Text),
        default=lambda: list(DEFAULT_REFERENCE_SOURCES),
        server_default=text("'{" + ",".join(DEFAULT_REFERENCE_SOURCES) + "}'"),
    )
    created_by: Mapped[str] = mapped_column(Text)  # HCM user id, never a name (D8)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())


# ---------------------------------------------------------------- Ch 11
class IssueType(StrEnum):
    PROBLEM = "problem"
    SOURCE_GAP = "source_gap"
    SUGGESTION = "suggestion"
    INFO = "info"


class IssueSeverity(StrEnum):
    BLOCKING = "blocking"  # must be decided before the plan can be final
    WARNING = "warning"
    INFO = "info"


class IssueStatus(StrEnum):
    OPEN = "open"
    ACCEPTED = "accepted"
    EDITED = "edited"
    REJECTED = "rejected"


class Issue(Base):
    __tablename__ = "issue"
    __table_args__ = (UniqueConstraint("microplan_id", "dedupe_key"),)

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("iss"))
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"))
    type: Mapped[IssueType] = mapped_column(text_enum(IssueType, "type"))
    severity: Mapped[IssueSeverity] = mapped_column(text_enum(IssueSeverity, "severity"))
    rule: Mapped[str] = mapped_column(Text)
    message: Mapped[str] = mapped_column(Text)
    # Points to location.id. The foreign key is added in L4, when the location table exists.
    location_id: Mapped[str | None] = mapped_column(Text)
    field: Mapped[str | None] = mapped_column(Text)
    evidence: Mapped[dict[str, Any]] = mapped_column(default=dict, server_default=text("'{}'::jsonb"))
    suggested_fix: Mapped[dict[str, Any] | None]  # a command that Accept runs
    map_point: Mapped[Any | None] = mapped_column(Geometry("POINT", srid=4326))
    status: Mapped[IssueStatus] = mapped_column(text_enum(IssueStatus, "status"), default=IssueStatus.OPEN)
    decision_note: Mapped[str | None] = mapped_column(Text)
    decided_by: Mapped[str | None] = mapped_column(Text)
    decided_at: Mapped[datetime | None]
    dedupe_key: Mapped[str] = mapped_column(Text)  # same key = same finding
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


# ---------------------------------------------------------------- Ch 12
class ChangeLog(Base):
    """Append-only: a database trigger refuses UPDATE (see the L0 migration)."""

    __tablename__ = "change_log"
    __table_args__ = (UniqueConstraint("microplan_id", "seq"),)

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("ev"))
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"))
    seq: Mapped[int]  # 1, 2, 3... within the plan
    at: Mapped[datetime] = mapped_column(server_default=func.now())
    actor_type: Mapped[ActorType] = mapped_column(text_enum(ActorType, "actor_type"))
    actor_id: Mapped[str] = mapped_column(Text)
    command: Mapped[str] = mapped_column(Text)
    target_table: Mapped[str] = mapped_column(Text)
    target_id: Mapped[str | None] = mapped_column(Text)
    field: Mapped[str | None] = mapped_column(Text)
    before: Mapped[Any | None] = mapped_column(JSONB(none_as_null=True))
    after: Mapped[Any | None] = mapped_column(JSONB(none_as_null=True))
    issue_id: Mapped[str | None] = mapped_column(ForeignKey("issue.id"))
    reason: Mapped[str | None] = mapped_column(Text)
    payload: Mapped[dict[str, Any]] = mapped_column(default=dict, server_default=text("'{}'::jsonb"))
