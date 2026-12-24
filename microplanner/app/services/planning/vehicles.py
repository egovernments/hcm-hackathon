"""The vehicles a site could use, with their trips and cost (docs/L9_master_data_and_cost.md, §5)."""

from __future__ import annotations

from sqlalchemy.orm import Session

from app.adapters.db.models import LocationLevel, Microplan
from app.core.errors import InvalidInputError
from app.services.mapping.sheets import plan_profile
from app.services.master_data import plan_master_data
from app.services.planning.commands import get_location
from app.services.planning.fields import PlanFields
from app.services.planning.rates import RateBook
from app.services.planning.store import load_values
from app.services.suggestions.vehicles import VehicleOption, ranked, roads_of, vehicle_options, vehicles_of


def site_vehicles(session: Session, plan: Microplan, site_id: str) -> list[VehicleOption]:
    """Every vehicle of the plan's rates, with the site's bales, access, depot distance and rates.

    Allowed ones first, then the cheapest. Changes nothing.
    """
    site = get_location(session, plan.id, site_id)
    if site.level is not LocationLevel.SITE:
        raise InvalidInputError("only a site has a vehicle")
    fields = PlanFields(plan_profile(session, plan))
    rates = RateBook.load(session, plan.id)
    options = vehicle_options(
        load_values(session, plan.id, [site.id]).get(site.id, {}),
        vehicles_of(rates.at(None)),
        formulas=fields.formulas(LocationLevel.SITE),
        rates=rates.at(site.parent_id),
        unit_of=fields.unit,
        roads=roads_of(plan_master_data(session, plan)),
    )
    return ranked(options)
