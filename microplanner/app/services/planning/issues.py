"""The checks of L4 and the issues they raise (docs/database.md, Ch 11.2)."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import asdict
from typing import Any

from sqlalchemy import ColumnElement, and_, exists, func, literal, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Session, aliased

from app.adapters.db.models import (
    IssueSeverity,
    IssueType,
    Location,
    LocationLevel,
    LocationValue,
    Microplan,
)
from app.domain.profile import RateCheck
from app.services.buildings.checks import check_buildings
from app.services.calculation.numbers import NO_CODE
from app.services.issues.commands import NOT_CALCULATED, NewIssue, raise_issue, sync_issues
from app.services.issues.wording import finding_key, some
from app.services.master_data import plan_master_data
from app.services.outside_data.checks import check_sources
from app.services.outside_data.file_positions import check_file_positions
from app.services.planning import area_types
from app.services.planning.fields import LEVELS_WITH_NUMBERS, PlanFields
from app.services.planning.last_places import close_answered
from app.services.planning.positions import follow_villages
from app.services.planning.rates import RateBook
from app.services.planning.store import as_number, load_values
from app.services.planning.tree import Tree
from app.services.suggestions.vehicles import (
    COST,
    MODE,
    TRIPS,
    VehicleOption,
    better_vehicle,
    ranked,
    roads_of,
    vehicle_options,
)

DUPLICATE = "duplicate_settlement"
SITE_VALUES = "site_values_differ"
BAD_POINT = "point_unusable"
NOT_POSITIVE = "population_not_positive"
FILE_RATE = "file_rate_differs"
TRANSPORT = "transport_suggestion"
ASSUMED = "default_value_used"
EMPTY_SITE = "site_without_villages"
OLD_DISTANCE = "distance_to_old_site"
ZERO_DEPOT = "depot_distance_zero"
DEPOT = "depot_distance_km"
# Raised once by a rebuild; only the user closes them.
LOST = "user_numbers_lost"
LOST_CHANGES = "user_changes_lost"
TREE_RULES = (DUPLICATE, SITE_VALUES, BAD_POINT)
NUMBER_RULES = (
    NOT_POSITIVE,
    NOT_CALCULATED,
    FILE_RATE,
    TRANSPORT,
    ASSUMED,
    EMPTY_SITE,
    OLD_DISTANCE,
    ZERO_DEPOT,
    *area_types.RULES,
)

DISTANCE = "distance_to_site_km"
KEPT_IN_EVIDENCE = 100
RATE_TOLERANCE = 0.02  # rounding each village explains less than this
# A cheaper vehicle is proposed when it saves the template's ``min_trips_saved`` trips, or enough
# transport cost: the plan's ``min_cost_saved`` (master data, its currency), else the template's, else this.
MIN_COST_SAVED = 20


def _warning(
    rule: str, message: str, about: Iterable[str], evidence: dict[str, Any], **more: Any
) -> NewIssue:
    return NewIssue(
        type=IssueType.PROBLEM,
        severity=IssueSeverity.WARNING,
        rule=rule,
        message=message,
        dedupe_key=finding_key(rule, about),
        evidence=evidence,
        **more,
    )


# ---------------------------------------------------------------- after a build
def check_tree(session: Session, microplan_id: str, tree: Tree) -> None:
    sync_issues(
        session,
        microplan_id,
        [*_duplicates(tree), *_site_values(tree), *_bad_points(tree)],
        rules=TREE_RULES,
    )


def _duplicates(tree: Tree) -> list[NewIssue]:
    """Kept twice and counted twice. The same village in two sheets is reported by L2."""
    if not tree.duplicates:
        return []
    names = [
        f"{tree.places[ids[0]].name} ({len(ids)} times in {_parent_name(tree, ids[0])})"
        for ids in tree.duplicates
    ]
    return [
        _warning(
            DUPLICATE,
            f"{len(names)} village(s) stand more than once in a sheet, so their people count more than "
            f"once: {some(names)}. If it is one village, remove a row and upload the file again.",
            (i for ids in tree.duplicates for i in ids),
            {"village_count": len(names), "location_ids": tree.duplicates[:KEPT_IN_EVIDENCE]},
        )
    ]


def _parent_name(tree: Tree, place_id: str) -> str:
    parent_id = tree.places[place_id].parent_id
    return tree.places[parent_id].name if parent_id else ""


def _site_values(tree: Tree) -> list[NewIssue]:
    if not tree.site_conflicts:
        return []
    found = [
        {
            "location_id": site,
            "field": name,
            "used": tree.cells[site][name].value,
            "in_file": values,
        }
        for site, fields in tree.site_conflicts.items()
        for name, values in fields.items()
    ]
    names = [
        f"{tree.places[f['location_id']].name}: {' / '.join(map(str, f['in_file']))} (used: {f['used']})"
        for f in found
    ]
    return [
        _warning(
            SITE_VALUES,
            f"{len(tree.site_conflicts)} site(s) have more than one value in the rows of their villages: "
            f"{some(names)}. Change the value of the site if another one is right.",
            (f"{f['location_id']}:{f['field']}:{sorted(map(str, f['in_file']))}" for f in found),
            {"site_count": len(tree.site_conflicts), "values": found[:KEPT_IN_EVIDENCE]},
        )
    ]


def _bad_points(tree: Tree) -> list[NewIssue]:
    if not tree.bad_points:
        return []
    names = [tree.places[i].name for i in tree.bad_points]
    return [
        _warning(
            BAD_POINT,
            f"{len(names)} village(s) have coordinates that can't be right: {some(names)}. "
            "They are planned without a position.",
            tree.bad_points,
            {"village_count": len(names), "location_ids": tree.bad_points[:KEPT_IN_EVIDENCE]},
        )
    ]


def report_lost_numbers(session: Session, microplan_id: str, lost: list[dict[str, Any]]) -> None:
    """What a user typed for a place that a rebuild did not find again. Never dropped silently."""
    if not lost:
        return
    names = [f"{x['place']}: {x['field']} = {x['value']}" for x in lost]
    raise_issue(
        session,
        microplan_id,
        _warning(
            LOST,
            f"{len(lost)} number(s) you set belong to places that are no longer in the files: "
            f"{some(names)}. Set them again if the place only has another name now.",
            (f"{x['location_id']}:{x['field']}" for x in lost),
            {"value_count": len(lost), "values": lost[:KEPT_IN_EVIDENCE]},
        ),
    )


def report_lost_changes(session: Session, microplan_id: str, lost: list[dict[str, Any]]) -> None:
    """Places a user added or moved, which need a health area or a site that the files no longer have."""
    if not lost:
        return
    names = [
        f"{x['place']} (added in {x['health_area']})"
        if x["change"] == "added"
        else f"{x['place']} (moved to {x['site']})"
        for x in lost
    ]
    raise_issue(
        session,
        microplan_id,
        _warning(
            LOST_CHANGES,
            f"{len(lost)} place(s) you added or moved need a health area or site that is no longer in the "
            f"files, so the change is gone: {some(names)}. Make it again if it is still right.",
            names,
            {"change_count": len(lost), "changes": lost[:KEPT_IN_EVIDENCE]},
        ),
    )


# ---------------------------------------------------------------- after every change
def check_numbers(session: Session, microplan_id: str, fields: PlanFields, rates: RateBook) -> None:
    session.flush()
    found = [
        *_not_positive(session, microplan_id),
        *_not_calculated(session, microplan_id, fields),
        *(i for check in fields.profile.rate_checks for i in _file_rate(session, microplan_id, check, rates)),
        *_assumed(session, microplan_id, fields),
        *_zero_depot(session, microplan_id),
        *area_types.area_type_issues(session, microplan_id, fields),
        *_transport(session, microplan_id, fields, rates),
        *_empty_sites(session, microplan_id),
        *_old_distances(session, microplan_id),
    ]
    sync_issues(session, microplan_id, found, rules=NUMBER_RULES)
    check_file_positions(session, microplan_id)
    check_sources(session, microplan_id)
    follow_villages(session, microplan_id)
    close_answered(session, microplan_id)
    check_buildings(session, microplan_id, rates)


def _not_positive(session: Session, microplan_id: str) -> list[NewIssue]:
    stmt = (
        select(Location.id, Location.name)
        .join(LocationValue, LocationValue.location_id == Location.id)
        .where(
            Location.microplan_id == microplan_id,
            Location.level == LocationLevel.SETTLEMENT,
            LocationValue.field == "population",
            LocationValue.final_value <= literal(0, JSONB),
        )
        .order_by(Location.name, Location.id)
    )
    places = session.execute(stmt).all()
    if not places:
        return []
    return [
        _warning(
            NOT_POSITIVE,
            f"{len(places)} village(s) have no people: {some(name for _, name in places)}. "
            "They get no nets. Set the population if it is wrong.",
            (id_ for id_, _ in places),
            {"village_count": len(places), "location_ids": [id_ for id_, _ in places][:KEPT_IN_EVIDENCE]},
            field="population",
        )
    ]


def _has_villages() -> ColumnElement[bool]:
    """For a query about sites."""
    village = aliased(Location)
    return exists().where(village.served_by_id == Location.id)


def _empty_sites(session: Session, microplan_id: str) -> list[NewIssue]:
    stmt = (
        select(Location.id, Location.name)
        .where(Location.microplan_id == microplan_id, Location.level == LocationLevel.SITE, ~_has_villages())
        .order_by(Location.name, Location.id)
    )
    sites = session.execute(stmt).all()
    if not sites:
        return []
    return [
        _warning(
            EMPTY_SITE,
            f"{len(sites)} site(s) serve no village, so nothing is planned there: "
            f"{some(name for _, name in sites)}. Move a village to each, or remove the ones you added.",
            (id_ for id_, _ in sites),
            {"site_count": len(sites), "location_ids": [id_ for id_, _ in sites][:KEPT_IN_EVIDENCE]},
        )
    ]


def _old_distances(session: Session, microplan_id: str) -> list[NewIssue]:
    """A user moved the village; the distance in the file is the one to the site it had before."""
    stmt = (
        select(Location.id, Location.name)
        .join(LocationValue, LocationValue.location_id == Location.id)
        .where(
            Location.microplan_id == microplan_id,
            Location.moved_by.is_not(None),
            LocationValue.field == DISTANCE,
            LocationValue.updated_by.is_(None),
        )
        .order_by(Location.name, Location.id)
    )
    places = session.execute(stmt).all()
    if not places:
        return []
    return [
        _warning(
            OLD_DISTANCE,
            f"{len(places)} village(s) have another site now, but still the distance to the old one: "
            f"{some(name for _, name in places)}. Set the distance to the new site.",
            (id_ for id_, _ in places),
            {"village_count": len(places), "location_ids": [id_ for id_, _ in places][:KEPT_IN_EVIDENCE]},
            field=DISTANCE,
        )
    ]


def _not_calculated(session: Session, microplan_id: str, fields: PlanFields) -> list[NewIssue]:
    missing: list[dict[str, str]] = []
    for level in LEVELS_WITH_NUMBERS:
        outputs = {f.output for f in fields.formulas(level)}
        value = and_(
            LocationValue.location_id == Location.id,
            LocationValue.field.in_(outputs),
            LocationValue.computed_value.is_not(None),
        )
        stmt = (
            select(Location.id, Location.name, func.array_agg(LocationValue.field))
            .outerjoin(LocationValue, value)
            .where(Location.microplan_id == microplan_id, Location.level == level)
            .group_by(Location.id)
            .having(func.count(LocationValue.id) < len(outputs))
            .order_by(Location.name, Location.id)
        )
        if level is LocationLevel.SITE:
            stmt = stmt.where(_has_villages())
        for id_, name, done in session.execute(stmt):
            missing += [{"location_id": id_, "name": name, "field": f} for f in sorted(outputs - set(done))]
    if not missing:
        return []
    names = [f"{m['name']}: {m['field']}" for m in missing]
    return [
        NewIssue(
            type=IssueType.PROBLEM,
            severity=IssueSeverity.BLOCKING,
            rule=NOT_CALCULATED,
            message=(
                f"{len(missing)} number(s) can't be calculated: {some(names)}. "
                "A value or a rate they need is missing."
            ),
            dedupe_key=finding_key(NOT_CALCULATED, (f"{m['location_id']}:{m['field']}" for m in missing)),
            evidence={"value_count": len(missing), "values": missing[:KEPT_IN_EVIDENCE]},
        )
    ]


def _file_rate(session: Session, microplan_id: str, check: RateCheck, rates: RateBook) -> list[NewIssue]:
    """The file's own households show the rate it was made with. One question, not one per village."""
    whole, part = aliased(LocationValue), aliased(LocationValue)
    of, submitted = as_number(whole.file_value), as_number(part.file_value)
    stmt = (
        select(Location.parent_id, func.count(), func.sum(of), func.sum(submitted))
        .join(whole, and_(whole.location_id == Location.id, whole.field == check.of))
        .join(part, and_(part.location_id == Location.id, part.field == check.field))
        .where(
            Location.microplan_id == microplan_id,
            Location.level == LocationLevel.SETTLEMENT,
            of > 0,
            submitted > 0,
        )
        .group_by(Location.parent_id)
    )
    villages, total, in_file, ours = 0, 0.0, 0.0, 0.0
    for area_id, count, area_total, area_submitted in session.execute(stmt):
        villages += count
        total += float(area_total)
        in_file += float(area_submitted)
        ours += float(area_total) / rates.at(area_id)[check.rate]
    if not villages:
        return []
    fits, used = round(total / in_file, 2), round(total / ours, 2)
    if abs(in_file - ours) <= RATE_TOLERANCE * ours:
        return []
    label = check.rate.replace("_", " ")
    return [
        NewIssue(
            type=IssueType.PROBLEM,
            severity=IssueSeverity.WARNING,
            rule=FILE_RATE,
            message=(
                f"The {check.field} in the file fit {fits:g} {label}, the plan uses {used:g}. "
                f"Over {villages} village(s) that is {in_file:,.0f} in the file and {ours:,.0f} in the plan. "
                f"Accept to use {fits:g}."
            ),
            # Rejected once = rejected for this pair, not for another file or another rate.
            dedupe_key=f"{FILE_RATE}:{check.rate}:{fits:g}:{used:g}",
            field=check.field,
            evidence={
                "rate": check.rate,
                "fits_the_file": fits,
                "used": used,
                "village_count": villages,
                "in_file": in_file,
                "in_plan": round(ours),
            },
            suggested_fix={"command": "set_assumption", "key": check.rate, "value": fits},
        )
    ]


