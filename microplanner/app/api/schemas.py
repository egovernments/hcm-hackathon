"""Request and response bodies. Field names match the table columns in docs/database.md."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal, Self

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictFloat,
    StrictInt,
    StrictStr,
    computed_field,
    model_validator,
)

from app.adapters.db.models import DataSource, Slot
from app.services.boundary_matching.queries import PlacesView, PlaceView
from app.services.export.hcm_export import HcmExport
from app.services.export.hcm_targets import PlanVillage
from app.services.issues.commands import Decision
from app.services.issues.guide import Step, find_out, step_of
from app.services.mapping.queries import MappingView, SheetMappingView
from app.services.planning.last_places import EarlierPlace
from app.services.planning.queries import PlaceDetail, PlaceRow, RateRow
from app.services.planning.rates import RateChange
from app.services.upload.queries import FileView

# Limits for untrusted input. Codes and ids are short tokens; free text is bounded.
CODE_PATTERN = r"^[A-Za-z0-9_.:-]+$"
QUESTION_MAX = 500
CODE_MAX = 64
NAME_MAX = 200
NOTE_MAX = 1000
LABEL_MAX = 60
MAX_ASKED = 500
PREVIEW_REASON = "Preview: nothing is stored"  # a preview needs no reason of the user
Id = Annotated[str, Field(max_length=CODE_MAX, pattern=CODE_PATTERN)]
Name = Annotated[str, Field(min_length=1, max_length=NAME_MAX)]
Reason = Annotated[str, Field(min_length=1, max_length=NOTE_MAX)]
Latitude = Annotated[float, Field(ge=-90, le=90)]
Longitude = Annotated[float, Field(ge=-180, le=180)]


class _FromRow(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class TemplateOut(_FromRow):
    id: str
    code: str
    version: int
    label: str


class FigureTableOut(BaseModel):
    category: str
    columns: list[str]
    rows: dict[str, list[float]]
    units: dict[str, str]
    roads: dict[str, list[str]]


class FigureOut(BaseModel):
    key: str
    value: float
    category: str
    unit: str | None
    note: str | None


class MasterDataOut(BaseModel):
    """One version of the standard figures (Ch 9.10). ``money`` as a unit means ``currency``."""

    id: str
    code: str
    version: int
    label: str
    currency: str
    note: str | None
    is_active: bool
    tables: dict[str, FigureTableOut]
    rates: list[FigureOut]


class CreateMicroplan(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=NAME_MAX, examples=["LLIN 2026 - Test District"])
    campaign_template_id: str = Field(
        max_length=CODE_MAX, pattern=CODE_PATTERN, examples=["tpl_3f9a1c2b7d4e"]
    )
    boundary_code: str = Field(max_length=CODE_MAX, pattern=CODE_PATTERN, examples=["TST_DIST"])
    # Empty: the only master data offered, if there is one.
    master_data_id: str | None = Field(
        default=None, max_length=CODE_MAX, pattern=CODE_PATTERN, examples=["md_3f9a1c2b7d4e"]
    )
    data_source: DataSource = DataSource.FILES


class MicroplanOut(_FromRow):
    id: str
    campaign_template_id: str
    master_data_id: str | None
    tenant_id: str
    name: str
    boundary_code: str
    boundary_type: str
    boundary_name: str
    status: str
    data_source: str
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
    asked_team_by: str | None
    asked_team_at: datetime | None
    dedupe_key: str
    created_at: datetime

    @computed_field
    def step(self) -> Step:
        """Where the user answers it: at the desk, or after a look on the ground."""
        return step_of(self.rule)

    @computed_field
    def find_out(self) -> str:
        """The question for the field team."""
        return find_out(self.rule)


class EditFix(BaseModel):
    """Only what the fix of this issue has: a number has a ``value``, a new village the other ones."""

    model_config = ConfigDict(extra="forbid")
    value: StrictInt | StrictFloat | StrictStr | None = None
    name: Name | None = None
    served_by_id: Id | None = None
    population: StrictInt | None = None
    latitude: Latitude | None = None
    longitude: Longitude | None = None


class DecideIssue(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # "accepted" also runs the suggested fix, "edited" runs it with the values in ``edit``.
    decision: Decision
    note: str | None = Field(default=None, max_length=NOTE_MAX)
    edit: EditFix | None = Field(default=None, examples=[{"value": 1000}])
    ask_team: bool = False  # this is the answer for now: the field team checks it

    def own_values(self) -> dict[str, Any]:
        return self.edit.model_dump(exclude_none=True) if self.edit else {}


class DecideAll(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rule: str = Field(min_length=1, max_length=CODE_MAX, pattern=CODE_PATTERN, examples=["last_site_place"])
    decision: Literal["accepted", "rejected"]  # own values need an own look
    note: str | None = Field(default=None, max_length=NOTE_MAX)


class DecidedOut(BaseModel):
    decided: int


class AskTeam(BaseModel):
    model_config = ConfigDict(extra="forbid")
    issue_ids: list[Id] = Field(min_length=1, max_length=MAX_ASKED)


class AskedOut(BaseModel):
    asked: int  # not counting the ones the team had already


class SheetOut(_FromRow):
    id: str
    sheet_name: str
    sheet_index: int
    total_rows: int
    total_columns: int
    status: str
    ignore_reason: str | None
    header_row_number: int | None
    rows_kept: int | None
    rows_skipped: int | None


class FileOut(_FromRow):
    """``storage_path`` is left out on purpose: where the bytes live is the server's business."""

    id: str
    original_name: str
    file_type: str | None
    size_bytes: int
    sha256: str
    status: str
    error_message: str | None
    replaces_file_id: str | None
    uploaded_by: str
    created_at: datetime
    duplicate_of_file_id: str | None = None
    replaced_by_file_id: str | None = None
    sheets: list[SheetOut] = []

    @classmethod
    def from_view(cls, view: FileView) -> Self:
        return cls.model_validate(view.file).model_copy(
            update={
                "duplicate_of_file_id": view.duplicate_of_file_id,
                "replaced_by_file_id": view.replaced_by_file_id,
                "sheets": [SheetOut.model_validate(s) for s in view.sheets],
            }
        )


