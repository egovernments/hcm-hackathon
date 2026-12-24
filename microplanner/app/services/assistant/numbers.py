"""Is every number of an answer one that our code gave? The AI may use numbers, never make them (D2)."""

from __future__ import annotations

import re
from collections.abc import Collection, Iterable
from typing import Any

# "4,751", "12.5", "1.040", "22,1", "1,16,600"; also "1 040", with any kind of space before three digits.
_NUMBER = re.compile(r"\d+(?:[.,'\u2019]\d+|[ \u00a0\u202f]\d{3}(?!\d))*")
_SPACES = re.compile(r"[ \u00a0\u202f]")
_DECIMALS = range(5)


def is_known(number: float, known: Collection[float]) -> bool:
    return any(abs(abs(number) - k) <= 1e-9 * max(1, k) for k in known)


def known_numbers(results: Iterable[Any], texts: Iterable[str]) -> set[float]:
    """Of the tool results, also rounded and how many there are of something, and of what the user wrote."""
    known: set[float] = set()
    for text in texts:
        known |= _of_text(text)
    for result in results:
        _collect(result, known)
    return known


def made_up(answer: str, known: Collection[float]) -> list[str]:
    """The numbers of the answer that nothing gave, as they are written there."""
    found = dict.fromkeys(_NUMBER.findall(answer))
    return [written for written in found if not _is_given(written, known)]


def _is_given(written: str, known: Collection[float]) -> bool:
    if any(is_known(n, known) for n in _readings(written)):
        return True
    parts = _SPACES.split(written)  # "Site Beta 1 975 nets" are two numbers
    return len(parts) > 1 and all(any(is_known(n, known) for n in _readings(p)) for p in parts)


def _readings(written: str) -> set[float]:
    """What it can mean: "2.141" is 2141 in Spanish and 2.141 in English."""
    joined = re.sub(r"[^\d.,]", "", written)
    pieces = re.split(r"[.,]", joined)
    readings = {float("".join(pieces))}
    if len(pieces) > 1:
        readings.add(float(f"{''.join(pieces[:-1])}.{pieces[-1]}"))
    return readings


def _of_text(text: str) -> set[float]:
    known: set[float] = set()
    for written in _NUMBER.findall(text):
        known |= _readings(written)
        for part in _SPACES.split(written):
            known |= _readings(part)
    return known


def _collect(value: Any, known: set[float]) -> None:
    if isinstance(value, dict):
        for item in value.values():
            _collect(item, known)
    elif isinstance(value, list | tuple):
        known.add(float(len(value)))
        for item in value:
            _collect(item, known)
    elif isinstance(value, str):
        known |= _of_text(value)
    elif isinstance(value, int | float) and not isinstance(value, bool):
        number = abs(float(value))
        known |= {round(number, d) for d in _DECIMALS} | {number}
