"""Tables, one class each. Names and columns follow docs/database.md exactly; the chapter is noted.

L0: ``campaign_template``, ``microplan`` (Ch 1), ``issue`` (Ch 11), ``change_log`` (Ch 12).
L1: ``uploaded_file``, ``file_sheet`` (Ch 2), ``sheet_row`` (Ch 3).
L2: ``column_mapping`` (Ch 4), ``value_mapping`` (Ch 5).
L3: ``boundary_match`` (Ch 6).
L4: ``location`` (Ch 7), ``location_value`` (Ch 8), ``plan_assumption`` (Ch 9).
L5: ``integrity_check``, ``microplan_output`` (Ch 13).
L6: ``reference_dataset``, ``reference_point``, ``reference_value`` (Ch 10).
L7: ``boundary_shape``, ``building`` (Ch 10).
L9: ``form_definition``, ``collection``, ``collection_area``, ``collection_answer`` (Ch 14).
Later layers add their own tables in their own migration.
"""

from __future__ import annotations

from datetime import date, datetime
from enum import StrEnum
from typing import Any

from geoalchemy2 import Geometry
from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    Computed,
    ForeignKey,
    Identity,
    Index,
    Numeric,
    Text,
    UniqueConstraint,
    func,
    text,
)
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


class MasterData(Base):
    """One version of the standard figures (Ch 9.10). Rows are never edited: a change is a new version."""

    __tablename__ = "master_data"
    __table_args__ = (UniqueConstraint("code", "version"),)

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("md"))
    code: Mapped[str] = mapped_column(Text)
    version: Mapped[int]
    label: Mapped[str] = mapped_column(Text)
    currency: Mapped[str] = mapped_column(Text)
    definition: Mapped[dict[str, Any]]  # the whole file
    definition_sha256: Mapped[str] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(default=True)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class MicroplanStatus(StrEnum):
    DRAFT = "draft"
    MAPPING_REVIEW = "mapping_review"
    ENGINE_RUNNING = "engine_running"
    ISSUE_REVIEW = "issue_review"
    FINAL = "final"


class DataSource(StrEnum):
    """Where the numbers of a plan come from. Chosen once, with the plan."""

    FILES = "files"  # the planner uploads them
    COLLECT = "collect"  # people in the field fill in a form (Ch 14)


class ReferenceSource(StrEnum):
    """An outside source the plan is compared with (Ch 10)."""

    GOLDEN_SET = "hcm_golden_set"
    WORLDPOP = "worldpop"
    BOUNDARY_SHAPES = "boundary_shapes"
    BUILDINGS = "google_open_buildings"  # the user switches it on


DEFAULT_REFERENCE_SOURCES = [ReferenceSource.GOLDEN_SET.value, ReferenceSource.WORLDPOP.value]


class Microplan(Base):
    __tablename__ = "microplan"
    __table_args__ = (Index(None, "tenant_id", "created_by"),)

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("mp"))
    campaign_template_id: Mapped[str] = mapped_column(ForeignKey("campaign_template.id"))
    # The standard figures it started from; empty for plans made before them (Ch 9.10).
    master_data_id: Mapped[str | None] = mapped_column(ForeignKey("master_data.id"))
    tenant_id: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    boundary_code: Mapped[str] = mapped_column(Text)
    boundary_type: Mapped[str] = mapped_column(Text)
    boundary_name: Mapped[str] = mapped_column(Text)  # display copy; HCM owns it
    status: Mapped[MicroplanStatus] = mapped_column(
        text_enum(MicroplanStatus, "status"), default=MicroplanStatus.DRAFT
    )
    data_source: Mapped[DataSource] = mapped_column(
        text_enum(DataSource, "data_source"), default=DataSource.FILES, server_default=text("'files'")
    )
    level_map: Mapped[dict[str, Any] | None]  # our level -> HCM boundaryType, set when places are matched
    reference_sources: Mapped[list[str]] = mapped_column(
        ARRAY(Text),
        default=lambda: list(DEFAULT_REFERENCE_SOURCES),
        server_default=text("'{" + ",".join(DEFAULT_REFERENCE_SOURCES) + "}'"),
    )
    created_by: Mapped[str] = mapped_column(Text)  # HCM user id, never a name (D8)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())


# ---------------------------------------------------------------- Ch 2
class FileType(StrEnum):
    CSV = "csv"
    XLSX = "xlsx"
    FORM = "form"  # an accepted answer (Ch 14), kept as JSON


class FileStatus(StrEnum):
    RECEIVED = "received"  # stored, not opened yet
    OPENED = "opened"
    FAILED = "failed"


