"""L0 services: templates (Ch 1), microplan (Ch 1), issue (Ch 11), change_log (Ch 12).

Expected values come from docs/database.md, so a failing test means code and story disagree.
"""

from __future__ import annotations

import json
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import delete, func, select, text, update
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app.adapters.db.models import (
    CampaignTemplate,
    ChangeLog,
    Issue,
    IssueSeverity,
    IssueStatus,
    IssueType,
    Microplan,
    MicroplanStatus,
)
from app.adapters.hcm.boundary import StaticBoundarySource
from app.core.config import get_settings
from app.core.errors import ConflictError, InvalidInputError, NotFoundError
from app.domain.actor import Actor, ActorType
from app.domain.profile import load_profile
from app.services.history.change_log import history, record
from app.services.issues.commands import NewIssue, decide_issue, list_issues, raise_issue, sync_issues
from app.services.microplans.commands import change_status, create_microplan
from app.services.templates.sync import (
    TemplateChangedError,
    active_templates,
    fingerprint,
    sync_templates,
    template_profile,
)

USER = Actor.user("u_91c2")
PLAN_NAME = "LLIN 2026 – Test District"


def _new_plan(db: Session, template: CampaignTemplate, boundaries: StaticBoundarySource) -> Microplan:
    return create_microplan(
        db,
        name=PLAN_NAME,
        campaign_template_id=template.id,
        boundary_code="TST_DIST",
        tenant_id="kb",
        actor=USER,
        boundaries=boundaries,
    )


# iss_02 from the story: Kalgoa 1, file 900 vs golden set 1 040.
KALGOA_GAP = NewIssue(
    type=IssueType.SOURCE_GAP,
    severity=IssueSeverity.WARNING,
    rule="source_gap_golden",
    message="Kalgoa 1: file 900, last campaign 1 040 (+15.6%)",
    dedupe_key="source_gap_golden:loc_kal1:population",
    field="population",
    evidence={"ours": 900, "baseline": {"source": "hcm_golden_set", "value": 1040}, "gap_percent": 15.6},
    suggested_fix={
        "command": "set_override",
        "location_id": "loc_kal1",
        "field": "population",
        "value": 1040,
    },
)


def _gap_issue(**changes: Any) -> NewIssue:
    return replace(KALGOA_GAP, **changes)


# ---------------------------------------------------------------- Ch 1: campaign_template
def test_sync_loads_llin_template_once(db: Session) -> None:
    first = sync_templates(db, get_settings().profiles_dir)
    assert [(r.code, r.version, r.outcome) for r in first] == [
        ("llin_mass_campaign", load_profile("llin_mass_campaign").version, "added")
    ]
    again = sync_templates(db, get_settings().profiles_dir)
    assert [r.outcome for r in again] == ["unchanged"]
    rows = list(db.scalars(select(CampaignTemplate)))
    assert len(rows) == 1
    row = rows[0]
    assert row.label == "LLIN (bed net) mass distribution" and row.is_active
    assert row.definition_sha256 == fingerprint(row.definition)
    assert template_profile(row).lookups == {}  # from version 7 the tables are master data (Ch 9.10)


def _copy_template(folder: Path, **changes: object) -> Path:
    source = get_settings().profiles_dir / "llin_mass_campaign.json"
    definition = json.loads(source.read_text(encoding="utf-8"))
    definition.update(changes)
    folder.mkdir(exist_ok=True)
    path = folder / "llin_mass_campaign.json"
    path.write_text(json.dumps(definition, indent=4), encoding="utf-8")
    return path


def test_sync_ignores_formatting_but_refuses_changed_content_without_new_version(
    db: Session, tmp_path: Path
) -> None:
    sync_templates(db, get_settings().profiles_dir)
    reformatted = _copy_template(tmp_path / "a")  # same content, different indentation
    assert [r.outcome for r in sync_templates(db, reformatted.parent)] == ["unchanged"]
    changed = _copy_template(tmp_path / "b", label="LLIN, edited")
    with pytest.raises(TemplateChangedError, match="new version number"):
        sync_templates(db, changed.parent)


