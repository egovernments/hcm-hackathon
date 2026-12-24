"""Campaign templates, microplans, their change history and their issues (Ch 1, 11, 12).

Routes stay thin: parse, call one service function, return. Errors are mapped in ``app/api/main.py``.
Every ``/microplans/{microplan_id}`` route takes :data:`TenantPlan`, which refuses plans of other tenants.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Path, Query, Response, status

from app.adapters.db.models import DataSource, MasterData
from app.api.deps import Boundaries, CurrentUser, Db, Hcm, TenantPlan
from app.api.downloads import XLSX, attachment
from app.api.schemas import (
    CODE_MAX,
    CODE_PATTERN,
    NOTE_MAX,
    AskedOut,
    AskTeam,
    ChangeLogOut,
    CreateMicroplan,
    DecideAll,
    DecidedOut,
    DecideIssue,
    FigureOut,
    FigureTableOut,
    IssueOut,
    MasterDataOut,
    MicroplanOut,
    PreviewOut,
    StoryEntryOut,
    TemplateOut,
)
from app.core.config import get_settings
from app.services.collecting.collection import start_collection
from app.services.collecting.who_answers import fill_people
from app.services.export.field_checks import field_checks_workbook
from app.services.history.change_log import history
from app.services.issues.commands import list_issues
from app.services.issues.team import ask_team, team_is_done
from app.services.master_data import active_master_data, figures_of, get_master_data
from app.services.microplans.commands import create_microplan, list_microplans
from app.services.planning.fixes import decide_all, decide_and_fix
from app.services.planning.story import plan_story, preview_decision
from app.services.planning.undo import undo_decision
from app.services.templates.sync import active_templates

router = APIRouter()
IssueId = Annotated[str, Path(max_length=CODE_MAX, pattern=CODE_PATTERN)]
MasterDataId = Annotated[str, Path(max_length=CODE_MAX, pattern=CODE_PATTERN)]


@router.get("/campaign-templates", response_model=list[TemplateOut], tags=["templates"])
def campaign_templates(db: Db) -> list[TemplateOut]:
    """The campaign-type dropdown: active templates only."""
    return [TemplateOut.model_validate(t) for t in active_templates(db)]


@router.get("/master-data", response_model=list[MasterDataOut], tags=["master data"])
def offered_master_data(db: Db, _: CurrentUser) -> list[MasterDataOut]:
    """The standard figures a new plan can start from: the newest version of each."""
    return [_master_data_out(row) for row in active_master_data(db)]


@router.get("/master-data/{master_data_id}", response_model=MasterDataOut, tags=["master data"])
def one_master_data(master_data_id: MasterDataId, db: Db, _: CurrentUser) -> MasterDataOut:
    """Also an older version, the one a plan was created with."""
    return _master_data_out(get_master_data(db, master_data_id))


def _master_data_out(row: MasterData) -> MasterDataOut:
    figures = figures_of(row)
    return MasterDataOut(
        id=row.id,
        code=row.code,
        version=row.version,
        label=row.label,
        currency=row.currency,
        note=figures.note,
        is_active=row.is_active,
        tables={name: FigureTableOut.model_validate(t.model_dump()) for name, t in figures.tables.items()},
        rates=[FigureOut.model_validate(f.model_dump()) for f in figures.rates],
    )


@router.post(
    "/microplans", response_model=MicroplanOut, status_code=status.HTTP_201_CREATED, tags=["microplans"]
)
def new_microplan(
    body: CreateMicroplan, db: Db, user: CurrentUser, boundaries: Boundaries, hcm: Hcm
) -> MicroplanOut:
    plan = create_microplan(
        db,
        name=body.name,
        campaign_template_id=body.campaign_template_id,
        boundary_code=body.boundary_code,
        tenant_id=get_settings().hcm_tenant_id,
        actor=user,
        boundaries=boundaries,
        master_data_id=body.master_data_id,
        data_source=body.data_source,
    )
    if body.data_source is DataSource.COLLECT:
        start_collection(db, get_settings(), plan, boundaries)
        fill_people(db, hcm, plan, user)
    db.refresh(plan)  # load server-side defaults (timestamps)
    return MicroplanOut.model_validate(plan)


@router.get("/microplans", response_model=list[MicroplanOut], tags=["microplans"])
def my_microplans(db: Db, user: CurrentUser) -> list[MicroplanOut]:
    plans = list_microplans(db, tenant_id=get_settings().hcm_tenant_id, created_by=user.id)
    return [MicroplanOut.model_validate(p) for p in plans]


@router.get("/microplans/{microplan_id}", response_model=MicroplanOut, tags=["microplans"])
def one_microplan(plan: TenantPlan) -> MicroplanOut:
    return MicroplanOut.model_validate(plan)


@router.get("/microplans/{microplan_id}/change-log", response_model=list[ChangeLogOut], tags=["history"])
def change_log(plan: TenantPlan, db: Db) -> list[ChangeLogOut]:
    return [ChangeLogOut.model_validate(r) for r in history(db, plan.id)]


@router.get("/microplans/{microplan_id}/issues", response_model=list[IssueOut], tags=["issues"])
def issues(plan: TenantPlan, db: Db) -> list[IssueOut]:
    return [IssueOut.model_validate(i) for i in list_issues(db, plan.id)]


@router.post(
    "/microplans/{microplan_id}/issues/{issue_id}/decision", response_model=IssueOut, tags=["issues"]
)
def decide(
    *,
    plan: TenantPlan,
    issue_id: IssueId,
    body: DecideIssue,
    db: Db,
    user: CurrentUser,
    boundaries: Boundaries,
) -> IssueOut:
    """``accepted`` also runs the suggested fix, if the issue has one; ``edited`` runs it with your values."""
    issue = decide_and_fix(
        db,
        plan.id,
        issue_id,
        body.decision,
        user,
        note=body.note,
        edit=body.own_values(),
        ask_team=body.ask_team,
        boundaries=boundaries,
    )
    return IssueOut.model_validate(issue)


@router.post(
    "/microplans/{microplan_id}/issues/{issue_id}/preview", response_model=PreviewOut, tags=["issues"]
)
def preview(
    *,
    plan: TenantPlan,
    issue_id: IssueId,
    body: DecideIssue,
    db: Db,
    user: CurrentUser,
    boundaries: Boundaries,
) -> PreviewOut:
    """What this decision would change. Changes nothing; refused like the decision itself would be."""
    seen = preview_decision(
        db, plan, issue_id, body.decision, user, edit=body.own_values(), boundaries=boundaries
    )
    return PreviewOut.model_validate(seen)


@router.post("/microplans/{microplan_id}/issues/{issue_id}/undo", response_model=IssueOut, tags=["issues"])
def undo(plan: TenantPlan, issue_id: IssueId, db: Db, user: CurrentUser) -> IssueOut:
    """Take the decision back, with everything its fix changed. The question is open again.

    409 if the same number or place was changed again since, and for a final plan (reopen it first).
    """
    return IssueOut.model_validate(undo_decision(db, plan.id, issue_id, user))


@router.post("/microplans/{microplan_id}/issues/ask-team", response_model=AskedOut, tags=["issues"])
def ask_the_team(plan: TenantPlan, body: AskTeam, db: Db, user: CurrentUser) -> AskedOut:
    """Somebody on the ground is asked about these. Changes no number; the plan can go on meanwhile."""
    return AskedOut(asked=ask_team(db, plan.id, body.issue_ids, user))


@router.delete(
    "/microplans/{microplan_id}/issues/{issue_id}/ask-team", response_model=IssueOut, tags=["issues"]
)
def team_done(
    plan: TenantPlan,
    issue_id: IssueId,
    db: Db,
    user: CurrentUser,
    note: Annotated[str | None, Query(max_length=NOTE_MAX)] = None,
) -> IssueOut:
    """The team answered, or need not look any more. What was decided stays as it is."""
    return IssueOut.model_validate(team_is_done(db, plan.id, issue_id, user, note=note))


@router.get("/microplans/{microplan_id}/field-checks", tags=["issues"])
def field_checks(plan: TenantPlan, db: Db) -> Response:
    """An Excel list of everything still to check on the ground, with empty columns for the answers."""
    return attachment(f"to_check_{plan.id}.xlsx", field_checks_workbook(db, plan), XLSX)


@router.get("/microplans/{microplan_id}/story", response_model=list[StoryEntryOut], tags=["history"])
def story(plan: TenantPlan, db: Db) -> list[StoryEntryOut]:
    """What people decided and changed, newest first, with the numbers that followed from it."""
    return [StoryEntryOut.model_validate(e) for e in plan_story(db, plan)]


@router.post("/microplans/{microplan_id}/issues/decide-all", response_model=DecidedOut, tags=["issues"])
def decide_many(
    *, plan: TenantPlan, body: DecideAll, db: Db, user: CurrentUser, boundaries: Boundaries
) -> DecidedOut:
    """The same answer to every open issue of one ``rule``, such as all transport suggestions."""
    count = decide_all(db, plan.id, body.rule, body.decision, user, note=body.note, boundaries=boundaries)
    return DecidedOut(decided=count)