class UploadedFile(Base):
    """One uploaded file. A corrected version is a new row that points to the old one."""

    __tablename__ = "uploaded_file"
    __table_args__ = (
        Index(None, "microplan_id", "sha256"),
        # A file has at most one corrected version; failed attempts don't count.
        Index(
            "uq_uploaded_file_replaces_file_id",
            "replaces_file_id",
            unique=True,
            postgresql_where=text("status = 'opened'"),
        ),
        CheckConstraint("(status = 'failed') = (error_message IS NOT NULL)", name="failed_has_reason"),
        CheckConstraint(
            "status = 'failed' OR (storage_path IS NOT NULL AND file_type IS NOT NULL)",
            name="usable_is_stored",
        ),
    )

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("uf"))
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"))
    original_name: Mapped[str] = mapped_column(Text)
    file_type: Mapped[FileType | None] = mapped_column(text_enum(FileType, "file_type"))  # empty: unsupported
    size_bytes: Mapped[int]
    sha256: Mapped[str] = mapped_column(Text)
    storage_path: Mapped[str | None] = mapped_column(Text)  # empty when failed: the bytes are not kept
    status: Mapped[FileStatus] = mapped_column(text_enum(FileStatus, "status"), default=FileStatus.RECEIVED)
    error_message: Mapped[str | None] = mapped_column(Text)
    replaces_file_id: Mapped[str | None] = mapped_column(ForeignKey("uploaded_file.id", ondelete="CASCADE"))
    uploaded_by: Mapped[str] = mapped_column(Text)  # HCM user id, never a name (D8)
    # The time of the insert, not of the transaction start (now()): two uploads at once wait for each
    # other, and this keeps them in the order they were saved.
    created_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())


class SheetStatus(StrEnum):
    PENDING = "pending"
    USED = "used"
    IGNORED = "ignored"


class FileSheet(Base):
    __tablename__ = "file_sheet"
    __table_args__ = (UniqueConstraint("uploaded_file_id", "sheet_index"),)

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("fs"))
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"), index=True)
    uploaded_file_id: Mapped[str] = mapped_column(ForeignKey("uploaded_file.id", ondelete="CASCADE"))
    sheet_name: Mapped[str] = mapped_column(Text)
    sheet_index: Mapped[int]  # 0 = first tab
    total_rows: Mapped[int]
    total_columns: Mapped[int]
    status: Mapped[SheetStatus] = mapped_column(text_enum(SheetStatus, "status"), default=SheetStatus.PENDING)
    ignore_reason: Mapped[str | None] = mapped_column(Text)
    header_row_number: Mapped[int | None]  # L2
    rows_kept: Mapped[int | None]  # L2
    rows_skipped: Mapped[int | None]  # L2; the header row counts as skipped
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


# ---------------------------------------------------------------- Ch 3
class RowStatus(StrEnum):
    PENDING = "pending"
    KEPT = "kept"
    SKIPPED = "skipped"


class SkipReason(StrEnum):
    ABOVE_HEADER = "above_header"
    HEADER = "header"
    EMPTY = "empty"
    SUBTOTAL = "subtotal"
    NO_SETTLEMENT_OR_POPULATION = "no_settlement_or_population"


class SheetRow(Base):
    """One row of a sheet. ``raw_cells`` is written on upload; L2 fills the rest.

    ``raw_cells`` never changes, with one exception: the cells of a ``personal_data`` column are removed.
    """

    __tablename__ = "sheet_row"
    __table_args__ = (UniqueConstraint("file_sheet_id", "row_number"),)

    id: Mapped[str] = mapped_column(Text, primary_key=True)  # sheet id + row number: "fs_...:5"
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"), index=True)
    file_sheet_id: Mapped[str] = mapped_column(ForeignKey("file_sheet.id", ondelete="CASCADE"))
    row_number: Mapped[int]  # as in Excel: the first row is 1
    raw_cells: Mapped[dict[str, Any]]  # non-empty cells by column letter, exactly as typed
    status: Mapped[RowStatus] = mapped_column(text_enum(RowStatus, "status"), default=RowStatus.PENDING)
    skip_reason: Mapped[SkipReason | None] = mapped_column(text_enum(SkipReason, "skip_reason"))
    clean_values: Mapped[dict[str, Any] | None]
    filled_down: Mapped[dict[str, Any] | None]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


# ---------------------------------------------------------------- Ch 4 and 5
class MappingMethod(StrEnum):
    """Who decided."""

    RULE = "rule"  # code alone: the AI was not available, or did not answer for this one
    AI = "ai"
    AI_AND_RULE = "ai_and_rule"  # both said the same, independently
    USER = "user"


# Decisions about a column that are not a template field (Ch 4.3).
NOT_NEEDED = "not_needed"  # the user knows what it is and does not want it
UNMAPPED = "unmapped"  # nothing fits
PERSONAL_DATA = "personal_data"  # details of people: its cells are removed (D8)
EXTRA_INFO = "extra_info"  # not used by the plan, but kept under a name of the user
NOT_A_FIELD = (NOT_NEEDED, UNMAPPED, PERSONAL_DATA, EXTRA_INFO)