def test_new_version_becomes_active_old_plan_keeps_old_version(
    db: Session, tmp_path: Path, llin_template: CampaignTemplate, boundaries: StaticBoundarySource
) -> None:
    old_plan = _new_plan(db, llin_template, boundaries)
    newer = llin_template.version + 1
    folder = _copy_template(tmp_path, version=newer).parent
    sync_templates(db, get_settings().profiles_dir)
    sync_templates(db, folder)  # both folders hold llin; this one is newest
    active = active_templates(db)
    assert [(t.code, t.version) for t in active] == [("llin_mass_campaign", newer)]
    db.refresh(llin_template)
    assert llin_template.is_active is False
    assert old_plan.campaign_template_id == llin_template.id  # still v2


def test_template_removed_from_folder_is_no_longer_offered(db: Session, tmp_path: Path) -> None:
    sync_templates(db, get_settings().profiles_dir)
    empty = tmp_path / "empty"
    empty.mkdir()
    sync_templates(db, empty)
    assert active_templates(db) == []
    assert db.scalar(select(func.count()).select_from(CampaignTemplate)) == 1  # kept for old plans


# ---------------------------------------------------------------- Ch 1: microplan
def test_create_microplan_matches_story(
    db: Session, llin_template: CampaignTemplate, boundaries: StaticBoundarySource
) -> None:
    plan = _new_plan(db, llin_template, boundaries)
    db.refresh(plan)
    assert plan.id.startswith("mp_")
    assert (plan.tenant_id, plan.name, plan.status) == ("kb", PLAN_NAME, MicroplanStatus.DRAFT)
    assert (plan.boundary_code, plan.boundary_type, plan.boundary_name) == (
        "TST_DIST",
        "District",
        "Test District",
    )
    assert plan.reference_sources == ["hcm_golden_set", "worldpop"]
    assert plan.created_by == "u_91c2" and plan.level_map is None

    [entry] = history(db, plan.id)
    assert (entry.seq, entry.command, entry.actor_type, entry.actor_id) == (
        1,
        "create_microplan",
        ActorType.USER,
        "u_91c2",
    )
    assert (entry.target_table, entry.target_id, entry.field) == ("microplan", plan.id, "status")
    assert (entry.before, entry.after) == (None, "draft")
    assert entry.payload["boundary_code"] == "TST_DIST"


def test_plan_can_cover_a_single_health_area(
    db: Session, llin_template: CampaignTemplate, boundaries: StaticBoundarySource
) -> None:
    plan = create_microplan(
        db,
        name="LLIN 2025 – HA Beta pilot",
        campaign_template_id=llin_template.id,
        boundary_code="TST_HA_B",
        tenant_id="kb",
        actor=USER,
        boundaries=boundaries,
    )
    assert (plan.boundary_type, plan.boundary_name) == ("HealthArea", "HA Beta")


@pytest.mark.parametrize(
    ("name", "boundary", "message"),
    [("  ", "TST_DIST", "needs a name"), (PLAN_NAME, "NOPE", "not found in HCM")],
)
def test_create_microplan_rejects_bad_input_and_writes_nothing(
    db: Session,
    llin_template: CampaignTemplate,
    boundaries: StaticBoundarySource,
    name: str,
    boundary: str,
    message: str,
) -> None:
    with pytest.raises(InvalidInputError, match=message):
        create_microplan(
            db,
            name=name,
            campaign_template_id=llin_template.id,
            boundary_code=boundary,
            tenant_id="kb",
            actor=USER,
            boundaries=boundaries,
        )
    assert db.scalar(select(func.count()).select_from(Microplan)) == 0
    assert db.scalar(select(func.count()).select_from(ChangeLog)) == 0