class SheetRowOut(_FromRow):
    id: str
    row_number: int
    raw_cells: dict[str, Any]  # without personal data: see the route
    status: str
    skip_reason: str | None
    clean_values: dict[str, Any] | None
    filled_down: dict[str, str] | None


class RowsOut(BaseModel):
    file_sheet_id: str
    total_rows: int
    rows: list[SheetRowOut]
    next_after: int | None  # None: this was the last page


# ---------------------------------------------------------------- mapping (Ch 4 and 5)
class MapSheet(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Empty: the tool looks for the header itself.
    header_row_number: int | None = Field(default=None, ge=1, le=2**31 - 1)


class SetColumn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # A template field, "not_needed", "unmapped", "personal_data" or "extra_info". The same again: tick it.
    field: str = Field(max_length=CODE_MAX, pattern=CODE_PATTERN, examples=["population"])
    # Only with "extra_info": the name to keep the column under. Empty: its header.
    label: str | None = Field(default=None, max_length=LABEL_MAX, examples=["Storage"])


class SetValue(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Required, so that null ("no allowed code fits") is always said on purpose.
    code: str | None = Field(max_length=CODE_MAX, pattern=CODE_PATTERN, examples=["motorbike"])


class IgnoreSheet(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: str | None = Field(default=None, max_length=NAME_MAX, examples=["Only totals"])


class ColumnMappingOut(_FromRow):
    column_letter: str
    header_text: str | None
    field: str
    extra_label: str | None  # only with "extra_info"
    ai_field: str | None
    ai_confidence: float | None
    ai_reason: str | None
    rule_field: str | None
    rule_score: float | None
    method: str
    is_confirmed: bool
    confirmed_by: str | None
    confirmed_at: datetime | None


class ValueMappingOut(_FromRow):
    id: str
    field: str
    raw_value: str
    code: str | None
    ai_code: str | None
    ai_confidence: float | None
    rule_code: str | None
    rule_score: float | None
    method: str
    is_confirmed: bool
    confirmed_by: str | None
    confirmed_at: datetime | None
    row_count: int


class SheetMappingOut(SheetOut):
    uploaded_file_id: str
    columns: list[ColumnMappingOut] = []
    missing_required: list[str] = []
    competing_columns: dict[str, list[str]] = {}  # field -> letters of the columns that seem to mean it
    open_points: list[str] = []  # empty on a pending sheet: it can be confirmed

    @classmethod
    def from_view(cls, view: SheetMappingView) -> Self:
        return cls.model_validate(view.sheet).model_copy(
            update={
                "columns": [ColumnMappingOut.model_validate(c) for c in view.columns],
                "missing_required": view.missing_required,
                "competing_columns": view.competing_columns,
                "open_points": view.open_points,
            }
        )


class FieldOut(BaseModel):
    field: str
    description: str
    type: str
    codes: list[str]  # only for category fields


class MappingOut(BaseModel):
    ready: bool  # at least one sheet is in use and none is waiting
    sheets: list[SheetMappingOut]
    values: list[ValueMappingOut]
    fields: list[FieldOut]

    @classmethod
    def from_view(cls, view: MappingView) -> Self:
        return cls(
            ready=view.ready,
            sheets=[SheetMappingOut.from_view(s) for s in view.sheets],
            values=[ValueMappingOut.model_validate(v) for v in view.values],
            fields=[
                FieldOut(field=key, description=c.description, type=c.type, codes=c.values)
                for key, c in view.fields.items()
            ],
        )


# ---------------------------------------------------------------- HCM boundaries (Ch 6)
class MatchPlaces(BaseModel):
    """Which HCM boundary type each level is. Empty: the tool finds out."""

    model_config = ConfigDict(extra="forbid")
    health_area: str | None = Field(default=None, min_length=1, max_length=NAME_MAX, examples=["PHC"])
    settlement: str | None = Field(default=None, min_length=1, max_length=NAME_MAX, examples=["Village"])

    def wanted(self) -> dict[str, str]:
        return self.model_dump(exclude_none=True)


class ResolvePlace(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Required, so that null ("HCM does not have this place") is always said on purpose.
    boundary_code: str | None = Field(max_length=NAME_MAX, examples=["TST_B_V2"])
    note: str | None = Field(default=None, max_length=NOTE_MAX, examples=["New village, not in HCM yet"])


class AreaFound(BaseModel):
    code: str  # for POST /microplans
    name: str
    boundary_type: str
    path: list[str]  # names above it, from the top down: ["Country", "Province"]
    has_places: bool  # false: HCM has nothing below it, so a plan can't be made for it


class BoundaryFound(BaseModel):
    code: str
    name: str
    boundary_type: str
    under: str | None  # name of the boundary above it


class CandidateOut(BaseModel):
    code: str
    name: str
    score: float
    under: str | None
    # Why it was not matched automatically although it looks alike: other number, kind of place or words.
    differs: Literal["number", "kind", "words"] | None = None


class PlaceOut(_FromRow):
    id: str
    level: str
    name_in_file: str
    parent_match_id: str | None
    parent_name: str | None = None  # the health area, as written in the file
    status: str
    boundary_code: str | None
    boundary_name: str | None
    score: float | None
    candidates: list[CandidateOut]
    decided_by: str | None
    decided_at: datetime | None
    row_count: int

    @classmethod
    def from_view(cls, view: PlaceView) -> Self:
        return cls.model_validate(view.match).model_copy(update={"parent_name": view.parent_name})


class PlacesOut(BaseModel):
    ready: bool  # every place of the files is matched or marked as not in HCM
    needs_matching: bool  # the files or their mapping changed since the last matching: run it (again)
    level_map: dict[str, str] | None
    counts: dict[str, int]  # by status, over all pages
    total: int
    places: list[PlaceOut]

    @classmethod
    def from_view(cls, view: PlacesView) -> Self:
        return cls(
            ready=view.ready,
            needs_matching=view.needs_matching,
            level_map=view.level_map,
            counts=view.counts,
            total=view.total,
            places=[PlaceOut.from_view(p) for p in view.places],
        )


# ---------------------------------------------------------------- the plan (Ch 7 to 9)
class TotalOut(_FromRow):
    field: str
    label: str
    unit: str | None
    value: float


class AreaTotalsOut(_FromRow):
    location_id: str
    name: str
    boundary_code: str | None
    values: dict[str, float]


class FirstPlanOut(_FromRow):
    places: dict[str, int]
    totals: dict[str, float]  # by field


class PlanOut(_FromRow):
    status: str
    is_current: bool
    places: dict[str, int]  # by level
    totals: list[TotalOut]
    areas: list[AreaTotalsOut]
    first: FirstPlanOut | None  # as the files gave it, before anybody changed it


class ActionOut(_FromRow):
    command: str
    location_id: str | None  # empty: a rate of the whole plan
    place: str | None
    field: str | None
    before: Any  # for a village that moved: the names of the two sites
    after: Any


class NumberChangeOut(_FromRow):
    location_id: str
    place: str
    level: str
    field: str
    before: Any
    after: Any


class StoryEntryOut(_FromRow):
    """A decision about an issue, or a change by hand (``issue_id`` empty), and what came of it."""

    seq: int
    at: datetime
    issue_id: str | None
    rule: str | None
    question: str | None
    decision: str | None
    reason: str | None
    actions: list[ActionOut]  # empty: nothing was changed
    numbers: list[NumberChangeOut]  # the first of them, only what the plan shows
    numbers_changed: int
    can_undo: bool


class TotalChangeOut(_FromRow):
    field: str
    label: str
    unit: str | None
    before: float
    after: float


class PreviewOut(_FromRow):
    totals: list[TotalChangeOut]
    entry: StoryEntryOut
    closes: list[str]  # ids of other issues that this answers too
    opens: list[str]  # what the plan would ask next, in words


class NumberOut(_FromRow):
    """The version that counts."""

    final_value: Any
    unit: str | None
    chosen: str
    flags: list[str]


class LocationOut(_FromRow):
    id: str
    level: str
    name: str
    parent_id: str | None
    parent_name: str | None = None
    served_by_id: str | None
    site_name: str | None = None
    boundary_code: str | None  # empty: a site, or HCM does not have it
    added_by: str | None  # the user who added it; empty: from a file
    moved_by: str | None  # the user who chose its site; empty: the file says so
    latitude: float | None = None
    longitude: float | None = None
    point_source: str | None
    located_in_id: str | None  # a site: the village it stands in
    is_temporary: bool  # a site: a camp for this campaign, not a health centre
    numbers: dict[str, NumberOut] = {}
    extras: dict[str, Any] = {}  # columns of the files the user keeps; the plan does not use them

    @staticmethod
    def _joined(row: PlaceRow) -> dict[str, Any]:
        return {
            "parent_name": row.parent_name,
            "site_name": row.site_name,
            "latitude": row.latitude,
            "longitude": row.longitude,
            "extras": row.extras,
        }

    @classmethod
    def from_row(cls, row: PlaceRow) -> Self:
        numbers = {v.field: NumberOut.model_validate(v) for v in row.values}
        return cls.model_validate(row.place).model_copy(update=cls._joined(row) | {"numbers": numbers})


class CellOut(_FromRow):
    file: str
    sheet: str
    cell: str
    text: Any


class NumberDetailOut(NumberOut):
    file_value: Any
    computed_value: Any
    user_value: Any
    formula: str | None
    filled_down_from: str | None  # the cell above it, if the file left this one empty
    user_reason: str | None
    updated_by: str | None
    updated_at: datetime | None
    source: CellOut | None = None


class LocationDetailOut(LocationOut):
    numbers: dict[str, NumberDetailOut] = {}  # type: ignore[assignment]

    @classmethod
    def from_detail(cls, detail: PlaceDetail) -> Self:
        numbers = {}
        for v in detail.row.values:
            cell = detail.cells.get(v.field)
            source = CellOut.model_validate(cell) if cell else None
            numbers[v.field] = NumberDetailOut.model_validate(v).model_copy(update={"source": source})
        update = cls._joined(detail.row) | {"numbers": numbers}
        return cls.model_validate(detail.row.place).model_copy(update=update)


class _AddPlace(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Name
    health_area_id: Id
    latitude: Latitude | None = None
    longitude: Longitude | None = None
    reason: Reason


class AddSite(_AddPlace):
    name: Name = Field(examples=["Site Alpha 2"])
    located_in_id: Id | None = None  # the village it stands in, instead of latitude and longitude
    is_temporary: bool = False  # a camp for this campaign
    reason: Reason = Field(examples=["Dembe is too far from Site Alpha 1"])


class AddSettlement(_AddPlace):
    name: Name = Field(examples=["Tikem Sud"])
    served_by_id: Id
    population: StrictInt = Field(examples=[470])
    boundary_code: Id | None = Field(default=None, examples=["TST_B_V3"])  # empty: HCM does not have it
    reason: Reason = Field(examples=["Covered last campaign, missing in the file"])


class MoveSettlement(BaseModel):
    model_config = ConfigDict(extra="forbid")
    served_by_id: Id
    reason: Reason = Field(examples=["Closer to this site"])


class PreviewMove(MoveSettlement):
    """As :class:`MoveSettlement`; the reason may be left out, nothing is stored."""

    reason: Reason = PREVIEW_REASON


class EarlierPlaceOut(BaseModel):
    """A facility of HCM from an earlier campaign."""

    code: str
    name: str
    type: str | None
    is_permanent: bool
    health_area: str | None
    boundary_code: str
    village: str | None
    latitude: float | None  # empty: only the village is known
    longitude: float | None

    @classmethod
    def from_place(cls, place: EarlierPlace) -> Self:
        latitude, longitude = place.point or (None, None)
        return cls(
            code=place.facility.code,
            name=place.facility.name,
            type=place.facility.kind,
            is_permanent=place.facility.is_permanent,
            health_area=place.area.name if place.area else None,
            boundary_code=place.facility.boundary_code,
            village=place.village.name if place.village else None,
            latitude=latitude,
            longitude=longitude,
        )


class SetPosition(BaseModel):
    """A site: ``located_in_id`` or a pin. A village: a pin. What is left out stays as it is."""

    model_config = ConfigDict(extra="forbid")
    located_in_id: Id | None = None
    latitude: Latitude | None = None
    longitude: Longitude | None = None
    is_temporary: bool | None = None
    reason: Reason = Field(examples=["The health centre stands in Kalgoa 1"])


class ChangeValue(BaseModel):
    """Either an own ``value``, or ``choose`` which version counts."""

    model_config = ConfigDict(extra="forbid")
    value: StrictInt | StrictFloat | StrictStr | None = Field(default=None, examples=[1040])
    choose: Slot | None = None
    reason: str = Field(min_length=1, max_length=NOTE_MAX, examples=["Counted again in March"])

    @model_validator(mode="after")
    def _one_of_two(self) -> Self:
        if (self.value is None) == (self.choose is None):
            raise ValueError("send either value or choose")
        return self


class PreviewValue(ChangeValue):
    """As :class:`ChangeValue`; the reason may be left out, nothing is stored."""

    reason: str = Field(default=PREVIEW_REASON, min_length=1, max_length=NOTE_MAX)


class SetRate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Required, so that null ("back to the template's value, or to the plan's") is said on purpose.
    value: StrictFloat | None = Field(examples=[40])
    # Only for this health area; empty: the whole plan.
    location_id: str | None = Field(default=None, max_length=CODE_MAX, pattern=CODE_PATTERN)
    note: str | None = Field(default=None, max_length=NOTE_MAX)


class RateOut(_FromRow):
    key: str
    category: str
    value: float
    unit: str | None
    default_value: float
    source: str
    location_id: str | None
    location_name: str | None = None
    note: str | None
    is_confirmed: bool
    changed_by: str | None
    changed_at: datetime | None

    @classmethod
    def from_row(cls, row: RateRow) -> Self:
        return cls.model_validate(row.rate).model_copy(update={"location_name": row.location_name})


# ---------------------------------------------------------------- try it out (L9)
MAX_TRIED = 300  # changes in one scenario


class RateChangeIn(BaseModel):
    """A rate's value to try: for the whole plan, or (``location_id``) for one health area."""

    model_config = ConfigDict(extra="forbid")
    key: Id = Field(examples=["vehicle.motorbike.cost_per_km"])
    location_id: Id | None = None
    # Required, so that null (back to the default; a health area: to the plan's) is said on purpose.
    value: StrictInt | StrictFloat | None = Field(examples=[200])

    def as_change(self) -> RateChange:
        return RateChange(self.key, self.location_id, self.value)


class TryRates(BaseModel):
    model_config = ConfigDict(extra="forbid")
    changes: list[RateChangeIn] = Field(max_length=MAX_TRIED)

    def as_changes(self) -> list[RateChange]:
        return [c.as_change() for c in self.changes]


class ApplyRates(TryRates):
    changes: list[RateChangeIn] = Field(min_length=1, max_length=MAX_TRIED)
    reason: Reason = Field(examples=["Rainy season: motorbikes cost more"])


class SaveScenario(BaseModel):
    """A name and the figures to keep; the same name again replaces its figures."""

    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=60, examples=["Rainy season"])
    changes: list[RateChangeIn] = Field(min_length=1, max_length=MAX_TRIED)

    def as_changes(self) -> list[RateChange]:
        return [c.as_change() for c in self.changes]


class ApplyScenario(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: Reason = Field(examples=["The programme confirmed the new allowance"])


class ScenarioChangeOut(BaseModel):
    key: str
    location_id: str | None
    value: float | None


class ScenarioOut(_FromRow):
    """Only its figures: what they give is worked out with ``POST /try`` when it is opened (Ch 9.12)."""

    id: str
    name: str
    changes: list[ScenarioChangeOut]
    created_by: str
    created_at: datetime
    updated_at: datetime
    applied_by: str | None
    applied_at: datetime | None


class AreaChangeOut(_FromRow):
    location_id: str
    name: str
    totals: list[TotalChangeOut]


class FieldChangeOut(_FromRow):
    field: str
    before: Any
    after: Any


class SiteChangeOut(_FromRow):
    location_id: str
    name: str
    health_area_id: str | None
    changes: list[FieldChangeOut]  # only the numbers that change


class TryOut(_FromRow):
    """The plan with the tried rates. Nothing was stored."""

    totals: list[TotalChangeOut]  # the whole plan
    areas: list[AreaChangeOut]  # health areas that change
    sites: list[SiteChangeOut]  # sites that change, biggest change of total cost first, at most 50
    currency: str | None  # what the unit "money" means


class ChangePreviewOut(_FromRow):
    """What a change by hand would do to the totals. Nothing was stored."""

    totals: list[TotalChangeOut]


class VehicleOptionOut(_FromRow):
    vehicle: str
    trips: float | None
    transport_cost: float | None
    allowed: bool  # can it use the site's access?
    reason: str | None  # why not: "not on a dirt road"
    is_current: bool


# ---------------------------------------------------------------- the final check (Ch 13)
class DatasetOut(_FromRow):
    id: str
    source: str
    label: str
    data_year: int
    record_count: int
    skipped: dict[str, int]  # rows (or shapes) of the file that were not used, by reason
    licence: str | None
    sha256: str
    loaded_by: str
    loaded_at: datetime


class WithoutPastDataOut(_FromRow):
    location_id: str
    name: str
    health_area: str
    boundary_code: str | None  # empty: HCM does not have this village
    population: float | None


class ComparisonOut(_FromRow):
    source: str
    data_year: int
    boundary_code: str
    boundary_name: str
    location_id: str | None  # empty: the plan does not have this place
    location_name: str | None
    field: str
    plan_value: float | None  # what the plan has now; empty: it does not have this place
    value: float
    gap_percent: float | None  # of our number; empty: the two can't be compared
    method: str
    detail: dict[str, Any]


class SourceOut(_FromRow):
    value: float
    gap_percent: float | None  # of the plan's number; empty: the plan has no people there


class GapOut(_FromRow):
    source: str  # last campaign, WorldPop or buildings
    percent: float  # of the plan's number


class AreaFiguresOut(_FromRow):
    """One health area of the districts overview, or the whole plan (``location_id`` empty)."""

    location_id: str | None
    name: str
    boundary_code: str | None
    villages: int
    sites: int
    people: float  # the plan's
    registered: SourceOut | None  # last campaign's households; empty: none loaded
    villages_missing: int  # last campaign reached them, the plan does not have them
    people_missing: float
    worldpop: SourceOut | None  # empty: no WorldPop on this server, or too few villages on the map
    buildings: int | None  # in villages of the plan; empty: buildings are switched off
    building_people: SourceOut | None  # buildings x people per building
    in_reach: float | None  # share of those buildings whose site is in reach
    buildings_by_status: dict[str, int]
    open_issues: dict[str, int]  # by severity
    largest_gap: GapOut | None  # to the source that differs most; empty: nothing to compare with
    attention: str  # act, check or fine
    reasons: list[str]  # why, in words


class DashboardOut(_FromRow):
    is_built: bool
    sources: list[str]  # what was loaded
    gap_limit_percent: float  # MP_SOURCE_GAP_PERCENT: a larger difference needs a look
    total: AreaFiguresOut
    areas: list[AreaFiguresOut]  # the largest gap first


class BuildingsOut(_FromRow):
    is_on: bool
    dataset: DatasetOut | None  # empty: off, not built yet, or not read; then an issue says why
    counts: dict[str, int]  # by status; together all buildings
    villages_without_buildings: list[str]


class CampOut(_FromRow):
    place: str
    health_area: str
    latitude: float
    longitude: float
    people_gained: int
    villages: list[str]


class CampStepOut(_FromRow):
    extra_camps: int
    people_in_reach: int
    share: float
    camps: list[CampOut]


class CampsOut(_FromRow):
    people: int  # in villages of which the place and the site's place are known
    people_in_reach: int  # today
    steps: list[CampStepOut]  # 0, 1, 2 ... extra camps; it ends when no camp helps any more


class OutlineOut(_FromRow):
    boundary_code: str
    name: str
    in_plan: bool
    is_village: bool
    shape: dict[str, Any]  # a GeoJSON MultiPolygon


class MapPointsOut(_FromRow):
    total: int
    statuses: list[str]
    points: list[tuple[float, float, int]]  # latitude, longitude, number of the status


class CheckOut(_FromRow):
    run: int
    check_name: str
    is_hard: bool  # keeps the plan from becoming final if it fails
    passed: bool
    expected: Any
    actual: Any
    failures: list[Any]
    change_log_seq: int
    ran_at: datetime


class TimingOut(_FromRow):
    started_at: datetime | None  # the first file, or the start of the collection
    final_at: datetime | None  # the first time the plan was final
    minutes: int | None  # between the two, breaks included; empty: not final yet


class OutputOut(_FromRow):
    id: str
    version: int
    format: str
    integrity_run: int
    change_log_seq: int  # the last change that is in the file
    quality_score: float  # 1: no open warning names a village or site
    sha256: str
    created_by: str
    created_at: datetime


class FinaliseOut(BaseModel):
    status: str  # "final", or still "issue_review"
    checks: list[CheckOut]
    outputs: list[OutputOut]  # of every version, the newest first


class ReopenReview(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: Reason = Field(examples=["The district counted two villages again"])


# ---------------------------------------------------------------- the export to HCM
class TargetColumnOut(BaseModel):
    """``plan_total`` = ``written_total`` + the villages left out + the numbers refused."""

    column: str  # "H"
    key: str  # hidden in the file; use it in ``columns``
    label: str
    measure: str | None  # empty: we leave this column alone
    measure_label: str | None
    plan_total: float | int
    written_total: float | int
    villages_written: int
    replaced: int  # cells that had another value in the file


class PlanVillageOut(_FromRow):
    name: str
    boundary_code: str | None
    numbers: dict[str, float | int]


class HcmVillageOut(BaseModel):
    name: str
    boundary_code: str
    has_numbers: bool  # of someone else; they stay in the file


class RefusedNumberOut(_FromRow):
    name: str
    boundary_code: str
    column: str
    value: float | int | None


class HcmExportOut(BaseModel):
    version: int  # of the final plan
    sheet: str
    columns: list[TargetColumnOut]
    measures: dict[str, str]  # what a column can get: code and label
    villages_in_plan: int
    villages_in_file: int
    villages_filled: int
    without_code: list[PlanVillageOut]  # HCM does not have them
    not_in_file: list[PlanVillageOut]  # HCM has them, but not in this campaign
    not_in_plan: list[HcmVillageOut]  # stay as they are in the file
    added_together: list[list[PlanVillageOut]]  # several places of the plan are one village in HCM
    refused: list[RefusedNumberOut]  # HCM takes numbers from 1 on; these cells are empty

    @classmethod
    def of(cls, export: HcmExport) -> Self:
        fill = export.fill
        return cls(
            version=export.version,
            sheet=fill.sheet,
            columns=[
                TargetColumnOut(
                    column=c.column.letter,
                    key=c.column.key,
                    label=c.column.label,
                    measure=c.measure,
                    measure_label=c.measure_label,
                    plan_total=c.plan_total,
                    written_total=c.written_total,
                    villages_written=c.villages_written,
                    replaced=c.replaced,
                )
                for c in fill.columns
            ],
            measures=export.measures,
            villages_in_plan=fill.villages_in_plan,
            villages_in_file=fill.villages_in_file,
            villages_filled=fill.villages_filled,
            without_code=_villages(fill.without_code),
            not_in_file=_villages(fill.not_in_file),
            not_in_plan=[
                HcmVillageOut(name=r.name, boundary_code=r.boundary_code, has_numbers=bool(r.values))
                for r in fill.not_in_plan
            ],
            added_together=[_villages(places) for places in fill.added_together],
            refused=[RefusedNumberOut.model_validate(r) for r in fill.refused],
        )


def _villages(places: list[PlanVillage]) -> list[PlanVillageOut]:
    return [PlanVillageOut.model_validate(p) for p in places]


class ShownChangeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    what: str = Field(min_length=1, max_length=1000)
    state: Literal["open", "made", "undone"]


class TurnIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question: str = Field(min_length=1, max_length=QUESTION_MAX)
    answer: str = Field(min_length=1, max_length=4000)
    changes: list[ShownChangeIn] = Field(default=[], max_length=10)  # shown below the answer


class Ask(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    question: str = Field(
        min_length=1, max_length=QUESTION_MAX, examples=["Which areas have the biggest gap?"]
    )
    before: list[TurnIn] = Field(default=[], max_length=10)  # this conversation so far; nothing is kept here


class ProposedChangeOut(_FromRow):
    key: str
    location_id: str | None
    area: str | None  # empty: the whole plan
    unit: str | None
    before: float
    value: float
    undo: float | None  # the value that takes it back; empty: the health area had no figure of its own
    more_nets_percent: float | None  # a buffer, as it was asked for


class ProposalOut(_FromRow):
    changes: list[ProposedChangeOut]  # key, location_id and value go to POST /rates/apply
    totals: list[TotalChangeOut]


class AssistantOut(_FromRow):
    text: str
    looked_at: list[str]  # in words: "the numbers of the plan"
    proposals: list[ProposalOut]  # more than one: alternatives
    by_ai: bool