_USER_DECISION_CHECKS = (
    ("method <> 'user' OR confirmed_by IS NOT NULL", "user_is_known"),
    ("is_confirmed OR confirmed_by IS NULL", "confirmed_by_needs_tick"),
    ("(confirmed_by IS NULL) = (confirmed_at IS NULL)", "confirmed_by_and_at"),
)


class ColumnMapping(Base):
    """What one column of a sheet means."""

    __tablename__ = "column_mapping"
    __table_args__ = (
        UniqueConstraint("file_sheet_id", "column_letter"),
        Index(
            "uq_column_mapping_one_column_per_field",
            "file_sheet_id",
            "field",
            unique=True,
            postgresql_where=text("field NOT IN ('not_needed', 'unmapped', 'personal_data', 'extra_info')"),
        ),
        CheckConstraint("(field = 'extra_info') = (extra_label IS NOT NULL)", name="extra_info_has_label"),
        *(CheckConstraint(rule, name=name) for rule, name in _USER_DECISION_CHECKS),
    )

    id: Mapped[str] = mapped_column(Text, primary_key=True)  # sheet id + column letter: "fs_...:C"
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"), index=True)
    file_sheet_id: Mapped[str] = mapped_column(ForeignKey("file_sheet.id", ondelete="CASCADE"))
    column_letter: Mapped[str] = mapped_column(Text)
    header_text: Mapped[str | None] = mapped_column(Text)  # empty: the column has cells but no header
    field: Mapped[str] = mapped_column(Text)  # the decision: a template field or one of NOT_A_FIELD
    extra_label: Mapped[str | None] = mapped_column(Text)  # only with "extra_info": its name in the plan
    ai_field: Mapped[str | None] = mapped_column(Text)  # empty: the AI did not answer
    ai_confidence: Mapped[float | None] = mapped_column(Numeric(4, 3, asdecimal=False))  # 0-1
    ai_reason: Mapped[str | None] = mapped_column(Text)
    rule_field: Mapped[str | None] = mapped_column(Text)
    rule_score: Mapped[float | None] = mapped_column(Numeric(4, 1, asdecimal=False))  # 0-100
    method: Mapped[MappingMethod] = mapped_column(text_enum(MappingMethod, "method"))
    is_confirmed: Mapped[bool]
    confirmed_by: Mapped[str | None] = mapped_column(Text)  # HCM user id; empty: ticked automatically
    confirmed_at: Mapped[datetime | None]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class ValueMapping(Base):
    """What one category value means, once for the whole plan."""

    __tablename__ = "value_mapping"
    __table_args__ = (
        UniqueConstraint("microplan_id", "field", "raw_value"),
        *(CheckConstraint(rule, name=name) for rule, name in _USER_DECISION_CHECKS),
    )

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("vm"))
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"))
    field: Mapped[str] = mapped_column(Text)
    raw_value: Mapped[str] = mapped_column(Text)  # lowercased, trimmed, spaces collapsed
    code: Mapped[str | None] = mapped_column(Text)  # the decision; empty: no allowed code fits
    ai_code: Mapped[str | None] = mapped_column(Text)
    ai_confidence: Mapped[float | None] = mapped_column(Numeric(4, 3, asdecimal=False))
    rule_code: Mapped[str | None] = mapped_column(Text)
    rule_score: Mapped[float | None] = mapped_column(Numeric(4, 1, asdecimal=False))
    method: Mapped[MappingMethod] = mapped_column(text_enum(MappingMethod, "method"))
    is_confirmed: Mapped[bool]
    confirmed_by: Mapped[str | None] = mapped_column(Text)
    confirmed_at: Mapped[datetime | None]
    row_count: Mapped[int]  # kept rows that use it, filled-down ones included; 0: no longer in use
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


# ---------------------------------------------------------------- Ch 6
class BoundaryMatchStatus(StrEnum):
    MATCHED = "matched"  # by code, without a person
    SUGGESTED = "suggested"  # the user picks one of the candidates
    UNMATCHED = "unmatched"  # nothing comes close
    USER_MATCHED = "user_matched"
    NEW_SETTLEMENT = "new_settlement"  # not in HCM yet; also used for a health area


