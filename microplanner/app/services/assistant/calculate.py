"""Arithmetic for the assistant: Claude says what to calculate, our code does it, only with known numbers."""

from __future__ import annotations

from math import prod
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.core.errors import InvalidInputError
from app.services.assistant.desk import Desk
from app.services.assistant.numbers import is_known


class Calculate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    operation: Literal["add", "subtract", "multiply", "divide", "percent_of"] = Field(
        description="subtract, divide: in the order given; percent_of: the first in % of the second"
    )
    numbers: list[float] = Field(min_length=2, max_length=50)


def calculate(desk: Desk, asked: Calculate) -> dict[str, Any]:
    unknown = [n for n in asked.numbers if not is_known(n, desk.known)]
    if unknown:
        raise InvalidInputError(
            f"{unknown[0]:g} is in no tool result and not in the planner's words. Look it up first"
        )
    first, *others = asked.numbers
    if asked.operation == "percent_of" and len(others) != 1:
        raise InvalidInputError("percent_of takes two numbers")
    if asked.operation in ("divide", "percent_of") and 0 in others:
        raise InvalidInputError("nothing can be divided by 0")
    result = {
        "add": lambda: first + sum(others),
        "subtract": lambda: first - sum(others),
        "multiply": lambda: first * prod(others),
        "divide": lambda: first / prod(others),
        "percent_of": lambda: 100 * first / others[0],
    }[asked.operation]()
    return {"result": round(result, 2 if abs(result) >= 1 else 4)}
