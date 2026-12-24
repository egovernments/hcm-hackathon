"""Compare one place name with HCM's names (docs/database.md, Ch 6).

Pure functions, and code on purpose: this is about spelling, not meaning. The score alone is not enough
to match without a person: "Kalgoa 1" and "Kalgoa 11" score 94.1, "New Mouroumba" and "Mouroumba" 95.
They are different villages. So an automatic match also needs the same numbers, the same kind of
place, and a partner for every word.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass
from functools import cached_property
from typing import Any, Literal

from rapidfuzz import fuzz, process

from app.adapters.db.models import BoundaryMatchStatus
from app.adapters.hcm.boundary import BoundaryNode
from app.utils.text import words

HEALTH_AREA = "health_area"
SETTLEMENT = "settlement"
SITE = "site"

SHOWN = 3
COMPARED = 10  # looked at more closely, so that equal names of another kind can't push the right one out
SAME_WORD = 80.0  # "kalgoa" and "kalgua" are one word, "east" and "west" (75) are two

# Words that say what kind of place it is, not which one. Longer ways to write them come first.
_WARD = {"ward": "ward"}
_KINDS = {
    HEALTH_AREA: {
        "primary health centre": "phc",
        "primary health center": "phc",
        "community health centre": "chc",
        "community health center": "chc",
        "family health centre": "fhc",
        "family health center": "fhc",
        # French-speaking countries: "CS Bemangara" is the health centre of the health area Bemangara.
        "centre de sante integre": "cs",
        "centre de sante": "cs",
        "health centre": "cs",
        "health center": "cs",
        "health area": "ha",
        "phc": "phc",
        "chc": "chc",
        "fhc": "fhc",
        "csi": "cs",
        "cs": "cs",
        "ha": "ha",
        **_WARD,
    },
    SETTLEMENT: _WARD,  # "Ha" can be the first word of a village name
    SITE: _WARD,
}
_KIND_PATTERN = {level: re.compile(rf"\b({'|'.join(kinds)})\b") for level, kinds in _KINDS.items()}
_LEADING_ZEROS = re.compile(r"\b0+(?=\d)")

Difference = Literal["number", "kind", "words"]


@dataclass(frozen=True)
class PlaceName:
    full: str  # normalised: "bilikere phc"
    core: str  # without the kind: "bilikere"
    kinds: frozenset[str]

    @classmethod
    def of(cls, name: str, level: str) -> PlaceName:
        full = _LEADING_ZEROS.sub("", words(name))
        kinds = _KINDS[level]
        core = " ".join(_KIND_PATTERN[level].sub(" ", full).split())
        if not any(ch.isalpha() for ch in core):
            core = full  # "Ward 7" is a name, "7" is not
        return cls(full, core, frozenset(kinds[k] for k in _KIND_PATTERN[level].findall(full)))


@dataclass(frozen=True)
class Candidate:
    node: BoundaryNode
    score: float
    differs: Difference | None  # why it is never matched automatically, whatever its score
    same_name: bool

    def as_json(self, under: str | None) -> dict[str, Any]:
        shown = {"code": self.node.code, "name": self.node.name, "score": self.score, "under": under}
        return shown | ({"differs": self.differs} if self.differs else {})


@dataclass(frozen=True)
class NameMatch:
    status: BoundaryMatchStatus  # matched, suggested or unmatched
    candidates: list[Candidate]  # best first


class Pool:
    """The HCM places a name is compared with, all of one level."""

    def __init__(self, nodes: Iterable[BoundaryNode], level: str) -> None:
        self.level = level
        self.nodes = {n.code: n for n in nodes}

    @cached_property
    def names(self) -> dict[str, PlaceName]:
        return {code: PlaceName.of(n.name, self.level) for code, n in self.nodes.items()}

    @cached_property
    def cores(self) -> dict[str, str]:
        return {code: name.core for code, name in self.names.items()}


def difference(a: PlaceName, b: PlaceName) -> Difference | None:
    """What makes these two names different places although they look alike."""
    if sorted(re.findall(r"\d+", a.core)) != sorted(re.findall(r"\d+", b.core)):
        return "number"
    if a.kinds and b.kinds and a.kinds != b.kinds:
        return "kind"
    return None if _same_words(a.core, b.core) else "words"


def _same_words(a: str, b: str) -> bool:
    """Every word has a partner on the other side: neither "New X" for "X", nor "East X" for "West X"."""
    if a.replace(" ", "") == b.replace(" ", ""):
        return True

    def has_partner(word: str, others: list[str]) -> bool:
        return any(fuzz.ratio(word, other) >= SAME_WORD for other in others)

    ours, theirs = a.split(), b.split()
    return all(has_partner(w, theirs) for w in ours) and all(has_partner(w, ours) for w in theirs)


def match_name(name: str, pool: Pool, *, auto: float, suggest: float, typo: float | None = None) -> NameMatch:
    """``auto`` and ``suggest``: the scores from which a match is automatic, or worth showing.

    ``typo``: from this score a match is automatic too, if it is the only name worth showing and nothing tells
    them apart (numbers, kind, words): "Muavuu" is Muavu when no other village of the area comes close.
    Weaker ones are not returned: next to "it is a new village" a wild guess looks like advice.
    """
    ours = PlaceName.of(name, pool.level)
    found = process.extract(ours.core, pool.cores, scorer=fuzz.WRatio, limit=COMPARED)
    candidates = sorted(
        (
            Candidate(
                node=pool.nodes[code],
                score=round(float(score), 1),
                differs=difference(ours, pool.names[code]),
                same_name=pool.names[code].full == ours.full,
            )
            for _, score, code in found
            if score > 0
        ),
        key=lambda c: (-c.score, c.differs is not None, not c.same_name, c.node.code),
    )
    if _one_clear_match(candidates, auto) or _only_a_typo(candidates, typo, suggest):
        status = BoundaryMatchStatus.MATCHED
    elif candidates and candidates[0].score >= suggest:
        status = BoundaryMatchStatus.SUGGESTED
    else:
        status = BoundaryMatchStatus.UNMATCHED
    worth_showing = [c for c in candidates if c.score >= min(auto, suggest)]
    return NameMatch(status, worth_showing[:SHOWN])


def _one_clear_match(candidates: list[Candidate], auto: float) -> bool:
    sure = [c for c in candidates if c.score >= auto and c.differs is None]
    if not sure or sure[0] is not candidates[0]:
        return False
    if len(sure) == 1:
        return True
    best, second = sure[0], sure[1]
    # Two good ones: only a perfect one wins, and only over one that is not.
    return (best.same_name and not second.same_name) or (best.score == 100 > second.score)


def _only_a_typo(candidates: list[Candidate], typo: float | None, suggest: float) -> bool:
    """One name close enough to show, nearly the same, and nothing that makes them different places."""
    if typo is None:
        return False
    shown = [c for c in candidates if c.score >= suggest]
    return len(shown) == 1 and shown[0].score >= typo and shown[0].differs is None