def _zero_depot(session: Session, microplan_id: str) -> list[NewIssue]:
    """Sites that need trips but are 0 km from the depot: their transport would cost nothing. Often the file
    has the real distance elsewhere (a total row) and 0 on the village rows. A user who sets 0 means it."""
    depot, trips = aliased(LocationValue), aliased(LocationValue)
    stmt = (
        select(Location.id, Location.name)
        .join(depot, and_(depot.location_id == Location.id, depot.field == DEPOT))
        .join(trips, and_(trips.location_id == Location.id, trips.field == "trips"))
        .where(
            Location.microplan_id == microplan_id,
            Location.level == LocationLevel.SITE,
            depot.updated_by.is_(None),
            as_number(depot.final_value) == 0,
            as_number(trips.final_value) > 0,
        )
        .order_by(Location.name, Location.id)
    )
    sites = session.execute(stmt).all()
    if not sites:
        return []
    return [
        _warning(
            ZERO_DEPOT,
            f"{len(sites)} site(s) are 0 km from the depot, so bringing their stock costs nothing: "
            f"{some(name for _, name in sites)}. Set the real distance for each, or keep 0 if the stock is "
            "already at the site.",
            (id_ for id_, _ in sites),
            {"site_count": len(sites), "location_ids": [id_ for id_, _ in sites][:KEPT_IN_EVIDENCE]},
            field=DEPOT,
        )
    ]


