"""Parse numbers typed by people: "1 200", "4,850", "1,5", 900.0 -> int/float; anything else -> None.

A comma or a point can group thousands or start the decimals. Groups of exactly three digits after a
comma are thousands ("4,850"), otherwise the comma is a decimal comma ("1,5"). One group after a point
stays a decimal ("1.250" km); several groups are thousands ("1.250.000").
"""

from __future__ import annotations

import math
import re
from typing import Any

_SPACES = re.compile(r"[\s\u00a0\u202f]+")
_PLAIN = re.compile(r"\d+(?:[.,]\d+)?")
_GROUPED = (  # (whole number with its separators, separator, decimal sign)
    (re.compile(r"[1-9]\d{0,2}(?: \d{3})+(?:[.,]\d+)?"), " "),
    (re.compile(r"[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?"), ","),
    (re.compile(r"[1-9]\d{0,2}(?:(?:\.\d{3}){2,}|(?:\.\d{3})+(?=,\d))(?:,\d+)?"), "."),
)


def to_number(raw: Any) -> float | int | None:
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, int | float):
        return _tidy(float(raw)) if isinstance(raw, float) else raw
    text = _SPACES.sub(" ", str(raw)).strip()
    sign = -1 if text.startswith("-") else 1
    text = text.removeprefix("-").removeprefix("+").strip()
    for pattern, separator in _GROUPED:
        if pattern.fullmatch(text):
            return _tidy(sign * float(text.replace(separator, "").replace(",", ".")))
    if _PLAIN.fullmatch(text):
        return _tidy(sign * float(text.replace(",", ".")))
    return None


def _tidy(value: float) -> float | int | None:
    if not math.isfinite(value):
        return None
    return int(value) if value.is_integer() else value