class BoundaryMatch(Base):
    """Which HCM boundary one place name of the files is. One row per place in the plan."""

    __tablename__ = "boundary_match"
    __table_args__ = (
        # NULLS NOT DISTINCT: health areas have no parent and still may exist only once.
        UniqueConstraint(
            "microplan_id",
            "level",
            "parent_match_id",
            "name_in_file",
            name="uq_boundary_match_one_row_per_place",
            postgresql_nulls_not_distinct=True,
        ),
        CheckConstraint(
            "(status IN ('matched', 'user_matched')) = (boundary_code IS NOT NULL)", name="code_when_matched"
        ),
        CheckConstraint("(boundary_code IS NULL) = (boundary_name IS NULL)", name="code_and_name"),
        CheckConstraint("status <> 'user_matched' OR decided_by IS NOT NULL", name="user_is_known"),
        CheckConstraint(
            "decided_by IS NULL OR status IN ('user_matched', 'new_settlement')", name="decision_has_status"
        ),
        CheckConstraint("(decided_by IS NULL) = (decided_at IS NULL)", name="decided_by_and_at"),
    )

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("bm"))
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"))
    level: Mapped[str] = mapped_column(Text)  # comes from the column the name is in, never from the name
    name_in_file: Mapped[str] = mapped_column(Text)  # as in sheet_row.clean_values
    # The health area of a settlement. Empty for health areas, and for villages without one.
    parent_match_id: Mapped[str | None] = mapped_column(
        ForeignKey("boundary_match.id", ondelete="CASCADE"), index=True
    )
    status: Mapped[BoundaryMatchStatus] = mapped_column(text_enum(BoundaryMatchStatus, "status"))
    boundary_code: Mapped[str | None] = mapped_column(Text)
    boundary_name: Mapped[str | None] = mapped_column(Text)  # HCM's spelling, for display
    score: Mapped[float | None] = mapped_column(Numeric(4, 1, asdecimal=False))  # of the best candidate
    candidates: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)  # top 3, best first
    decided_by: Mapped[str | None] = mapped_column(Text)  # HCM user id; empty: the engine
    decided_at: Mapped[datetime | None]
    row_count: Mapped[int]  # kept rows with this place; 0: no longer in use
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


# ---------------------------------------------------------------- Ch 7
class LocationLevel(StrEnum):
    """Our fixed words. ``microplan.level_map`` says what HCM calls each of them."""

    DISTRICT = "district"  # the area of the plan, whatever HCM calls it
    HEALTH_AREA = "health_area"
    SITE = "site"
    SETTLEMENT = "settlement"


class PointSource(StrEnum):
    FILE = "file"
    HCM = "hcm"
    GOLDEN_SET = "golden_set"
    VILLAGE = "village"  # a site that uses the point of its village
    FACILITY = "facility"
    USER = "user"


class Location(Base):
    """One place of the plan. A rebuild keeps the id of a place it finds again."""

    __tablename__ = "location"
    __table_args__ = (
        Index(None, "microplan_id", "level"),
        CheckConstraint("(level = 'settlement') = (served_by_id IS NOT NULL)", name="settlement_has_site"),
        CheckConstraint("located_in_id IS NULL OR level = 'site'", name="only_sites_are_in_villages"),
        CheckConstraint("parent_id <> id", name="not_its_own_parent"),
        CheckConstraint("(point IS NULL) = (point_source IS NULL)", name="point_has_source"),
        CheckConstraint("added_by IS NULL OR sheet_row_id IS NULL", name="added_or_from_file"),
        CheckConstraint("moved_by IS NULL OR level = 'settlement'", name="only_villages_move"),
        CheckConstraint("NOT is_temporary OR level = 'site'", name="only_sites_are_temporary"),
    )

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("loc"))
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"))
    level: Mapped[LocationLevel] = mapped_column(text_enum(LocationLevel, "level"))
    name: Mapped[str] = mapped_column(Text)  # as written in the file
    parent_id: Mapped[str | None] = mapped_column(ForeignKey("location.id"), index=True)  # where is it?
    served_by_id: Mapped[str | None] = mapped_column(ForeignKey("location.id"), index=True)  # who delivers?
    # A site: the village it stands in.
    located_in_id: Mapped[str | None] = mapped_column(ForeignKey("location.id"), index=True)
    boundary_code: Mapped[str | None] = mapped_column(Text)  # empty: a site, or HCM does not know it
    boundary_match_id: Mapped[str | None] = mapped_column(ForeignKey("boundary_match.id"), index=True)
    sheet_row_id: Mapped[str | None] = mapped_column(ForeignKey("sheet_row.id"), index=True)
    point: Mapped[Any | None] = mapped_column(Geometry("POINT", srid=4326))
    point_source: Mapped[PointSource | None] = mapped_column(text_enum(PointSource, "point_source"))
    # A camp for this campaign, so it could stand elsewhere. False: a health centre, or nobody said.
    is_temporary: Mapped[bool] = mapped_column(default=False, server_default=text("false"))
    # HCM user ids. A rebuild follows the files, except for what a user added or moved.
    added_by: Mapped[str | None] = mapped_column(Text)  # empty: from a file
    moved_by: Mapped[str | None] = mapped_column(
        Text
    )  # chose served_by_id; empty: the file says who serves it
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


# ---------------------------------------------------------------- Ch 8
class Slot(StrEnum):
    """The versions of one number. ``chosen`` says which one counts."""

    FILE = "file"
    COMPUTED = "computed"
    USER = "user"


FINAL_VALUE = (
    "CASE chosen WHEN 'file' THEN file_value WHEN 'computed' THEN computed_value ELSE user_value END"
)


