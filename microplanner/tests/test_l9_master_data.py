"""L9 phase A: master data, the plan's copy of it, and costs (docs/database.md, Ch 9.10)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import CampaignTemplate, MasterData, Microplan
from app.core.config import PROJECT_DIR, get_settings
from app.domain.master_data import MasterDataDef
from app.domain.profile import load_profile
from app.services.master_data import sync_master_data
from app.services.planning.rates import missing_figures
from app.services.templates.sync import TemplateChangedError, sync_templates
from tests.api import ME
from tests.plans import Plan

FIXTURES = Path(__file__).parent / "fixtures"


@pytest.fixture
def plan(client: TestClient, plan_id: str) -> Plan:
    return Plan(client, plan_id)


# ---------------------------------------------------------------- the table
def test_master_data_is_loaded_once_and_never_changed_in_place(db: Session, tmp_path: Path) -> None:
    first = sync_master_data(db, get_settings().master_data_dir)
    assert [(r.code, r.version, r.outcome) for r in first] == [("standard_figures", 1, "added")]
    assert [r.outcome for r in sync_master_data(db, get_settings().master_data_dir)] == ["unchanged"]
    row = db.scalars(select(MasterData)).one()
    assert (row.currency, row.is_active) == ("XAF", True)

    changed = tmp_path / "standard_figures.json"
    figures = json.loads((get_settings().master_data_dir / changed.name).read_text(encoding="utf-8"))
    next(r for r in figures["rates"] if r["key"] == "net_cost")["value"] = 1300  # the same version
    changed.write_text(json.dumps(figures), encoding="utf-8")
    with pytest.raises(TemplateChangedError, match="new version number"):
        sync_master_data(db, tmp_path)


def test_the_api_shows_the_master_data(plan: Plan) -> None:
    offered = plan.client.get("/master-data", headers=ME).json()
    assert [m["code"] for m in offered] == ["standard_figures"]
    one = plan.client.get(f"/master-data/{offered[0]['id']}", headers=ME).json()
    assert one["tables"]["area_norm"]["rows"]["rural_sparse"] == [40, 5]
    assert one["tables"]["vehicle"]["roads"]["truck_6t"] == ["paved", "dirt_road"]
    assert {r["key"] for r in one["rates"]} == {
        "teams_per_supervisor", "agent_day_cost", "supervisor_day_cost", "net_cost", "min_cost_saved",
    }  # fmt: skip
    assert plan.client.get("/master-data/md_nothere", headers=ME).status_code == 404


def test_a_new_plan_starts_from_the_master_data(plan: Plan) -> None:
    summary = plan.client.get(plan.url, headers=ME).json()
    assert summary["master_data_id"] is not None
    rates = plan.rates()
    net = rates["net_cost", None]
    assert (net["value"], net["default_value"], net["source"]) == (1250, 1250, "master_data")
    assert rates["people_per_household", None]["source"] == "template"


def test_a_figure_changed_for_one_plan_stays_in_that_plan(plan: Plan, db: Session) -> None:
    plan.story().build()
    plan.rate("net_cost", 1400, note="New supplier")
    assert plan.finals("Site Alpha 1", "commodity_cost") == [1166 * 1400]
    plan.rate("net_cost", None)  # back to the master data's figure
    rate = plan.rates()["net_cost", None]
    assert (rate["value"], rate["source"]) == (1250, "master_data")
    figures = db.scalars(select(MasterData)).one().definition
    assert next(r for r in figures["rates"] if r["key"] == "net_cost")["value"] == 1250


def test_costs_of_the_story(plan: Plan) -> None:
    """Site Alpha 1 is urban: 90 households a team-day. Site Beta 1 is rural: 70."""
    plan.story().build()
    costs = ("team_days", "days", "transport_cost", "staff_cost", "commodity_cost", "total_cost")
    # 12 trips x 2 x 10 km x 150 x 1.3; 2 x 6 days x 5,000 + 6 x 8,000; 1,166 nets x 1,250
    assert plan.finals("Site Alpha 1", *costs) == [5.17, 6, 46800, 108000, 1457500, 1612300]
    assert plan.finals("Site Beta 1", *costs) == [5.58, 6, 39000, 108000, 1218750, 1365750]


def test_a_preview_says_what_a_decision_costs(plan: Plan) -> None:
    """A tricycle for Site Alpha 1: 2 trips x 2 x 10 km x 300 x 1.3 = 15,600 instead of 46,800."""
    plan.story().build()
    issue = next(i for i in plan.issues("transport_suggestion") if "Site Alpha 1" in i["message"])
    seen = {t["field"]: (t["before"], t["after"]) for t in plan.preview(issue).json()["totals"]}
    assert seen["transport_cost"] == (85800, 85800 - 31200)
    assert seen["total_cost"] == (2978050, 2978050 - 31200)


# ---------------------------------------------------------------- plans made before L9
def test_a_plan_of_an_older_template_keeps_its_numbers(
    plan: Plan, session_factory: sessionmaker[Session]
) -> None:
    """Version 6 knew no master data and no costs: its plans stay as they were."""
    with session_factory() as db, db.begin():
        sync_templates(db, FIXTURES / "templates")
        old = db.scalars(select(CampaignTemplate).where(CampaignTemplate.version == 6)).one()
        sync_templates(db, get_settings().profiles_dir)  # v7 is the active one again
        row = db.get(Microplan, plan.plan_id)
        assert row is not None
        row.campaign_template_id, row.master_data_id = old.id, None
    plan.story().build()
    old_numbers = ("population", "households", "nets", "bales", "teams", "agents", "days", "trips")
    assert plan.finals("Site Alpha 1", *old_numbers) == [2331, 466, 1166, 24, 1, 2, 7, 12]
    assert "total_cost" not in plan.place("Site Alpha 1")["numbers"]
    assert "hh_per_team_day" in {key for key, _ in plan.rates()}


# ---------------------------------------------------------------- the figures the app ships
def test_the_shipped_standard_figures_are_complete() -> None:
    """The tests use their own copy (conftest.py); this checks the file the app really loads."""
    shipped = PROJECT_DIR / "app" / "master_data" / "standard_figures.json"
    figures = MasterDataDef.model_validate(json.loads(shipped.read_text(encoding="utf-8")))
    assert (figures.code, figures.label, figures.currency) == ("standard_figures", "Standard figures", "USD")
    profile = load_profile("llin_mass_campaign")
    assert missing_figures(profile, figures) == []
    # every value a file or a user can give has its row, so no formula is left without a figure
    for table, field in (("area_norm", "residence_type"), ("vehicle", "transport_mode"), ("road", "access")):
        assert set(profile.columns[field].values) <= set(figures.tables[table].rows), table
    assert {f.key: f.value for f in figures.rates}["min_cost_saved"] == 20  # in its own currency
