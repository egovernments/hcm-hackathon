"""Text normalisation used for matching headers, values and place names."""

from __future__ import annotations

import re
import unicodedata
from typing import Any


def norm(text: Any) -> str:
    """Lowercase, strip accents, ``_ - /`` become spaces: "Health_Area / Name" -> "health area name"."""
    s = unicodedata.normalize("NFKD", str(text or "")).encode("ascii", "ignore").decode()
    return " ".join(re.sub(r"[_\-/]", " ", s.lower()).split())


def words(text: Any) -> str:
    """:func:`norm` without punctuation: "Nets (LLIN)" -> "nets llin"."""
    plain = norm(text)
    return " ".join(re.sub(r"[^\w\s]+", " ", plain).split()) or plain


def slug(text: str) -> str:
    """Stable, accent-free slug: "Kalgoa 1" -> "kalgoa-1"."""
    ascii_text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", ascii_text.lower()).strip("-") or "x"
