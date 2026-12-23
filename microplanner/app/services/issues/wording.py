"""How the checks name what they found."""

from __future__ import annotations

from collections.abc import Iterable

from app.utils.ids import sha256_bytes

SHOWN = 5  # examples in a message


def some(names: Iterable[str]) -> str:
    items = list(names)
    return ", ".join(items[:SHOWN]) + (", ..." if len(items) > SHOWN else "")


def finding_key(rule: str, parts: Iterable[str]) -> str:
    """Other places = another finding, also after the user decided about the first one."""
    return f"{rule}:{sha256_bytes(' '.join(sorted(parts)).encode())[:12]}"
