"""The suggestions for sites and camps, for the user to decide (docs/database.md, Ch 10.9 and 11.2)."""

from __future__ import annotations

from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.adapters.db.models import Issue, IssueSeverity, IssueStatus, IssueType
from app.core.config import get_settings
from app.services.buildings.camps import Advice, Camp, Closer, Move, Refused, Spot, advise
from app.services.buildings.flat import Metres
from app.services.buildings.gaps import Group
from app.services.buildings.load import SITE_REACH
from app.services.buildings.owners import Owners
from app.services.buildings.picture import Picture
from app.services.issues.commands import NewIssue
from app.services.issues.wording import some
from app.services.planning.rates import RateBook
from app.utils.text import norm

CLOSER = "closer_site"
MOVE = "move_site"
ADD = "add_booth"
LOW = "low_site_coverage"
UNPLACED = "site_without_position"
RULES = (CLOSER, MOVE, ADD, LOW, UNPLACED)
HAVE_A_NEXT_BEST = (CLOSER, MOVE, ADD)  # when the user says no, there may be another answer


def read_refused(session: Session, picture: Picture) -> Refused:
    stmt = select(Issue.rule, Issue.evidence, func.ST_Y(Issue.map_point), func.ST_X(Issue.map_point)).where(
        Issue.microplan_id == picture.dataset.microplan_id,
        Issue.rule.in_(HAVE_A_NEXT_BEST),
        Issue.status == IssueStatus.REJECTED.value,
    )
    camps, closer, moves = [], set(), set()
    no_camp_for: set[str] = set()
    for rule, evidence, latitude, longitude in session.execute(stmt):
        if rule == ADD:
            camps.append((latitude, longitude))
            no_camp_for.update(v["location_id"] for v in evidence["villages"])
        elif rule == CLOSER:
            closer.add((evidence["village_id"], evidence["site_id"]))
        else:
            moves.add(evidence["site_id"])
    return Refused(picture.flat.metres(camps), no_camp_for, closer, moves)


def ask_for_advice(
    session: Session,
    picture: Picture,
    owners: Owners,
    *,
    middles: Metres,
    groups: list[Group],
    rates: RateBook,
    extra: int,
) -> Advice:
    return advise(
        picture,
        owners,
        middles=middles,
        groups=groups,
        reach_km={v.area_id: rates.at(v.area_id)[SITE_REACH] for v in picture.villages},
        refused=read_refused(session, picture),
        extra=extra,
        worth_moving=get_settings().min_camp_people,
    )


def worth_adding(advice: Advice) -> list[Camp]:
    """As long as every further camp brings enough people."""
    gains = [sum(c.gain for c in camps) for camps in advice.steps]
    count = 0
    while count + 1 < len(gains) and gains[count + 1] - gains[count] >= get_settings().min_camp_people:
        count += 1
    return advice.steps[count]


def spot_name(spot: Spot) -> str:
    """Also the first name of a camp there."""
    if isinstance(spot.inside, Group):
        near = spot.inside.nearest
        return f"near {near.name}, {spot.inside.distance_km} km {spot.inside.direction}" if near else "new"
    return spot.inside.name


# ---------------------------------------------------------------- issues
def camp_issues(picture: Picture, advice: Advice, rates: RateBook) -> list[NewIssue]:
    camps = worth_adding(advice)
    return [
        *_unplaced(picture),
        *(_closer(picture, c, rates) for c in advice.closer),
        *(_move(picture, m, rates) for m in advice.moves),
        *(_add(picture, c, rates) for c in camps),
        *_low(advice, camps),
    ]


def _unplaced(picture: Picture) -> list[NewIssue]:
    used = {v.site_id for v in picture.villages}
    sites = [s for s in picture.sites.values() if s.at is None and s.id in used]
    if not sites:
        return []
    return [
        NewIssue(
            type=IssueType.INFO,
            severity=IssueSeverity.INFO,
            rule=UNPLACED,
            message=(
                f"The position of {len(sites)} site(s) is not known: {some(s.name for s in sites)}. "
                "Choose the village each one stands in, or put it on the map, to see who is too far away."
            ),
            dedupe_key=UNPLACED,
            evidence={"site_count": len(sites), "location_ids": [s.id for s in sites]},
        )
    ]


def _suggestion(rule: str, key: str, message: str, **more: Any) -> NewIssue:
    return NewIssue(
        type=IssueType.SUGGESTION,
        severity=IssueSeverity.INFO,
        rule=rule,
        message=message,
        dedupe_key=f"{rule}:{key}",
        **more,
    )