def test_create_microplan_refuses_unknown_or_inactive_template(
    db: Session, llin_template: CampaignTemplate, boundaries: StaticBoundarySource
) -> None:
    with pytest.raises(NotFoundError):
        create_microplan(
            db,
            name=PLAN_NAME,
            campaign_template_id="tpl_missing",
            boundary_code="TST_DIST",
            tenant_id="kb",
            actor=USER,
            boundaries=boundaries,
        )
    llin_template.is_active = False
    with pytest.raises(InvalidInputError, match="no longer offered"):
        _new_plan(db, llin_template, boundaries)


def test_status_lifecycle_and_log(
    db: Session, llin_template: CampaignTemplate, boundaries: StaticBoundarySource
) -> None:
    plan = _new_plan(db, llin_template, boundaries)
    with pytest.raises(ConflictError, match="draft to final"):
        change_status(db, plan.id, MicroplanStatus.FINAL, USER)
    for step in ("mapping_review", "engine_running", "issue_review", "mapping_review"):
        change_status(db, plan.id, MicroplanStatus(step), Actor.system())
    log = history(db, plan.id)
    assert [e.seq for e in log] == [1, 2, 3, 4, 5]
    assert [(e.before, e.after) for e in log[1:]] == [
        ("draft", "mapping_review"),
        ("mapping_review", "engine_running"),
        ("engine_running", "issue_review"),
        ("issue_review", "mapping_review"),  # a new upload sends the plan back
    ]


def test_final_needs_no_open_blocking_issue(
    db: Session, llin_template: CampaignTemplate, boundaries: StaticBoundarySource
) -> None:
    """Ch 11.8, with iss_03 from the story: Tikem Sud missing from the file."""
    plan = _new_plan(db, llin_template, boundaries)
    for step in ("mapping_review", "engine_running", "issue_review"):
        change_status(db, plan.id, MicroplanStatus(step), Actor.system())
    tikem = raise_issue(
        db,
        plan.id,
        NewIssue(
            type=IssueType.PROBLEM,
            severity=IssueSeverity.BLOCKING,
            rule="missing_from_file",
            message="Tikem Sud: 470 people last campaign, not in file",
            dedupe_key="missing_from_file:TST_B_V3",
        ),
    )
    raise_issue(db, plan.id, _gap_issue())  # a warning does not block
    with pytest.raises(ConflictError, match="1 blocking issue"):
        change_status(db, plan.id, MicroplanStatus.FINAL, USER)
    decide_issue(db, plan.id, tikem.id, "accepted", USER)
    assert change_status(db, plan.id, MicroplanStatus.FINAL, USER).status is MicroplanStatus.FINAL


# ---------------------------------------------------------------- Ch 12: change_log
def test_change_log_is_append_only(
    db: Session, llin_template: CampaignTemplate, boundaries: StaticBoundarySource
) -> None:
    plan = _new_plan(db, llin_template, boundaries)
    db.commit()
    with pytest.raises(DBAPIError, match="append-only"):
        db.execute(update(ChangeLog).where(ChangeLog.microplan_id == plan.id).values(reason="rewritten"))
    db.rollback()
    assert history(db, plan.id)[0].reason is None


def test_seq_counts_per_plan(
    db: Session, llin_template: CampaignTemplate, boundaries: StaticBoundarySource
) -> None:
    a = _new_plan(db, llin_template, boundaries)
    b = _new_plan(db, llin_template, boundaries)
    record(
        db,
        a.id,
        Actor.agent(),
        "map_column",
        target_table="column_mapping",
        target_id="S1:C",
        after="settlement",
    )
    assert [e.seq for e in history(db, a.id)] == [1, 2]
    assert [e.seq for e in history(db, b.id)] == [1]
    assert history(db, a.id)[1].actor_type is ActorType.AGENT


