"""Is every number of an answer one that our code gave? The AI may use numbers, never make them (D2)."""

from __future__ import annotations

import re
from collections.abc import Iterable
from typing import Any

# "4,751", "1 040", "12.5": digits, with thousands apart by a comma or a space.
_NUMBER = re.compile(r"\d{1,3}(?:[, \u00a0\u202f]\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?")
_DECIMALS = (0, 1, 2)


def numbers_in(text: str) -> set[float]:
    return {float(re.sub(r"[^\d.]", "", found)) for found in _NUMBER.findall(text)}


def known_numbers(results: Iterable[Any], texts: Iterable[str]) -> set[float]:
    """Of the tool results, also rounded and how many there are of something, and of what the user wrote."""
    known: set[float] = set()
    for text in texts:
        known |= numbers_in(text)
    for result in results:
        _collect(result, known)
    return known


def made_up(answer: str, known: set[float]) -> list[float]:
    return sorted(n for n in numbers_in(answer) if not any(abs(n - k) < 1e-9 for k in known))


def _collect(value: Any, known: set[float]) -> None:
    if isinstance(value, dict):
        for item in value.values():
            _collect(item, known)
    elif isinstance(value, list | tuple):
        known.add(float(len(value)))
        for item in value:
            _collect(item, known)
    elif isinstance(value, str):
        known |= numbers_in(value)
    elif isinstance(value, int | float) and not isinstance(value, bool):
        known |= {round(abs(float(value)), d) for d in _DECIMALS} | {abs(float(value))}