class LocationValue(Base):
    """One number (or code) of one place, with where it came from."""

    __tablename__ = "location_value"
    __table_args__ = (
        UniqueConstraint("location_id", "field"),
        CheckConstraint("(file_value IS NULL) = (source_row_id IS NULL)", name="file_value_has_row"),
        CheckConstraint("(source_row_id IS NULL) = (source_column IS NULL)", name="row_and_column"),
        CheckConstraint("chosen <> 'user' OR updated_by IS NOT NULL", name="user_is_known"),
    )

    id: Mapped[str] = mapped_column(Text, primary_key=True)  # location id + field: "loc_...:population"
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"), index=True)
    location_id: Mapped[str] = mapped_column(ForeignKey("location.id", ondelete="CASCADE"))
    field: Mapped[str] = mapped_column(Text)
    unit: Mapped[str | None] = mapped_column(Text)
    file_value: Mapped[Any | None] = mapped_column(JSONB(none_as_null=True))
    computed_value: Mapped[Any | None] = mapped_column(JSONB(none_as_null=True))
    user_value: Mapped[Any | None] = mapped_column(JSONB(none_as_null=True))
    chosen: Mapped[Slot] = mapped_column(text_enum(Slot, "chosen"))
    # Never empty: the slot that wins must have a value.
    final_value: Mapped[Any] = mapped_column(JSONB, Computed(FINAL_VALUE, persisted=True))
    source_row_id: Mapped[str | None] = mapped_column(ForeignKey("sheet_row.id"), index=True)
    source_column: Mapped[str | None] = mapped_column(Text)
    filled_down_from: Mapped[str | None] = mapped_column(Text)  # the cell above it was copied from
    formula: Mapped[str | None] = mapped_column(Text)
    flags: Mapped[list[str]] = mapped_column(ARRAY(Text), server_default=text("'{}'"))
    user_reason: Mapped[str | None] = mapped_column(Text)
    updated_by: Mapped[str | None] = mapped_column(Text)  # HCM user id; empty: the engine decides the winner
    updated_at: Mapped[datetime | None]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


# ---------------------------------------------------------------- Ch 9
class RateSource(StrEnum):
    TEMPLATE = "template"
    USER = "user"
    GOLDEN_SET = "golden_set_calibration"
    HCM_MDMS = "hcm_mdms"
    MASTER_DATA = "master_data"


class PlanAssumption(Base):
    """One rate of one plan, e.g. 5 people per household. The template only gives the first value."""

    __tablename__ = "plan_assumption"
    __table_args__ = (
        # NULLS NOT DISTINCT: one value for the whole plan, and one per place that differs.
        UniqueConstraint(
            "microplan_id",
            "key",
            "location_id",
            name="uq_plan_assumption_one_per_place",
            postgresql_nulls_not_distinct=True,
        ),
        CheckConstraint("value > 0 AND default_value > 0", name="positive"),
        CheckConstraint("(changed_by IS NULL) = (changed_at IS NULL)", name="changed_by_and_at"),
    )

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("pa"))
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"))
    key: Mapped[str] = mapped_column(Text)  # the name formulas use, or table.row.column
    category: Mapped[str] = mapped_column(Text)
    value: Mapped[float] = mapped_column(Numeric(asdecimal=False))
    unit: Mapped[str | None] = mapped_column(Text)
    default_value: Mapped[float] = mapped_column(Numeric(asdecimal=False))
    source: Mapped[RateSource] = mapped_column(text_enum(RateSource, "source"))
    # Empty: the whole plan. Set: only this place and everything in it.
    location_id: Mapped[str | None] = mapped_column(ForeignKey("location.id", ondelete="CASCADE"), index=True)
    note: Mapped[str | None] = mapped_column(Text)
    is_confirmed: Mapped[bool] = mapped_column(default=False)
    changed_by: Mapped[str | None] = mapped_column(Text)
    changed_at: Mapped[datetime | None]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class Scenario(Base):
    """A named set of figures to try, kept so the planner can compare and pick later (Ch 9.12).

    Only the figures are kept, never their results: those are worked out again whenever it is opened, so a
    scenario can't go stale. ``changes``: ``[{"key", "location_id", "value"}]``, as ``POST /try`` takes them.
    """

    __tablename__ = "scenario"
    __table_args__ = (
        UniqueConstraint("microplan_id", "name"),
        CheckConstraint("(applied_by IS NULL) = (applied_at IS NULL)", name="applied_who_and_when"),
    )

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("sc"))
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(Text)
    changes: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    created_by: Mapped[str] = mapped_column(Text)  # HCM user id
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())
    applied_by: Mapped[str | None] = mapped_column(Text)  # the last time its figures became the plan's
    applied_at: Mapped[datetime | None]


