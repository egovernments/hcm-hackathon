"""Match file names to tenant boundaries, top-down, only inside the chosen scope (D11/D12).

Health areas first, then villages only under their matched health area (avoids same-name villages
elsewhere). Outcomes: matched (auto) / suggested (top-3 for the user) / unmatched.

TODO(matching owner):
* alias memory (loop L2): user choices become aliases, checked before fuzzy matching
* flag two file villages matched to the same boundary code (possible duplicate)
* optional LLM tie-break between close candidates (pointers only), then human
"""

from __future__ import annotations

from typing import Any

from rapidfuzz import fuzz, process

from microplanner.domain.models import BoundaryMatch, MatchStatus
from microplanner.ingest.mapping import norm
from microplanner.integrations.hcm.boundary import BoundaryNode


def _match(
    name: str, candidates: list[BoundaryNode], *, auto: float, suggest: float, key: str, level: str
) -> BoundaryMatch:
    choices = {n.code: norm(n.name) for n in candidates}
    found = process.extract(norm(name), choices, scorer=fuzz.WRatio, limit=3)
    name_of = {n.code: n.name for n in candidates}
    top: list[dict[str, Any]] = [
        {"code": code, "name": name_of[code], "score": round(float(s), 1)} for _, s, code in found
    ]
    best: float = top[0]["score"] if top else 0.0
    if top and best >= auto:
        return BoundaryMatch(
            record_key=key,
            level=level,
            name_in_file=name,
            status=MatchStatus.MATCHED,
            boundary_code=top[0]["code"],
            boundary_name=top[0]["name"],
            score=top[0]["score"],
            candidates=top,
        )
    status = MatchStatus.SUGGESTED if top and best >= suggest else MatchStatus.UNMATCHED
    return BoundaryMatch(
        record_key=key,
        level=level,
        name_in_file=name,
        status=status,
        score=best if top else None,
        candidates=top,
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

    areas = [n for n in nodes if not n.is_leaf and n.parent_code is not None]
    all_leaves = [n for n in nodes if n.is_leaf]
    results: list[BoundaryMatch] = []
    area_match: dict[str, BoundaryMatch] = {}

    for rec in records:
        ha = str(rec["values"].get("health_area", ""))
        if ha and ha not in area_match:
            area_match[ha] = _match(ha, areas, auto=auto, suggest=suggest, key=ha, level="health_area")
            results.append(area_match[ha])
        hm = area_match.get(ha)
        pool = leaves_under(hm.boundary_code) if hm and hm.boundary_code else all_leaves
        village = str(rec["values"]["settlement"])
        results.append(
            _match(
                village,
                pool or all_leaves,
                auto=auto,
                suggest=suggest,
                key=f"{ha}/{village}",
                level="settlement",
            )
        )
    return results
