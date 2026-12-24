"""Where the user meets an issue, and what the field team is asked about it (docs/database.md, Ch 11.10).

The line between the two steps: can the planner answer it at the desk, without calling or visiting anyone?
Then it is a *decision*. Everything that rests on an estimate or on what a place is really like is a
*suggestion*: a list to check on the ground.
"""

from __future__ import annotations

from enum import StrEnum

from app.services.buildings.camp_issues import ADD, CLOSER, LOW, MOVE
from app.services.buildings.gaps import MISSED, NOT_IN_PLAN
from app.services.outside_data.checks import AREA_GAP, MISSING, VILLAGE_GAP
from app.services.planning.issues import ASSUMED, OLD_DISTANCE, TRANSPORT, ZERO_DEPOT
from app.services.planning.last_places import LAST_PLACE


class Step(StrEnum):
    DECISION = "decision"
    SUGGESTION = "suggestion"


SUGGESTIONS = {
    MISSED: "Do people live here? If yes: the name of the village and how many people live in it.",
    NOT_IN_PLAN: "Do people live in these villages? If yes: how many, and which site can serve them.",
    ADD: "Is there a safe place for a camp here, and can the villages reach it?",
    MOVE: "Can the camp stand at the new place, and can the villages reach it?",
    CLOSER: "Is there a good road from the village to the closer site?",
    LOW: "Which villages can't reach their site, and where could a camp stand?",
    TRANSPORT: "Is this vehicle available for the site, and can it use the road?",
    AREA_GAP: "Is a village missing in this health area, or counted twice?",
    OLD_DISTANCE: "How many kilometres is it by road from the village to its new site?",
}
_DECISIONS = {
    VILLAGE_GAP: "How many people live in this village?",
    MISSING: "Does this village exist? If yes: how many people live there.",
    ASSUMED: "Which vehicle does each of these sites have?",
    LAST_PLACE: "Does the site still stand at this place?",
    ZERO_DEPOT: "How many kilometres is it by road from the depot to each of these sites?",
}
ANYTHING_ELSE = "Is this right? If not: what is the right value."


def step_of(rule: str) -> Step:
    return Step.SUGGESTION if rule in SUGGESTIONS else Step.DECISION


def find_out(rule: str) -> str:
    """The question for the people on the ground."""
    return SUGGESTIONS.get(rule) or _DECISIONS.get(rule) or ANYTHING_ELSE