# ---------------------------------------------------------------- Ch 10
class ReferenceDataset(Base):
    """One outside source of one plan. Loading it again replaces it."""

    __tablename__ = "reference_dataset"
    __table_args__ = (UniqueConstraint("microplan_id", "source"),)

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("ds"))
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"))
    source: Mapped[ReferenceSource] = mapped_column(text_enum(ReferenceSource, "source"))
    label: Mapped[str] = mapped_column(Text)
    data_year: Mapped[int]
    record_count: Mapped[int]  # households, or grid squares with people
    # Rows of the file that were not used, by reason.
    skipped: Mapped[dict[str, Any]] = mapped_column(default=dict, server_default=text("'{}'::jsonb"))
    sha256: Mapped[str] = mapped_column(Text)  # of the file it came from; a household file is not kept
    licence: Mapped[str | None] = mapped_column(Text)
    loaded_by: Mapped[str] = mapped_column(Text)  # HCM user id, or the engine
    loaded_at: Mapped[datetime] = mapped_column(server_default=func.now())


class ReferencePoint(Base):
    """One registered household: how many people, where. Nothing that says who they are (D8)."""

    __tablename__ = "reference_point"
    __table_args__ = (CheckConstraint("people > 0", name="has_people"),)

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    reference_dataset_id: Mapped[str] = mapped_column(
        ForeignKey("reference_dataset.id", ondelete="CASCADE"), index=True
    )
    boundary_code: Mapped[str] = mapped_column(Text)  # where HCM registered it
    people: Mapped[int]
    point: Mapped[Any | None] = mapped_column(
        Geometry("POINT", srid=4326, spatial_index=False)
    )  # rounded to about 100 m


class ReferenceValue(Base):
    """One source's number for one HCM boundary, next to ours."""

    __tablename__ = "reference_value"
    __table_args__ = (UniqueConstraint("reference_dataset_id", "boundary_code", "field"),)

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("rv"))
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"), index=True)
    reference_dataset_id: Mapped[str] = mapped_column(ForeignKey("reference_dataset.id", ondelete="CASCADE"))
    boundary_code: Mapped[str] = mapped_column(Text)
    boundary_name: Mapped[str] = mapped_column(Text)
    parent_code: Mapped[str | None] = mapped_column(Text)  # a village: its health area
    # The same place in the plan. Empty: the plan does not have it.
    location_id: Mapped[str | None] = mapped_column(
        ForeignKey("location.id", ondelete="SET NULL"), index=True
    )
    field: Mapped[str] = mapped_column(Text)
    value: Mapped[float] = mapped_column(Numeric(asdecimal=False))
    method: Mapped[str] = mapped_column(Text)
    detail: Mapped[dict[str, Any]] = mapped_column(default=dict, server_default=text("'{}'::jsonb"))
    gap_percent: Mapped[float | None] = mapped_column(Numeric(asdecimal=False))  # (value - ours) / ours
    # The middle of its households.
    point: Mapped[Any | None] = mapped_column(Geometry("POINT", srid=4326, spatial_index=False))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class BoundaryShape(Base):
    """The outline of one HCM boundary, from a file: HCM itself usually has none."""

    __tablename__ = "boundary_shape"
    __table_args__ = (
        UniqueConstraint("reference_dataset_id", "boundary_code"),
        CheckConstraint("(path IS NULL) = (boundary_type IS NULL)", name="type_when_in_plan"),
    )

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("bs"))
    reference_dataset_id: Mapped[str] = mapped_column(ForeignKey("reference_dataset.id", ondelete="CASCADE"))
    boundary_code: Mapped[str] = mapped_column(Text)
    boundary_name: Mapped[str] = mapped_column(Text)  # HCM's name; outside the plan: the code
    boundary_type: Mapped[str | None] = mapped_column(Text)
    # HCM boundary type -> code, from the area of the plan down to this one. Empty: outside the plan.
    path: Mapped[dict[str, Any] | None]
    shape: Mapped[Any] = mapped_column(Geometry("MULTIPOLYGON", srid=4326))


class BuildingStatus(StrEnum):
    """What a building means for the plan. Every building has exactly one."""

    COVERED = "covered"  # in a village of the plan, with its site in reach
    TOO_FAR = "too_far"  # in a village of the plan, but its site is out of reach
    SITE_UNKNOWN = "site_unknown"  # in a village of the plan; nobody has said where its site is
    NOT_IN_PLAN = "not_in_plan"  # in a village that HCM has and the plan does not
    OUTSIDE_PLAN = "outside_plan"  # in a boundary that is not of this plan
    GAP = "gap"  # nobody's
    OWNER_UNKNOWN = "owner_unknown"  # nobody's, but too few villages have a position to call it a gap


