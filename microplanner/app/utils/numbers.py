"""Parse numbers typed by people: "1 200", "1,5", 900.0 -> int/float; anything else -> None."""

from __future__ import annotations

from typing import Any


def to_number(raw: Any) -> float | int | None:
    if raw is None or isinstance(raw, bool) or (isinstance(raw, str) and not raw.strip()):
        return None
    if isinstance(raw, int | float):
        return int(raw) if float(raw).is_integer() else float(raw)
    text = str(raw).replace("\u00a0", "").replace(" ", "").replace(",", ".")
    try:
        value = float(text)
    except ValueError:
        return None
    return int(value) if value.is_integer() else value
