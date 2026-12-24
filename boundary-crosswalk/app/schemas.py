"""Request bodies. Field names follow HCM's own spelling (RequestInfo, tenantId)."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Discriminator, Field, Tag, model_validator

Name = Field(min_length=1, max_length=128)
# auto: shared codes when the trees share leaf codes; otherwise geometry when every subject
# has enough of it; otherwise records when the tenant has them.
Mode = Literal["auto", "shared codes", "geometry", "records"]
# In geometry mode a boundary given as a point is one cell, unless a radius in metres is given.
Radius = Field(default=None, gt=0, le=100_000)
# Which records are counted in records mode: every address filed under a code (delivery
# tasks, individuals and households together), or household addresses only.
# "tasks" places a project or campaign by its own delivery tasks, within the date window.
RecordsKind = Literal["all", "households", "tasks"]


class BoundarySubject(BaseModel):
    kind: Literal["boundary"] = "boundary"
    hierarchyType: str = Name
    code: str = Name
    label: str | None = Field(default=None, min_length=1, max_length=128)


class ProjectSubject(BaseModel):
    kind: Literal["project"]
    projectId: str = Name
    hierarchyType: str | None = Field(default=None, min_length=1, max_length=128)
    label: str | None = Field(default=None, min_length=1, max_length=128)


class CampaignSubject(BaseModel):
    """Either a root project, taken with its descendants, or a set of project ids."""

    kind: Literal["campaign"]
    rootProjectId: str | None = Field(default=None, min_length=1, max_length=128)
    # How many ids are allowed is a setting, checked by the service before any HCM call.
    projectIds: list[Annotated[str, Name]] | None = Field(default=None, min_length=1)
    hierarchyType: str | None = Field(default=None, min_length=1, max_length=128)
    label: str | None = Field(default=None, min_length=1, max_length=128)

    @model_validator(mode="after")
    def one_form(self) -> CampaignSubject:
        if (self.rootProjectId is None) == (self.projectIds is None):
            raise ValueError("give either rootProjectId or projectIds")
        return self


def _kind(value: Any) -> str:
    kind = value.get("kind") if isinstance(value, dict) else getattr(value, "kind", None)
    return kind or "boundary"


Subject = Annotated[
    Annotated[BoundarySubject, Tag("boundary")]
    | Annotated[ProjectSubject, Tag("project")]
    | Annotated[CampaignSubject, Tag("campaign")],
    Discriminator(_kind),
]


class Window(BaseModel):
    """Dates like 2026-03-01, both counted. Either may be left out."""

    model_config = ConfigDict(populate_by_name=True)
    start: str | None = Field(default=None, alias="from")
    end: str | None = Field(default=None, alias="to")


class Signed(BaseModel):
    RequestInfo: dict[str, Any] = Field(default_factory=dict)
    tenantId: str = Name


class FootprintRequest(Signed):
    subject: Subject
    mode: Mode = "auto"
    recordsKind: RecordsKind = "all"
    window: Window | None = None
    pointRadiusMetres: float | None = Radius
    includeAtoms: bool = False
    # With includeAtoms: the outline of each cell listed, so a page can draw it.
    includeOutlines: bool = False


class CompareRequest(Signed):
    subjects: list[Subject] = Field(min_length=2)
    window: Window | None = None
    mode: Mode = "auto"
    recordsKind: RecordsKind = "all"
    pointRadiusMetres: float | None = Radius
    includeAtoms: bool = False
    # With includeAtoms: the outline of each cell listed, so a page can draw it.
    includeOutlines: bool = False


class LocateRequest(Signed):
    """Either a boundary code, or a latitude and longitude to place by geometry."""

    code: str | None = Field(default=None, min_length=1, max_length=128)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    hierarchyTypes: list[str] | Literal["all"]
    # By position only: hierarchy type -> a node of that tree to search within.
    within: dict[str, str] = Field(default_factory=dict)

    @model_validator(mode="after")
    def one_way(self) -> LocateRequest:
        position = (self.latitude is not None, self.longitude is not None)
        if (self.code is not None) == all(position) or position[0] != position[1]:
            raise ValueError("give either code, or both latitude and longitude")
        return self


class SignInRequest(BaseModel):
    username: str = Field(min_length=1, max_length=128)
    password: str = Field(min_length=1, max_length=256)
    tenantId: str = Name


class TenantsRequest(BaseModel):
    """No tenant is named: the answer is the list. The sign-in is optional."""

    RequestInfo: dict[str, Any] = Field(default_factory=dict)


class ExamplesRequest(BaseModel):
    tenantId: str = Name


class BrowseRequest(Signed):
    """Without a hierarchy type: the tenant's hierarchy types. With one: a page of the
    children of `parent`, or of the top of the tree when no parent is given."""

    hierarchyType: str | None = Field(default=None, min_length=1, max_length=128)
    parent: str | None = Field(default=None, min_length=1, max_length=128)
    prefix: str | None = Field(default=None, min_length=1, max_length=64)
    offset: int = Field(default=0, ge=0)
    limit: int = Field(default=50, ge=1)


class Target(BaseModel):
    hierarchyType: str = Name
    boundaryType: str = Name
    # In geometry mode: a node of the target tree to look within, when the tree is too large.
    within: str | None = Field(default=None, min_length=1, max_length=128)


class TranslateRequest(Signed):
    subject: Subject
    target: Target
    # By shared codes only: list, for each target unit, the leaf units it shares.
    includeAtoms: bool = False
    mode: Mode = "auto"
    recordsKind: RecordsKind = "all"
    window: Window | None = None
    pointRadiusMetres: float | None = Radius


class MatchSide(BaseModel):
    """The places of one tree: its leaves, or the units of one level, optionally only those
    below one node. Or the boundaries named in `codes`."""

    hierarchyType: str = Name
    boundaryType: str | None = Field(default=None, min_length=1, max_length=128)
    within: str | None = Field(default=None, min_length=1, max_length=128)
    codes: list[Annotated[str, Name]] | None = Field(default=None, min_length=1, max_length=1000)


class MatchRequest(Signed):
    """`sides` lists two or more sides, the first being the one every other is matched to.
    `first` and `second` are the same thing for two sides, with the earlier answer kept."""

    first: MatchSide | None = None
    second: MatchSide | None = None
    sides: list[MatchSide] | None = Field(default=None, max_length=50)
    # Adds to each pair a small picture of the two shapes laid over each other.
    includeMatrix: bool = False
    # Adds where each place lies in one frame shared by all sides, for drawing them.
    includeLayout: bool = False


def _field_names() -> frozenset[str]:
    names = {"body"}
    for model in list(globals().values()):
        if isinstance(model, type) and issubclass(model, BaseModel):
            for name, field in model.model_fields.items():
                names.update(filter(None, (name, field.alias)))
    return frozenset(names)


# Every name a request body can legitimately use. Anything else in the place of a rejected
# value came from the caller and is not repeated back.
FIELD_NAMES = _field_names()
_OWN_MESSAGES = {
    "union_tag_invalid": "kind must be one of boundary, project, campaign",
    "union_tag_not_found": "kind must be one of boundary, project, campaign",
}


def describe_rejection(errors: list[dict]) -> list[dict]:
    """What was wrong with a request, without anything the request held. Each entry says
    where the problem is, what it is and its type. The rejected input and its context are
    left out: for a body-level error they are the whole body, sign-in token included."""
    described = []
    for error in errors:
        where = [
            part if isinstance(part, int) or part in FIELD_NAMES else "<key>"
            for part in error.get("loc", ())
        ]
        kind = str(error.get("type", "invalid"))
        message = _OWN_MESSAGES.get(kind) or str(error.get("msg", "not valid"))
        described.append(
            {"loc": where, "message": message.removeprefix("Value error, "), "type": kind}
        )
    return described
