"""The part of the HCM tree a plan is about, and which HCM boundary type each of our levels is (Ch 6.1b)."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Collection, Mapping

from rapidfuzz import fuzz, process

from app.adapters.hcm.boundary import BoundaryNode
from app.core.errors import ConflictError, InvalidInputError
from app.domain.profile import Profile
from app.services.boundary_matching.names import HEALTH_AREA, SETTLEMENT, Pool
from app.utils.text import words

MATCHED_LEVELS = (HEALTH_AREA, SETTLEMENT)  # in the order they are matched
LevelMap = dict[str, str]  # our level -> HCM boundary type


class Area:
    """The plan's boundary and everything below it."""

    def __init__(self, nodes: Collection[BoundaryNode], level_map: Mapping[str, str]) -> None:
        self._nodes = {n.code: n for n in nodes}
        self._children: dict[str | None, list[BoundaryNode]] = defaultdict(list)
        for n in nodes:
            self._children[n.parent_code].append(n)
        self._types = level_map
        self._pools = {
            level: Pool((n for n in nodes if n.level == level_map[level]), level) for level in MATCHED_LEVELS
        }
        self._below: dict[str, Pool] = {}

    @property
    def level_map(self) -> Mapping[str, str]:
        return self._types

    @property
    def codes(self) -> list[str]:
        return list(self._nodes)

    def pool(self, level: str) -> Pool:
        return self._pools[level]

    def settlements_under(self, code: str) -> Pool:
        """At any depth: HCM may have a level between the health area and the village."""
        if code not in self._below:
            found, waiting = [], [code]
            while waiting:
                for child in self._children[waiting.pop()]:
                    waiting.append(child.code)
                    if child.level == self._types[SETTLEMENT]:
                        found.append(child)
            self._below[code] = Pool(found, SETTLEMENT)
        return self._below[code]

    def place(self, level: str, code: str) -> BoundaryNode:
        """The place a user picked. Any place of this level in the plan's area is allowed."""
        node = self._pools[level].nodes.get(code)
        if node is None:
            raise InvalidInputError(f"{code!r} is not a {self._types[level]} in the area of this plan")
        return node

    def lift(self, code: str, level: str) -> BoundaryNode | None:
        """The place of this level that ``code`` is, or is in. None: it is above that level, or unknown."""
        node = self._nodes.get(code)
        while node is not None and node.level != self._types[level]:
            node = self._nodes.get(node.parent_code) if node.parent_code else None
        return node

    def parent_name(self, node: BoundaryNode) -> str | None:
        parent = self._nodes.get(node.parent_code) if node.parent_code else None
        return parent.name if parent else None

    def search(self, level: str, text: str, *, suggest: float, limit: int) -> list[BoundaryNode]:
        """Places with this text in their name or code; if there are none, the ones that look like it."""
        pool, wanted = self._pools[level], words(text)
        found = [n for n in pool.nodes.values() if wanted in words(n.name) or text.lower() == n.code.lower()]
        if found:
            return sorted(found, key=lambda n: (not words(n.name).startswith(wanted), n.name, n.code))[:limit]
        full = {code: name.full for code, name in pool.names.items()}
        alike = process.extract(wanted, full, scorer=fuzz.WRatio, limit=limit, score_cutoff=suggest)
        return [pool.nodes[code] for _, _, code in alike]


# ---------------------------------------------------------------- level_map
def _squash(text: str) -> str:
    """ "HealthArea", "health_area" and "Health Area" are the same."""
    return words(text).replace(" ", "")


def guess_level_map(profile: Profile, types: list[str], plan_type: str) -> LevelMap:
    """``types``: HCM's boundary types from the top down.

    A type is recognised by the words the template knows for a level ("PHC" is a health area). Otherwise
    settlements are the lowest type, and health areas the one above them.
    """
    inside = _from_plan_down(types, plan_type)

    def deepest(level: str, among: list[str]) -> str | None:
        known = {_squash(level)}
        known |= {_squash(h) for c in profile.columns.values() if c.level == level for h in c.hints}
        return next((t for t in reversed(among) if _squash(t) in known), None)

    settlement = deepest(SETTLEMENT, inside[1:]) or inside[-1]
    above = inside[: inside.index(settlement)]
    chosen = {HEALTH_AREA: deepest(HEALTH_AREA, above) or above[-1], SETTLEMENT: settlement}
    others = {level: t for level in profile.levels for t in types if _squash(t) == _squash(level)}
    return others | chosen


def check_level_map(level_map: Mapping[str, str], types: list[str], plan_type: str) -> None:
    inside = _from_plan_down(types, plan_type)
    for level in MATCHED_LEVELS:
        if level_map[level] not in inside:
            raise InvalidInputError(
                f"{level_map[level]!r} is not a boundary type of this plan's area; "
                f"choose from: {', '.join(inside)}"
            )
    if inside.index(level_map[HEALTH_AREA]) >= inside.index(level_map[SETTLEMENT]):
        raise InvalidInputError("the type of the health areas must be above the type of the settlements")


def _from_plan_down(types: list[str], plan_type: str) -> list[str]:
    inside = types[types.index(plan_type) :] if plan_type in types else []
    if len(inside) < 2:
        raise ConflictError(
            f"HCM has no boundary types below {plan_type!r}, so there are no villages to match with"
        )
    return inside
