"""L0 demo: templates, a microplan, two issues, the finalise rule and the change history.

    docker compose up -d db
    uv run python scripts/demo_L0.py

Uses its own database (``<name>_demo``, recreated on every run), so your dev data is never touched,
and the synthetic boundary tree in tests/fixtures/ (no HCM needed). Compare the output with
docs/database.md, Chapters 1, 11 and 12.
"""

from __future__ import annotations

from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.adapters.db import migrate
from app.adapters.db.models import IssueSeverity, IssueType, MicroplanStatus
from app.adapters.db.session import make_session_factory, transaction
from app.adapters.hcm.boundary import StaticBoundarySource
from app.core.config import PROJECT_DIR, get_settings
from app.core.errors import ConflictError
from app.domain.actor import Actor
from app.services.history.change_log import history
from app.services.issues.commands import NewIssue, decide_issue, list_issues, raise_issue
from app.services.master_data import sync_definitions
from app.services.microplans.commands import change_status, create_microplan
from app.services.templates.sync import active_templates

USER = Actor.user("u_91c2")
ENGINE = Actor.system()


def title(text: str) -> None:
    print(f"\n== {text} " + "=" * max(0, 70 - len(text)))


def show_log(db: Session, plan_id: str) -> None:
    print(f"{'seq':>3}  {'actor':<14} {'command':<18} {'target':<26} {'before -> after':<30} reason")
    for e in history(db, plan_id):
        actor = f"{e.actor_type.value} {e.actor_id}"
        change = f"{e.before} -> {e.after}" if e.before is not None else f"-> {e.after}"
        print(
            f"{e.seq:>3}  {actor:<14} {e.command:<18} {e.target_table + ' ' + (e.target_id or ''):<26.26} "
            f"{change:<30} {e.reason or ''}"
        )


def main() -> None:
    url = make_url(get_settings().require_database_url())
    demo_url = url.set(database=f"{url.database}_demo").render_as_string(hide_password=False)
    migrate.recreate_database(demo_url)
    migrate.upgrade(demo_url)
    factory = make_session_factory(create_engine(demo_url))
    boundaries = StaticBoundarySource(PROJECT_DIR / "tests" / "fixtures" / "boundaries.json")

    title("Ch 1: templates loaded at startup")
    with transaction(factory) as db:
        for r in sync_definitions(db, get_settings()):
            print(f"{r.file}: {r.code} v{r.version} {r.outcome}")
        templates = active_templates(db)
        for t in templates:
            print(f"dropdown: {t.id}  {t.label}  (v{t.version})")
        template_id = templates[0].id

    title("Ch 1: the user creates a microplan")
    with transaction(factory) as db:
        plan = create_microplan(
            db,
            name="LLIN 2026 – Test District",
            campaign_template_id=template_id,
            boundary_code="TST_DIST",
            tenant_id=get_settings().hcm_tenant_id,
            actor=USER,
            boundaries=boundaries,
        )
        plan_id = plan.id
        print(f"{plan.id}  {plan.name}  {plan.boundary_code} ({plan.boundary_type}, {plan.boundary_name})")
        print(f"status={plan.status.value}  created_by={plan.created_by}  sources={plan.reference_sources}")

    title("Later layers move the plan along (simulated here)")
    with transaction(factory) as db:
        for step in (
            MicroplanStatus.MAPPING_REVIEW,
            MicroplanStatus.ENGINE_RUNNING,
            MicroplanStatus.ISSUE_REVIEW,
        ):
            change_status(db, plan_id, step, ENGINE)
        print("draft -> mapping_review -> engine_running -> issue_review")

    title("Ch 11: the engine raises two issues (iss_02, iss_03 in the story)")
    with transaction(factory) as db:
        raise_issue(
            db,
            plan_id,
            NewIssue(
                type=IssueType.SOURCE_GAP,
                severity=IssueSeverity.WARNING,
                rule="source_gap_golden",
                message="Kalgoa 1: file 900, last campaign 1 040 (+15.6%)",
                dedupe_key="source_gap_golden:loc_kal1:population",
                field="population",
                evidence={"ours": 900, "baseline": {"source": "hcm_golden_set", "value": 1040}},
            ),
        )
        raise_issue(
            db,
            plan_id,
            NewIssue(
                type=IssueType.PROBLEM,
                severity=IssueSeverity.BLOCKING,
                rule="missing_from_file",
                message="Tikem Sud: 470 people last campaign, not in file",
                dedupe_key="missing_from_file:TST_B_V3",
            ),
        )
        for i in list_issues(db, plan_id):
            print(f"{i.id}  {i.severity.value:<8} {i.type.value:<10} {i.status.value:<8} {i.message}")

    title("Ch 11.8: finalise is refused while a blocking issue is open")
    try:
        with transaction(factory) as db:
            change_status(db, plan_id, MicroplanStatus.FINAL, USER)
    except ConflictError as exc:
        print(f"refused: {exc}")

    title("The user decides both issues, then finalises")
    with transaction(factory) as db:
        by_rule = {i.rule: i for i in list_issues(db, plan_id)}
        decide_issue(
            db, plan_id, by_rule["source_gap_golden"].id, "accepted", USER, note="Golden set is more recent"
        )
        decide_issue(
            db, plan_id, by_rule["missing_from_file"].id, "rejected", USER, note="Merged into Tikem-Nord"
        )
        change_status(db, plan_id, MicroplanStatus.FINAL, USER)
        print("final")

    title("Ch 12: the change history")
    with transaction(factory) as db:
        show_log(db, plan_id)
    print(f"\nDemo database: {make_url(demo_url).database} (recreated on every run)")


if __name__ == "__main__":
    main()
