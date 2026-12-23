"""Matching for the old in-memory pipeline, with the same rules as :mod:`.names`. L5 deletes this module.

The levels are guessed here: a health area is any middle node, a village any leaf. The database flow
(:mod:`.commands`) uses ``microplan.level_map`` instead.
"""

from __future__ import annotations

from typing import Any

from app.adapters.hcm.boundary import BoundaryNode
from app.domain.models import BoundaryMatch, MatchStatus
from app.services.boundary_matching.names import HEALTH_AREA, SETTLEMENT, Pool, match_name


def _match(name: str, pool: Pool, *, auto: float, suggest: float, key: str) -> BoundaryMatch:
    found = match_name(name, pool, auto=auto, suggest=suggest)
    status = MatchStatus(found.status.value)
    best = found.candidates[0] if found.candidates else None
    matched = best.node if best and status is MatchStatus.MATCHED else None
    return BoundaryMatch(
        record_key=key,
        level=pool.level,
        name_in_file=name,
        status=status,
        boundary_code=matched.code if matched else None,
        boundary_name=matched.name if matched else None,
        score=best.score if best else None,
        candidates=[{"code": c.node.code, "name": c.node.name, "score": c.score} for c in found.candidates],
    )


def match_records(
    records: list[dict[str, Any]], nodes: list[BoundaryNode], *, auto: float, suggest: float
) -> list[BoundaryMatch]:
    children: dict[str | None, list[BoundaryNode]] = {}
    for n in nodes:
        children.setdefault(n.parent_code, []).append(n)

    def leaves_under(code: str) -> list[BoundaryNode]:
        out, stack = [], [code]
        while stack:
            for child in children.get(stack.pop(), []):
                (out.append(child) if child.is_leaf else stack.append(child.code))
        return out

    areas = Pool((n for n in nodes if not n.is_leaf and n.parent_code is not None), HEALTH_AREA)
    all_leaves = Pool((n for n in nodes if n.is_leaf), SETTLEMENT)
    pools: dict[str, Pool] = {}
    results: list[BoundaryMatch] = []
    area_match: dict[str, BoundaryMatch] = {}

    for rec in records:
        ha = str(rec["values"].get("health_area", ""))
        if ha and ha not in area_match:
            area_match[ha] = _match(ha, areas, auto=auto, suggest=suggest, key=ha)
            results.append(area_match[ha])
            if code := area_match[ha].boundary_code:
                pools[ha] = Pool(leaves_under(code), SETTLEMENT)
        village = str(rec["values"]["settlement"])
        pool = pools.get(ha)
        results.append(
            _match(
                village,
                pool if pool and pool.nodes else all_leaves,
                auto=auto,
                suggest=suggest,
                key=f"{ha}/{village}",
            )
        )
    return results
