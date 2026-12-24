"""The planner's side of collecting data: the form, the people, the answers and the build (Ch 14)."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Path, Response, UploadFile

from app.api.collect_schemas import (
    AnswerOut,
    AreaFactsOut,
    AreaOut,
    AssignPerson,
    CandidateOut,
    CandidatesOut,
    CollectionOut,
    FormOut,
    FormTemplatesOut,
    ImportedOut,
    NewLink,
    RoundOut,
    SendBack,
    SetCollection,
    SetForm,
    VillageOut,
)
from app.api.deps import Boundaries, CurrentUser, Db, Files, Grid, Hcm, Roofs, TenantPlan
from app.api.downloads import XLSX, attachment
from app.api.routes.plan import OutsideSources, build_with_outside_data
from app.api.schemas import CODE_MAX, CODE_PATTERN, PlanOut
from app.core.config import get_settings
from app.services.collecting.answers import area_answers, area_facts, area_outlines
from app.services.collecting.collection import (
    AreaState,
    Person,
    area_view,
    assign_person,
    collection_view,
    new_link,
    set_collection,
)
from app.services.collecting.form_commands import change_form, finish_form, set_form
from app.services.collecting.forms import questions_of, site_questions
from app.services.collecting.people import people_from_file, people_workbook
from app.services.collecting.review import accept_answer, send_back_answer
from app.services.collecting.to_plan import use_answers
from app.services.collecting.who_answers import assign_from_hcm, candidates, fill_people
from app.services.mapping.sheets import plan_profile

router = APIRouter(prefix="/microplans/{microplan_id}", tags=["collect data"])
AreaId = Annotated[str, Path(max_length=CODE_MAX, pattern=CODE_PATTERN)]


# ---------------------------------------------------------------- the form
@router.get("/form/templates", response_model=FormTemplatesOut)
def form_templates(plan: TenantPlan, db: Db) -> FormTemplatesOut:
    """The forms of this campaign to start from, and every question that can be asked."""
    profile = plan_profile(db, plan)
    questions = questions_of(profile)
    return FormTemplatesOut(
        templates=profile.forms,
        questions=list(questions.values()),
        site_questions=[key for key in questions if key in site_questions(profile)],
        always_required=[key for key in questions if key in profile.required_columns],
    )


@router.put("/form", response_model=FormOut)
def save_form(plan: TenantPlan, body: SetForm, db: Db, user: CurrentUser) -> FormOut:
    form = set_form(
        db,
        plan.id,
        user,
        based_on=body.based_on,
        fields=body.fields,
        required=body.required,
        own=body.own_questions,
    )
    return FormOut.from_row(form)


@router.post("/form/finish", response_model=CollectionOut)
def finish(plan: TenantPlan, db: Db, user: CurrentUser) -> CollectionOut:
    """After this the form stays as it is. Links need it."""
    finish_form(db, plan.id, user)
    return _collection(plan, db)


@router.post("/form/change", response_model=FormOut)
def change(plan: TenantPlan, db: Db, user: CurrentUser) -> FormOut:
    """A new version to work on. 409 once somebody has started to fill in the old one."""
    return FormOut.from_row(change_form(db, plan.id, user))


# ---------------------------------------------------------------- the people
@router.get("/collection", response_model=CollectionOut)
def collection(plan: TenantPlan, db: Db) -> CollectionOut:
    """Every health area with its person and how far they are."""
    return _collection(plan, db)


@router.put("/collection", response_model=CollectionOut)
def save_collection(plan: TenantPlan, body: SetCollection, db: Db, user: CurrentUser) -> CollectionOut:
    set_collection(db, plan.id, user, deadline=body.deadline, message=body.message)
    return _collection(plan, db)


@router.get("/collection/people")
def people_list(plan: TenantPlan, db: Db) -> Response:
    """An Excel file with the health areas that need a person, to fill in the names and upload it again."""
    views = collection_view(db, get_settings(), plan.id).areas
    areas = [view.area for view in views if view.state is AreaState.NOBODY]
    return attachment(f"people_{plan.id}.xlsx", people_workbook(areas), XLSX)


@router.post("/collection/people", response_model=ImportedOut)
def upload_people(plan: TenantPlan, file: UploadFile, db: Db, user: CurrentUser) -> ImportedOut:
    """Only the health area and the name are read, and the file is not kept."""
    imported = people_from_file(
        db, get_settings(), plan.id, user, file_name=file.filename or "", data=file.file.read()
    )
    return ImportedOut.model_validate(imported)


@router.get("/collection/candidates", response_model=list[CandidatesOut])
def who_could_answer(plan: TenantPlan, db: Db, hcm: Hcm) -> list[CandidatesOut]:
    """Who HCM or an earlier plan knows for each health area. Health areas without anybody are left out."""
    return [
        CandidatesOut(boundary_code=code, people=[CandidateOut.from_candidate(c) for c in found])
        for code, found in candidates(db, hcm, plan).items()
    ]


@router.post("/collection/people/fill", response_model=CollectionOut)
def fill_in_people(plan: TenantPlan, db: Db, user: CurrentUser, hcm: Hcm) -> CollectionOut:
    """Give every health area without a person the one who is known for it. A new plan starts with this."""
    fill_people(db, hcm, plan, user)
    return _collection(plan, db)


@router.put("/collection/areas/{area_id}", response_model=AreaOut)
def save_person(
    *, plan: TenantPlan, area_id: AreaId, body: AssignPerson, db: Db, user: CurrentUser, hcm: Hcm
) -> AreaOut:
    """Who answers for this health area. Another person gets another link."""
    if body.hcm_user_id is not None:
        assign_from_hcm(db, hcm, plan, area_id, user, hcm_user_id=body.hcm_user_id)
    else:
        person = Person(body.person_name) if body.person_name is not None else None
        assign_person(db, plan.id, area_id, user, person=person)
    return _area(plan, area_id, db)


@router.post("/collection/areas/{area_id}/new-link", response_model=AreaOut)
def replace_link(plan: TenantPlan, area_id: AreaId, body: NewLink, db: Db, user: CurrentUser) -> AreaOut:
    """The old link stops working at once."""
    new_link(db, plan.id, area_id, user, on=body.is_on)
    return _area(plan, area_id, db)


# ---------------------------------------------------------------- the answers
@router.get("/collection/map")
def outlines(plan: TenantPlan, db: Db, hcm: Hcm) -> dict[str, Any]:
    """The outlines of the health areas, as GeoJSON. Empty if HCM has none."""
    return area_outlines(db, plan.id, hcm)


@router.get("/collection/facts", response_model=list[AreaFactsOut])
def facts(plan: TenantPlan, db: Db, boundaries: Boundaries, hcm: Hcm) -> list[AreaFactsOut]:
    """How many villages each health area has, and its people in the last campaign."""
    found = area_facts(db, get_settings(), plan, boundaries=boundaries, hcm=hcm)
    return [AreaFactsOut.model_validate(f) for f in found]


@router.get("/collection/areas/{area_id}/answer", response_model=AnswerOut)
def answer(plan: TenantPlan, area_id: AreaId, db: Db, boundaries: Boundaries, hcm: Hcm) -> AnswerOut:
    """What this health area answered, every round. A draft is not shown: it is not sent yet."""
    found = area_answers(db, get_settings(), plan, area_id, boundaries=boundaries, hcm=hcm)
    return AnswerOut(
        area=AreaOut.from_view(found.view),
        layout=found.layout,
        villages=[VillageOut.model_validate(v) for v in found.villages],
        rounds=[RoundOut.from_row(a) for a in found.rounds],
        warning_percent=get_settings().fill_warning_percent,
        outline=found.outline,
    )


@router.post("/collection/areas/{area_id}/answer/accept", response_model=AreaOut)
def accept(plan: TenantPlan, area_id: AreaId, db: Db, user: CurrentUser) -> AreaOut:
    accept_answer(db, plan.id, area_id, user)
    return _area(plan, area_id, db)


@router.post("/collection/areas/{area_id}/answer/send-back", response_model=AreaOut)
def send_back(plan: TenantPlan, area_id: AreaId, body: SendBack, db: Db, user: CurrentUser) -> AreaOut:
    """The person sees the comment above their form and can correct it with the same link."""
    send_back_answer(db, plan.id, area_id, user, comment=body.comment)
    return _area(plan, area_id, db)


@router.post("/collection/build", response_model=PlanOut)
def build_from_answers(
    *,
    plan: TenantPlan,
    db: Db,
    store: Files,
    user: CurrentUser,
    boundaries: Boundaries,
    hcm: Hcm,
    grid: Grid,
    roofs: Roofs,
) -> PlanOut:
    """Build the plan from every accepted answer. Can run again when more answers come in: what the planner
    changed stays. A health area without an accepted answer is not in the plan and becomes a question."""
    use_answers(db, store, get_settings(), plan.id, user, boundaries=boundaries)
    return build_with_outside_data(plan, db, user, OutsideSources(boundaries, hcm, grid, roofs))


def _collection(plan: TenantPlan, db: Db) -> CollectionOut:
    return CollectionOut.from_view(collection_view(db, get_settings(), plan.id))


def _area(plan: TenantPlan, area_id: str, db: Db) -> AreaOut:
    return AreaOut.from_view(area_view(db, get_settings(), plan.id, area_id))