class Building(Base):
    """One roof in the area of the plan. No people, no names."""

    __tablename__ = "building"

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    reference_dataset_id: Mapped[str] = mapped_column(
        ForeignKey("reference_dataset.id", ondelete="CASCADE"), index=True
    )
    point: Mapped[Any] = mapped_column(Geometry("POINT", srid=4326))
    area_m2: Mapped[float] = mapped_column(Numeric(asdecimal=False))
    # 0-1; empty: the maker of the data does not say (Microsoft)
    confidence: Mapped[float | None] = mapped_column(Numeric(4, 3, asdecimal=False))
    shape_code: Mapped[str | None] = mapped_column(Text)  # the boundary whose outline it is in, if any
    # Worked out again after every change to the plan.
    status: Mapped[BuildingStatus] = mapped_column(text_enum(BuildingStatus, "status"))
    location_id: Mapped[str | None] = mapped_column(  # its village, if the plan has it
        ForeignKey("location.id", ondelete="SET NULL"), index=True
    )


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
    __table_args__ = (
        UniqueConstraint("microplan_id", "dedupe_key"),
        CheckConstraint("(asked_team_by IS NULL) = (asked_team_at IS NULL)", name="asked_team_who_and_when"),
    )

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("iss"))
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"))
    type: Mapped[IssueType] = mapped_column(text_enum(IssueType, "type"))
    severity: Mapped[IssueSeverity] = mapped_column(text_enum(IssueSeverity, "severity"))
    rule: Mapped[str] = mapped_column(Text)
    message: Mapped[str] = mapped_column(Text)
    # The place it is about, if it is about one. Empty again when a rebuild removes that place.
    location_id: Mapped[str | None] = mapped_column(
        ForeignKey("location.id", ondelete="SET NULL"), index=True
    )
    field: Mapped[str | None] = mapped_column(Text)
    evidence: Mapped[dict[str, Any]] = mapped_column(default=dict, server_default=text("'{}'::jsonb"))
    suggested_fix: Mapped[dict[str, Any] | None]  # a command that Accept runs
    map_point: Mapped[Any | None] = mapped_column(Geometry("POINT", srid=4326))
    status: Mapped[IssueStatus] = mapped_column(text_enum(IssueStatus, "status"), default=IssueStatus.OPEN)
    decision_note: Mapped[str | None] = mapped_column(Text)
    decided_by: Mapped[str | None] = mapped_column(Text)
    decided_at: Mapped[datetime | None]
    # Somebody on the ground is asked about it. Next to the decision: the plan can go on meanwhile.
    asked_team_by: Mapped[str | None] = mapped_column(Text)
    asked_team_at: Mapped[datetime | None]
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


# ---------------------------------------------------------------- Ch 13
class IntegrityCheck(Base):
    """The result of one check in one run. Runs are kept, also the ones that failed."""

    __tablename__ = "integrity_check"
    __table_args__ = (UniqueConstraint("microplan_id", "run", "check_name"),)

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("ic"))
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"))
    run: Mapped[int]  # 1, 2, 3... within the plan
    check_name: Mapped[str] = mapped_column(Text)
    is_hard: Mapped[bool]  # a failure keeps the plan from becoming final
    passed: Mapped[bool]
    expected: Mapped[Any | None] = mapped_column(JSONB(none_as_null=True))
    actual: Mapped[Any | None] = mapped_column(JSONB(none_as_null=True))
    failures: Mapped[list[Any]] = mapped_column(JSONB, default=list, server_default=text("'[]'::jsonb"))
    change_log_seq: Mapped[int]  # the last change that was included
    ran_at: Mapped[datetime] = mapped_column(server_default=func.now())


class OutputFormat(StrEnum):
    PACKAGE_JSON = "package_json"
    XLSX = "xlsx"
    HCM_EXPORT = "hcm_export"  # not used: HCM's file has personal data and is never stored (Ch 13.3)


class MicroplanOutput(Base):
    """One file of a final plan. Written together with the status, so a final plan always has its files."""

    __tablename__ = "microplan_output"
    __table_args__ = (UniqueConstraint("microplan_id", "version", "format"),)

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("out"))
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"))
    version: Mapped[int]  # one higher each time the plan is made final
    format: Mapped[OutputFormat] = mapped_column(text_enum(OutputFormat, "format"))
    integrity_run: Mapped[int]
    change_log_seq: Mapped[int]  # the state of the plan it was made from
    quality_score: Mapped[float] = mapped_column(Numeric(asdecimal=False))
    file_path: Mapped[str] = mapped_column(Text)  # a key of the file store
    sha256: Mapped[str] = mapped_column(Text)
    created_by: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


