"""How far an answer is, in numbers for the planner (docs/database.md, Ch 14.7). Pure."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from jsonschema import Draft202012Validator, FormatChecker

POPULATION = "population"


def villages_done(answers: Mapping[str, Any], schema: Mapping[str, Any]) -> int:
    """Villages that need nothing more: every question that must be answered is, or nobody lives there.

    ``schema``: of the form. A draft can hold anything, so each village is checked as if it were sent.
    """
    checker = Draft202012Validator(schema["$defs"]["village"], format_checker=FormatChecker(["date"]))
    return len(answers["empty"]) + sum(checker.is_valid(v) for v in answers["villages"].values())


def people_counted(answers: Mapping[str, Any]) -> int:
    """Only for an answer that was sent: there every number is a number."""
    return sum(int(v[POPULATION]) for v in (*answers["villages"].values(), *answers["new_villages"]))