def _assumed(session: Session, microplan_id: str, fields: PlanFields) -> list[NewIssue]:
    """The file says nothing the plan can calculate with, so the template's default counts: say so."""
    found = []
    for field, column in fields.from_file(LocationLevel.SITE).items():
        if column.default is None:
            continue
        stmt = (
            select(Location.id, Location.name, LocationValue.file_value, LocationValue.flags)
            .join(LocationValue, and_(LocationValue.location_id == Location.id, LocationValue.field == field))
            .where(
                Location.microplan_id == microplan_id,
                Location.level == LocationLevel.SITE,
                Location.added_by.is_(None),
                LocationValue.updated_by.is_(None),
                _has_villages(),
            )
            .order_by(Location.name, Location.id)
        )
        sites = session.execute(stmt).all()
        assumed = [(id_, name, text) for id_, name, text, flags in sites if text is None or NO_CODE in flags]
        if not assumed:
            continue
        label = field.replace("_", " ")
        names = [f'{name} ("{text}")' if text else name for _, name, text in assumed]
        found.append(
            NewIssue(
                # No file has it for any site: that is how this campaign plans, not a hole in the data.
                type=IssueType.INFO if len(assumed) == len(sites) else IssueType.PROBLEM,
                severity=IssueSeverity.INFO if len(assumed) == len(sites) else IssueSeverity.WARNING,
                rule=ASSUMED,
                message=(
                    f"{len(assumed)} site(s) have no {label} that the plan knows, so {column.default} is "
                    f"assumed: {some(names)}. Set the right one for each."
                ),
                dedupe_key=finding_key(ASSUMED, (f"{field}:{id_}" for id_, *_ in assumed)),
                field=field,
                evidence={
                    "site_count": len(assumed),
                    "assumed": column.default,
                    "location_ids": [id_ for id_, *_ in assumed][:KEPT_IN_EVIDENCE],
                },
            )
        )
    return found


