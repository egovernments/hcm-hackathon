"""Working out changes of the standard figures, together, as the user asked for them. Stores nothing."""

from __future__ import annotations

from math import floor
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.errors import InvalidInputError, NotFoundError
from app.services.assistant.desk import Desk, Proposal, ProposedChange, find_area
from app.services.planning.queries import RateRow, list_rates
from app.services.planning.rates import RateChange
from app.services.planning.try_out import try_rates

NETS = "nets"  # not a figure of the plan: a buffer
PEOPLE_PER_NET = "people_per_net"
ALTERNATIVES = 4  # to choose from, for one question
_DECIMALS = 4  # of a new figure: applied, it gives exactly what was tried


class OneChange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    figure: str = Field(
        max_length=200,
        description="key of a figure, as standard_figures gives it; or 'nets' for a buffer, with a percent",
    )
    area: str | None = Field(
        None, max_length=200, description="name of one health area; empty: the whole plan"
    )
    value: float | None = Field(None, description="the new value, if the planner said one")
    percent: float | None = Field(
        None, gt=-100, le=1000, description="or: this much more (10) or less (-10) than now, in %"
    )

    @model_validator(mode="after")
    def _one_of_them(self) -> OneChange:
        if (self.value is None) == (self.percent is None):
            raise ValueError("give a value or a percent, not both")
        if self.figure == NETS and self.percent is None:
            raise ValueError("for nets give a percent")
        return self


class TryChanges(BaseModel):
    model_config = ConfigDict(extra="forbid")
    changes: list[OneChange] = Field(min_length=1, max_length=20, description="worked out together")


def try_changes(desk: Desk, asked: TryChanges) -> dict[str, Any]:
    rows = list_rates(desk.session, desk.plan.id)
    wanted: dict[tuple[str, str | None], ProposedChange] = {}
    keep_their_own: set[str] = set()
    # What is said about one health area counts more than what is said about the whole plan.
    for one in sorted(asked.changes, key=lambda c: c.area is None):
        area = find_area(desk, one.area)
        key = PEOPLE_PER_NET if one.figure == NETS else one.figure
        of = {r.rate.location_id: r for r in rows if r.rate.key == key}
        if None not in of:
            raise NotFoundError(f"the plan has no figure {key!r}; standard_figures lists them")
        if area is not None:
            if (key, area.id) in wanted:
                raise InvalidInputError(f"{key} is asked for twice for {area.name}")
            wanted[key, area.id] = _change(one, of.get(area.id, of[None]), area.id, area.name, area.id in of)
            continue
        if (key, None) in wanted:
            raise InvalidInputError(f"{key} is asked for twice for the whole plan")
        wanted[key, None] = _change(one, of[None], None, None, True)
        for location_id, row in of.items():
            if location_id is None or (key, location_id) in wanted:
                continue
            if one.percent is None:
                keep_their_own.add(row.location_name or location_id)
            else:  # a health area with its own figure would not get "10% more" otherwise
                wanted[key, location_id] = _change(one, row, location_id, row.location_name, True)
    # The whole plan first, then its health areas.
    changes = [
        c
        for c in sorted(wanted.values(), key=lambda c: (c.key, c.area is not None, c.area or ""))
        if c.value != c.before
    ]
    if not changes:
        return {"saved": False, "changes": "none: the figures are like this already"}
    tried = try_rates(desk.session, desk.plan, [RateChange(c.key, c.location_id, c.value) for c in changes])
    _keep(desk, Proposal(changes, tried.totals))
    return {
        "saved": False,
        "changes": [in_words(c) for c in changes],
        **({"these_health_areas_keep_their_own_figure": sorted(keep_their_own)} if keep_their_own else {}),
        "money_is_in": tried.currency,
        "totals_of_the_whole_plan": [
            {
                "label": t.label,
                "unit": t.unit,
                "now": t.before,
                "then": t.after,
                "difference": round(t.after - t.before, 2),
            }
            for t in tried.totals
            if t.after != t.before
        ],
    }


def in_words(change: ProposedChange) -> str:
    figure = f"{change.key.replace('_', ' ').replace('.', ', ')} {change.before:.4g} → {change.value:.4g}"
    if change.more_nets_percent is not None:
        kind = "more" if change.more_nets_percent > 0 else "fewer"
        figure = f"{abs(change.more_nets_percent):g}% {kind} nets ({figure})"
    return f"{change.area or 'The whole plan'}: {figure}"


def _change(
    one: OneChange, now: RateRow, location_id: str | None, area: str | None, has_own: bool
) -> ProposedChange:
    before = float(now.rate.value)
    is_buffer = one.figure == NETS
    return ProposedChange(
        key=now.rate.key,
        location_id=location_id,
        area=area,
        unit=now.rate.unit,
        before=before,
        value=_new_value(one, before),
        undo=before if has_own else None,
        more_nets_percent=one.percent if is_buffer else None,
    )


def _new_value(one: OneChange, before: float) -> float:
    if one.value is not None:
        return round(one.value, _DECIMALS)
    share = 1 + (one.percent or 0) / 100
    if share == 1:
        return before
    if one.figure != NETS:
        return round(before * share, _DECIMALS)
    # The plan has no figure for a buffer, so fewer people share a net. Down: never fewer nets than asked for.
    steps = 10**_DECIMALS
    return float(floor(steps * before / share) / steps)


def _keep(desk: Desk, proposal: Proposal) -> None:
    if any(p.changes == proposal.changes for p in desk.proposals):
        return
    if len(desk.proposals) == ALTERNATIVES:
        raise InvalidInputError(f"at most {ALTERNATIVES} alternatives for one question")
    desk.proposals.append(proposal)