def _closer(picture: Picture, c: Closer, rates: RateBook) -> NewIssue:
    old, reach = picture.sites[c.village.site_id], rates.at(c.village.area_id)[SITE_REACH]
    return _suggestion(
        CLOSER,
        f"{c.village.id}:{c.site.id}",
        f"{c.village.name}: {c.then:,.0f} of {c.village.people:,.0f} people are within {reach:g} km of "
        f"{c.site.name}, but only {c.now:,.0f} of {old.name}. Accept to let {c.site.name} serve it.",
        location_id=c.village.id,
        evidence={
            "village_id": c.village.id,
            "site_id": c.site.id,
            "people_in_reach": round(c.now),
            "people_in_reach_then": round(c.then),
            "reach_km": reach,
        },
        suggested_fix={
            "command": "move_settlement",
            "location_id": c.village.id,
            "served_by_id": c.site.id,
        },
    )


def _where(picture: Picture, spot: Spot) -> dict[str, Any]:
    """In the village, so that the site follows it; else as a pin."""
    if not isinstance(spot.inside, Group) and spot.inside.at:
        return {"located_in_id": spot.inside.id}
    return _position(picture, spot)


def _position(picture: Picture, spot: Spot) -> dict[str, Any]:
    latitude, longitude = picture.flat.position(spot.at)
    return {"latitude": round(latitude, 6), "longitude": round(longitude, 6)}


def _move(picture: Picture, m: Move, rates: RateBook) -> NewIssue:
    reach, to = rates.at(m.site.area_id)[SITE_REACH], spot_name(m.to)
    where = _where(picture, m.to)
    return _suggestion(
        MOVE,
        f"{m.site.id}:{where.get('located_in_id') or to}",
        f"{m.site.name}: {m.now:,.0f} people of its villages live within {reach:g} km. If this camp stood "
        f"somewhere else, it would be {m.then:,.0f}. Place: {to}. Accept to move it.",
        location_id=m.site.id,
        evidence={
            "site_id": m.site.id,
            "to": to,
            **_position(picture, m.to),
            "people_in_reach": round(m.now),
            "people_in_reach_then": round(m.then),
            "reach_km": reach,
        },
        suggested_fix={"command": "set_position", "location_id": m.site.id, **where},
        at=picture.flat.position(m.to.at),
    )


def _add(picture: Picture, camp: Camp, rates: RateBook) -> NewIssue:
    reach, place = rates.at(camp.area_id)[SITE_REACH], spot_name(camp.spot)
    where = _where(picture, camp.spot)
    names = [f"{v.name} ({people:,.0f})" for v, people in camp.serves]
    return _suggestion(
        ADD,
        where.get("located_in_id") or f"{where['latitude']:.3f},{where['longitude']:.3f}",
        f"An extra camp would bring {camp.gain:,.0f} more people within {reach:g} km. Place: {place}. "
        f"It would serve {some(names)}. Accept to add it and move these villages to it; teams, bales and "
        "trips are calculated again.",
        location_id=camp.area_id,
        evidence={
            "place": place,
            **_position(picture, camp.spot),
            "people_gained": round(camp.gain),
            "villages": [
                {"location_id": v.id, "name": v.name, "people_in_reach": round(people)}
                for v, people in camp.serves
            ],
            "reach_km": reach,
        },
        suggested_fix={
            "command": "add_site",
            "name": _free_name(picture, f"Camp {place}", camp.area_id),
            "health_area_id": camp.area_id,
            **where,
            "is_temporary": True,
            "serves": [v.id for v, _ in camp.serves],
        },
        at=picture.flat.position(camp.spot.at),
    )


def _free_name(picture: Picture, name: str, area_id: str) -> str:
    taken = {norm(s.name) for s in picture.sites.values() if s.area_id == area_id}
    number, free = 1, name
    while norm(free) in taken:
        number += 1
        free = f"{name} {number}"
    return free


def _low(advice: Advice, camps: list[Camp]) -> list[NewIssue]:
    if not advice.people or advice.in_reach / advice.people >= get_settings().min_site_coverage:
        return []
    then = advice.improved + sum(c.gain for c in camps)
    message = f"{advice.in_reach / advice.people:.0%} of the people live in reach of their site"
    if then > advice.in_reach:
        message += f"; {then / advice.people:.0%} if you accept every suggestion about sites"
    message += "."
    return [
        NewIssue(
            type=IssueType.INFO,
            severity=IssueSeverity.INFO,
            rule=LOW,
            message=message,
            dedupe_key=LOW,
            evidence={
                "people": round(advice.people),
                "in_reach": round(advice.in_reach),
                "in_reach_then": round(then),
            },
        )
    ]