def test_deleting_a_plan_deletes_its_rows(
    db: Session, llin_template: CampaignTemplate, boundaries: StaticBoundarySource
) -> None:
    plan = _new_plan(db, llin_template, boundaries)
    issue = raise_issue(db, plan.id, _gap_issue())
    decide_issue(db, plan.id, issue.id, "rejected", USER, note="file is right")
    db.execute(delete(Microplan).where(Microplan.id == plan.id))
    assert db.scalar(select(func.count()).select_from(ChangeLog)) == 0
    assert db.scalar(select(func.count()).select_from(Issue)) == 0
    assert db.get(CampaignTemplate, llin_template.id) is not None  # shared, not deleted


# ---------------------------------------------------------------- Ch 11: issue
def test_same_finding_twice_is_one_issue_refreshed_while_open(
    db: Session, llin_template: CampaignTemplate, boundaries: StaticBoundarySource
) -> None:
    plan = _new_plan(db, llin_template, boundaries)
    first = raise_issue(db, plan.id, _gap_issue())
    again = raise_issue(db, plan.id, _gap_issue(message="Kalgoa 1: file 900, last campaign 1 050 (+16.7%)"))
    assert again.id == first.id
    assert again.message.endswith("(+16.7%)")
    assert db.scalar(select(func.count()).select_from(Issue)) == 1


def test_a_check_closes_and_reopens_its_own_issues(
    db: Session, llin_template: CampaignTemplate, boundaries: StaticBoundarySource
) -> None:
    plan = _new_plan(db, llin_template, boundaries)
    one = _gap_issue(dedupe_key="gap:1", evidence={"place": "Kalgoa 1"})
    two = _gap_issue(dedupe_key="gap:2", evidence={"place": "Kalgoa 2"})

    def after(
        found: list[NewIssue], about: dict[str, str] | None = None
    ) -> dict[str, tuple[str, str | None]]:
        sync_issues(db, plan.id, found, rules=[one.rule], about=about)
        return {i.dedupe_key: (i.status.value, i.decided_by) for i in list_issues(db, plan.id)}

    assert after([one, two]) == {"gap:1": ("open", None), "gap:2": ("open", None)}
    # Only what the check looked at is closed.
    assert after([], {"place": "Kalgoa 1"}) == {"gap:1": ("accepted", "engine"), "gap:2": ("open", None)}
    assert after([one, two]) == {"gap:1": ("open", None), "gap:2": ("open", None)}

    issue = next(i for i in list_issues(db, plan.id) if i.dedupe_key == "gap:1")
    decide_issue(db, plan.id, issue.id, "rejected", USER)
    assert after([one, two])["gap:1"] == ("rejected", "u_91c2")


def test_a_check_closes_many_issues_with_one_history_row_each(
    db: Session, llin_template: CampaignTemplate, boundaries: StaticBoundarySource
) -> None:
    plan = _new_plan(db, llin_template, boundaries)
    found = [_gap_issue(dedupe_key=f"gap:{n}", message=f"Village {n}", field=None) for n in (3, 1, 2)]
    sync_issues(db, plan.id, found, rules=[KALGOA_GAP.rule])
    # Raised at the same moment, so sorted by their text.
    issues = list_issues(db, plan.id)
    assert [i.message for i in issues] == ["Village 1", "Village 2", "Village 3"]

    sync_issues(db, plan.id, found[:1], rules=[KALGOA_GAP.rule], note="Solved")
    # The same objects, so the session must know about the change as well.
    assert [(i.message, i.status.value) for i in issues] == [
        ("Village 1", "accepted"),
        ("Village 2", "accepted"),
        ("Village 3", "open"),
    ]
    log = history(db, plan.id)
    assert [r.seq for r in log] == [1, 2, 3]
    assert {r.issue_id for r in log[1:]} == {i.id for i in issues[:2]}
    assert {(r.command, r.actor_id, r.after, r.reason) for r in log[1:]} == {
        ("decide_issue", "engine", "accepted", "Solved")
    }


