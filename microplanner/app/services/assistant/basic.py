"""The most common questions, answered without the AI: by their words, with the same tools."""

from __future__ import annotations

import re
from typing import Any

from app.services.assistant.desk import Desk
from app.services.assistant.tools import TOOLS, use
from app.utils.text import norm

EXAMPLES = (
    "Which areas have the biggest gap?",
    "What does the plan cost?",
    "What do I still have to decide?",
    "Add 10% more nets",
)
ONLY_THESE = "The AI is not available now. Without it I can answer: " + " ".join(EXAMPLES)
WORKED_OUT = "This is what it would change. Nothing is saved yet."
_MORE_NETS = re.compile(
    r"(\d+(?:\.\d+)?) ?(?:%|percent).*?(?: (?:in|for|to) (?!the plan|case)(?P<area>[^?.!]+))?[?.!]?$"
)
SHOWN = 3


def answer(desk: Desk, question: str) -> tuple[str, list[str]]:
    """The text, and what was looked at."""
    asked = norm(question)
    if any(w in asked for w in ("buffer", "reserve", "more nets", "extra nets")) and (
        found := _MORE_NETS.search(question.strip())
    ):
        change = {"figure": "nets", "percent": float(found[1]), "area": _area(found["area"])}
        return _say(desk, "try_changes", {"changes": [change]}, _change)
    if "gap" in asked or "differ" in asked:
        return _say(desk, "population_gaps", {}, _gaps)
    if any(w in asked for w in ("open", "decide", "left to do", "still")):
        return _say(desk, "open_questions", {}, _questions)
    if any(w in asked for w in ("cost", "how many", "how much", "total")):
        return _say(desk, "plan_numbers", {}, _totals)
    return ONLY_THESE, []


def _area(words: str | None) -> str | None:
    """ "in the whole plan" is no health area."""
    return None if words is None or norm(words).startswith(("the whole", "stock")) else words.strip()


def _say(desk: Desk, tool: str, given: dict[str, Any], words: Any) -> tuple[str, list[str]]:
    worked, result = use(desk, tool, given)
    if not worked:
        text = str(result["error"])
        return f"That does not work: {text}.", []
    return words(result), [TOOLS[tool].label]


def _change(result: dict[str, Any]) -> str:
    return "That changes nothing." if isinstance(result["changes"], str) else WORKED_OUT


def _gaps(result: dict[str, Any]) -> str:
    areas = [a for a in result["health_areas_largest_gap_first"] if a["largest_gap"]]
    if not areas:
        return "There is nothing to compare the plan with yet. Load a source on the page Plan."
    lines = [
        f"- {a['name']}: {a['largest_gap']['percent']:+g}% ({a['largest_gap']['source']})"
        for a in areas[:SHOWN]
    ]
    return "\n".join(["The largest gaps, compared with the people in the plan:", *lines])


def _questions(result: dict[str, Any]) -> str:
    if not result["open"]:
        return "Nothing is open."
    must = result["must_be_decided_before_the_end"]
    return f"{result['open']} open, {must} of them must be decided before the plan is final. See Review."


def _totals(result: dict[str, Any]) -> str:
    lines = [f"- {t['label']}: {t['value']:,.10g}" for t in result["totals"]]
    return "\n".join(["The whole plan:", *lines]) if lines else "The plan is not built yet."
