"""Request and response bodies of the forms and the collection (docs/database.md, Ch 14)."""

from __future__ import annotations

from datetime import date, datetime
from typing import Annotated, Any, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.adapters.db.models import CollectionAnswer, FormDefinition
from app.api.schemas import NAME_MAX, NOTE_MAX, Id
from app.domain.profile import FormTemplate
from app.services.collecting.check import Answers
from app.services.collecting.collection import AreaView, CollectionView
from app.services.collecting.fill import FillView
from app.services.collecting.forms import MAX_OWN, Layout, OwnQuestion, Question
from app.services.collecting.who_answers import Candidate


class _FromRow(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------- the form
class FormTemplatesOut(BaseModel):
    templates: list[FormTemplate]
    questions: list[Question]  # everything that can be asked, in order
    site_questions: list[str]  # the keys that are about a site
    always_required: list[str]


class SetForm(BaseModel):
    model_config = ConfigDict(extra="forbid")
    based_on: Id
    fields: list[Id] = Field(max_length=100)
    required: list[Id] = Field(default=[], max_length=100)
    own_questions: list[OwnQuestion] = Field(default=[], max_length=MAX_OWN)


class FormOut(BaseModel):
    version: int
    based_on: str
    layout: Layout
    finished_at: datetime | None

    @classmethod
    def from_row(cls, form: FormDefinition) -> Self:
        return cls(
            version=form.version,
            based_on=form.based_on,
            layout=Layout.load(form.layout),
            finished_at=form.finished_at,
        )


# ---------------------------------------------------------------- the collection
class SetCollection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    deadline: date | None  # empty: not chosen yet
    message: str | None = Field(default=None, max_length=NOTE_MAX)


class AssignPerson(BaseModel):
    model_config = ConfigDict(extra="forbid")
    """A name, or somebody of HCM's staff by id: then HCM says the name. Neither: nobody."""

    person_name: Annotated[str, Field(max_length=NAME_MAX)] | None = None
    hcm_user_id: Id | None = None

    @model_validator(mode="after")
    def one_of_them(self) -> Self:
        if self.person_name is not None and self.hcm_user_id is not None:
            raise ValueError("give a name or a user of HCM, not both")
        return self


class CandidateOut(BaseModel):
    name: str
    source: str
    hcm_user_id: str | None
    roles: list[str]  # HCM's codes

    @classmethod
    def from_candidate(cls, found: Candidate) -> Self:
        person = found.person
        return cls(name=person.name, source=person.source, hcm_user_id=person.hcm_id, roles=list(found.roles))


class CandidatesOut(BaseModel):
    boundary_code: str
    people: list[CandidateOut]


class NewLink(BaseModel):
    model_config = ConfigDict(extra="forbid")
    is_on: bool = True  # False: only end the old one


class SendBack(BaseModel):
    model_config = ConfigDict(extra="forbid")
    comment: str = Field(min_length=1, max_length=NOTE_MAX)


class AreaOut(BaseModel):
    id: str
    boundary_code: str
    boundary_name: str
    person_name: str | None
    person_source: str | None  # "hcm", "last_plan" or "planner"
    person_hcm_id: str | None
    state: str
    is_late: bool
    token: str | None  # for the link; empty: there is none yet
    round: int | None
    submitted_at: datetime | None
    saved_at: datetime | None
    comment: str | None  # why it was sent back
    not_mine_note: str | None
    said_not_mine: bool
    in_plan: bool  # the last build used the answer that is accepted now
    villages_done: int | None  # need nothing more; empty: nothing is saved yet
    people: int | None  # in the answer that was sent, never of a draft

    @classmethod
    def from_view(cls, view: AreaView) -> Self:
        area, last, accepted = view.area, view.last, view.accepted
        return cls(
            id=area.id,
            boundary_code=area.boundary_code,
            boundary_name=area.boundary_name,
            person_name=area.person_name,
            person_source=area.person_source,
            person_hcm_id=area.person_hcm_id,
            state=view.state.value,
            is_late=view.is_late,
            token=view.token,
            round=last.round if last else None,
            submitted_at=last.submitted_at if last else None,
            saved_at=last.saved_at if last else None,
            comment=last.comment if last else None,
            not_mine_note=area.not_mine_note,
            said_not_mine=area.not_mine_at is not None,
            in_plan=accepted is not None and accepted.uploaded_file_id is not None,
            villages_done=view.villages_done,
            people=view.people,
        )


class CollectionOut(BaseModel):
    code: str
    deadline: date | None
    message: str | None
    form: FormOut | None
    links_are_ready: bool
    areas: list[AreaOut]

    @classmethod
    def from_view(cls, view: CollectionView) -> Self:
        return cls(
            code=view.collection.code,
            deadline=view.collection.deadline,
            message=view.collection.message,
            form=FormOut.from_row(view.form) if view.form else None,
            links_are_ready=view.links_are_ready,
            areas=[AreaOut.from_view(a) for a in view.areas],
        )


class AreaFactsOut(_FromRow):
    """What HCM knows about a health area; it stays the same while the answers come in."""

    boundary_code: str
    villages: int
    last_people: int | None


class ImportedOut(_FromRow):
    assigned: int
    problems: list[str]


class RoundOut(_FromRow):
    round: int
    submitted_at: datetime | None
    decision: str | None
    comment: str | None
    decided_at: datetime | None
    answers: dict[str, Any]

    @classmethod
    def from_row(cls, answer: CollectionAnswer) -> Self:
        return cls.model_validate(answer)


class VillageOut(_FromRow):
    code: str
    name: str
    last_people: int | None


class AnswerOut(BaseModel):
    """One health area: what was asked, about which villages, and every round of answers."""

    area: AreaOut
    layout: Layout
    villages: list[VillageOut]
    rounds: list[RoundOut]
    warning_percent: float
    outline: dict[str, Any] | None  # of the health area, a GeoJSON geometry


# ---------------------------------------------------------------- the person in the field
class SaveAnswers(BaseModel):
    model_config = ConfigDict(extra="forbid")
    save_number: int = Field(ge=0)  # of the copy that was changed
    answers: Answers


class SavedOut(BaseModel):
    save_number: int


class NotMine(BaseModel):
    model_config = ConfigDict(extra="forbid")
    note: str | None = Field(default=None, max_length=NOTE_MAX)


class FillOut(BaseModel):
    """Only this health area; nothing about the rest of the plan."""

    plan_name: str
    health_area: str
    person_name: str | None
    deadline: date | None
    message: str | None
    is_late: bool
    state: str
    can_edit: bool
    comment: str | None  # why it was sent back
    layout: Layout
    villages: list[VillageOut]
    answers: dict[str, Any]
    save_number: int
    warning_percent: float
    outline: dict[str, Any] | None  # of the health area, a GeoJSON geometry

    @classmethod
    def from_view(cls, view: FillView) -> Self:
        answer = view.answer
        return cls(
            plan_name=view.plan.name,
            health_area=view.area.boundary_name,
            person_name=view.area.person_name,
            deadline=view.collection.deadline,
            message=view.collection.message,
            is_late=view.is_late,
            state=view.state.value,
            can_edit=view.can_edit,
            comment=answer.comment if answer else None,
            layout=view.layout,
            villages=[VillageOut.model_validate(v) for v in view.villages],
            answers=answer.answers if answer else Answers().tidy(),
            save_number=answer.save_number if answer else 0,
            warning_percent=view.warning_percent,
            outline=view.outline,
        )