def test_rejected_issue_never_comes_back(
    db: Session, llin_template: CampaignTemplate, boundaries: StaticBoundarySource
) -> None:
    """iss_07 from the story: 42 roofs, rejected as 'a market, nobody lives there'."""
    plan = _new_plan(db, llin_template, boundaries)
    roofs = NewIssue(
        type=IssueType.SUGGESTION,
        severity=IssueSeverity.INFO,
        rule="missed_settlement",
        message="42 roofs (≈ 168 people), 3.2 km from any village",
        dedupe_key="missed_settlement:cl_1",
    )
    issue = raise_issue(db, plan.id, roofs)
    decide_issue(db, plan.id, issue.id, "rejected", USER, note="A market, nobody lives there")
    # The checks run again and find the same cluster, now with 45 roofs.
    more_roofs = replace(roofs, message="45 roofs (≈ 180 people), 3.2 km from any village")
    rerun = raise_issue(db, plan.id, more_roofs)
    assert rerun.id == issue.id
    assert rerun.status is IssueStatus.REJECTED
    assert rerun.decision_note == "A market, nobody lives there"
    assert rerun.message.startswith("42 roofs")  # the issue stays exactly as the user decided it


def test_decide_issue_logs_and_cannot_decide_twice(
    db: Session, llin_template: CampaignTemplate, boundaries: StaticBoundarySource
) -> None:
    plan = _new_plan(db, llin_template, boundaries)
    issue = raise_issue(db, plan.id, _gap_issue())
    decided = decide_issue(db, plan.id, issue.id, "accepted", USER, note="Golden set is more recent")
    assert (decided.status, decided.decided_by) == (IssueStatus.ACCEPTED, "u_91c2")
    assert decided.decided_at is not None
    last = history(db, plan.id)[-1]
    assert (last.command, last.issue_id, last.before, last.after, last.reason) == (
        "decide_issue",
        issue.id,
        "open",
        "accepted",
        "Golden set is more recent",
    )
    with pytest.raises(ConflictError, match="already decided"):
        decide_issue(db, plan.id, issue.id, "rejected", USER)
    with pytest.raises(NotFoundError):
        decide_issue(db, "mp_other", issue.id, "rejected", USER)


def test_issue_list_order_open_first_then_severity(
    db: Session, llin_template: CampaignTemplate, boundaries: StaticBoundarySource
) -> None:
    plan = _new_plan(db, llin_template, boundaries)
    info = raise_issue(db, plan.id, _gap_issue(severity=IssueSeverity.INFO, dedupe_key="k_info"))
    warn = raise_issue(db, plan.id, _gap_issue(dedupe_key="k_warn"))
    block = raise_issue(db, plan.id, _gap_issue(severity=IssueSeverity.BLOCKING, dedupe_key="k_block"))
    done = raise_issue(db, plan.id, _gap_issue(severity=IssueSeverity.BLOCKING, dedupe_key="k_done"))
    decide_issue(db, plan.id, done.id, "rejected", USER)
    assert [i.id for i in list_issues(db, plan.id)] == [block.id, warn.id, info.id, done.id]


def test_issue_map_point_uses_postgis(
    db: Session, llin_template: CampaignTemplate, boundaries: StaticBoundarySource
) -> None:
    plan = _new_plan(db, llin_template, boundaries)
    issue = raise_issue(db, plan.id, _gap_issue(dedupe_key="add_booth:dembe"))
    issue.map_point = "SRID=4326;POINT(15.05 10.31)"
    db.flush()
    x, y = db.execute(
        select(func.ST_X(Issue.map_point), func.ST_Y(Issue.map_point)).where(Issue.id == issue.id)
    ).one()
    assert (x, y) == (15.05, 10.31)
    assert db.scalar(text("SELECT postgis_version()"))