def _transport(session: Session, microplan_id: str, fields: PlanFields, rates: RateBook) -> list[NewIssue]:
    """A vehicle that can use the site's access and needs far fewer trips or costs far less (L9, §5)."""
    rule = fields.profile.suggestion_rules.get("transport")
    if not rule:
        return []
    stmt = (
        select(Location.id, Location.name, Location.parent_id)
        .where(Location.microplan_id == microplan_id, Location.level == LocationLevel.SITE)
        .order_by(Location.name, Location.id)
    )
    sites = session.execute(stmt).all()
    values = load_values(session, microplan_id, [id_ for id_, *_ in sites])
    plan = session.get(Microplan, microplan_id)
    roads = roads_of(plan_master_data(session, plan) if plan else None)
    formulas = fields.formulas(LocationLevel.SITE)
    found = []
    for id_, name, area_id in sites:
        site = {f: v.final_value for f, v in values.get(id_, {}).items()}
        if any(site.get(f) is None for f in ("bales", MODE, TRIPS)):
            continue
        options = vehicle_options(
            values[id_],
            rule["candidates"],
            formulas=formulas,
            rates=rates.at(area_id),
            unit_of=fields.unit,
            roads=roads,
        )
        better = better_vehicle(
            options,
            site[TRIPS],
            site.get(COST),
            min_trips_saved=rule["min_trips_saved"],
            min_cost_saved=rates.at(area_id).get(
                "min_cost_saved", rule.get("min_cost_saved", MIN_COST_SAVED)
            ),
        )
        if better is not None:
            found.append(_transport_issue(id_, name, site, better, options))
    return found


def _transport_issue(
    site_id: str, name: str, site: dict[str, Any], better: VehicleOption, options: list[VehicleOption]
) -> NewIssue:
    message = (
        f"{name}: {site['bales']:g} bales by {site[MODE]} = {site[TRIPS]:g} trips; "
        f"{better.vehicle} needs {better.trips:g}"
    )
    if better.transport_cost is not None and site.get(COST) is not None:
        message += f", transport cost {better.transport_cost:,.0f} instead of {site[COST]:,.0f}"
    return NewIssue(
        type=IssueType.SUGGESTION,
        severity=IssueSeverity.INFO,
        rule=TRANSPORT,
        message=message + ".",
        dedupe_key=f"{TRANSPORT}:{site_id}",
        location_id=site_id,
        field=MODE,
        evidence={
            "bales": site["bales"],
            "current": {"vehicle": site[MODE], "trips": site[TRIPS], "transport_cost": site.get(COST)},
            "proposed": {
                "vehicle": better.vehicle,
                "trips": better.trips,
                "transport_cost": better.transport_cost,
            },
            "options": [asdict(o) for o in ranked(options)],
        },
        suggested_fix={
            "command": "set_override",
            "location_id": site_id,
            "field": MODE,
            "value": better.vehicle,
        },
    )