# ---------------------------------------------------------------- Ch 14
class FormDefinition(Base):
    """One version of the form of a plan: what is asked, and the JSON Schema an answer must follow."""

    __tablename__ = "form_definition"
    __table_args__ = (
        UniqueConstraint("microplan_id", "version"),
        Index(
            "uq_form_definition_one_active",
            "microplan_id",
            unique=True,
            postgresql_where=text("is_active"),
        ),
        CheckConstraint("(finished_by IS NULL) = (finished_at IS NULL)", name="finished_by_and_at"),
    )

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("fd"))
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"))
    version: Mapped[int]
    based_on: Mapped[str] = mapped_column(Text)  # code of a form of the campaign template
    layout: Mapped[dict[str, Any]]  # the questions in order, with their labels
    answer_schema: Mapped[dict[str, Any]]  # made from the layout, never typed by anyone
    is_active: Mapped[bool] = mapped_column(default=True)
    created_by: Mapped[str] = mapped_column(Text)
    finished_by: Mapped[str | None] = mapped_column(Text)
    finished_at: Mapped[datetime | None]  # set: it can't change any more
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class Collection(Base):
    """The round of questions of one plan."""

    __tablename__ = "collection"
    __table_args__ = (UniqueConstraint("microplan_id"), UniqueConstraint("code"))

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("co"))
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"))
    code: Mapped[str] = mapped_column(Text)  # short, to talk about it: "KIM-7F3A"
    deadline: Mapped[date | None]
    message: Mapped[str | None] = mapped_column(Text)  # of the planner, shown above the form
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class PersonSource(StrEnum):
    """How we know who answers for a health area."""

    HCM = "hcm"  # HCM's staff for this health area
    LAST_PLAN = "last_plan"  # answered for it in an earlier plan
    PLANNER = "planner"  # typed, or from a list


class CollectionArea(Base):
    """One health area and the person who answers for it."""

    __tablename__ = "collection_area"
    __table_args__ = (
        UniqueConstraint("collection_id", "boundary_code"),
        CheckConstraint("not_mine_note IS NULL OR not_mine_at IS NOT NULL", name="note_needs_not_mine"),
        CheckConstraint("(person_name IS NULL) = (person_source IS NULL)", name="person_has_source"),
        CheckConstraint("person_hcm_id IS NULL OR person_source = 'hcm'", name="hcm_id_needs_hcm"),
    )

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("ca"))
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"), index=True)
    collection_id: Mapped[str] = mapped_column(ForeignKey("collection.id", ondelete="CASCADE"))
    boundary_code: Mapped[str] = mapped_column(Text)
    boundary_name: Mapped[str] = mapped_column(Text)  # display copy; HCM owns it
    person_name: Mapped[str | None] = mapped_column(Text)  # the one name we store, for the planner (D8)
    person_source: Mapped[PersonSource | None] = mapped_column(text_enum(PersonSource, "person_source"))
    person_hcm_id: Mapped[str | None] = mapped_column(Text)  # the HCM user, if that is where the name is from
    link_number: Mapped[int] = mapped_column(default=1, server_default=text("1"))  # one more: old link dead
    link_is_on: Mapped[bool] = mapped_column(default=True, server_default=text("true"))
    opened_at: Mapped[datetime | None]  # of the link that counts now
    not_mine_at: Mapped[datetime | None]
    not_mine_note: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class AnswerDecision(StrEnum):
    ACCEPTED = "accepted"
    SENT_BACK = "sent_back"


class CollectionAnswer(Base):
    """What one health area answered. Sent back: the next try is a new row, this one stays as it was."""

    __tablename__ = "collection_answer"
    __table_args__ = (
        UniqueConstraint("collection_area_id", "round"),
        CheckConstraint("decision IS NULL OR submitted_at IS NOT NULL", name="decided_after_submit"),
        CheckConstraint(
            "(decision IS NULL) = (decided_by IS NULL) AND (decided_by IS NULL) = (decided_at IS NULL)",
            name="decision_by_and_at",
        ),
        CheckConstraint("decision <> 'sent_back' OR comment IS NOT NULL", name="sent_back_says_why"),
    )

    id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: row_id("an"))
    microplan_id: Mapped[str] = mapped_column(ForeignKey("microplan.id", ondelete="CASCADE"), index=True)
    collection_area_id: Mapped[str] = mapped_column(ForeignKey("collection_area.id", ondelete="CASCADE"))
    form_definition_id: Mapped[str] = mapped_column(
        ForeignKey("form_definition.id", ondelete="CASCADE"), index=True
    )
    round: Mapped[int]  # 1, and one more each time it is sent back
    answers: Mapped[dict[str, Any]]
    save_number: Mapped[int] = mapped_column(
        default=1
    )  # an older copy of the page can't overwrite a newer one
    saved_at: Mapped[datetime] = mapped_column(server_default=func.now())
    submitted_at: Mapped[datetime | None]
    decision: Mapped[AnswerDecision | None] = mapped_column(text_enum(AnswerDecision, "decision"))
    comment: Mapped[str | None] = mapped_column(Text)  # of the planner, for the person in the field
    decided_by: Mapped[str | None] = mapped_column(Text)  # HCM user id
    decided_at: Mapped[datetime | None]
    # The file it became in the plan (Ch 2). Empty: not in the plan yet.
    uploaded_file_id: Mapped[str | None] = mapped_column(
        ForeignKey("uploaded_file.id", ondelete="SET NULL"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
