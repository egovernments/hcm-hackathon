"""Compare any number of footprints: zones by signature, then a matrix derived from them."""

from __future__ import annotations

from dataclasses import dataclass
from itertools import combinations

from app.footprint import Footprint
from app.tree import Tree


@dataclass(frozen=True)
class Zone:
    """The atoms covered by exactly this set of subjects and no other."""

    members: tuple[int, ...]  # positions of the subjects in the request
    atoms: frozenset[str]


def tree_overlap(trees: list[Tree]) -> list[dict]:
    """For each tree, the share of its leaves that each other tree also has."""
    report = []
    for tree in trees:
        common = []
        for other in trees:
            if other is tree:
                continue
            shared = len(tree.all_leaves & other.all_leaves)
            common.append(
                {
                    "hierarchyType": other.hierarchy_type,
                    "sharedLeaves": shared,
                    "shareOfLeaves": share(shared, len(tree.all_leaves)),
                }
            )
        report.append(
            {
                "hierarchyType": tree.hierarchy_type,
                "leaves": len(tree.all_leaves),
                "commonWith": common,
            }
        )
    return report


def not_comparable_reason(trees: list[Tree]) -> str | None:
    """Trees with no leaf code in common cannot be compared by code: 0% would be false."""
    for first, second in combinations(trees, 2):
        if not first.all_leaves & second.all_leaves:
            return (
                f"hierarchy types {first.hierarchy_type} and {second.hierarchy_type} share no "
                "leaf codes, so shared-code comparison would report a false zero"
            )
    return None


def find_zones(footprints: list[Footprint]) -> list[Zone]:
    signature: dict[str, int] = {}
    for position, footprint in enumerate(footprints):
        bit = 1 << position
        for atom in footprint.atoms:
            signature[atom] = signature.get(atom, 0) | bit
    grouped: dict[int, list[str]] = {}
    for atom, mask in signature.items():
        grouped.setdefault(mask, []).append(atom)
    zones = [
        Zone(tuple(i for i in range(len(footprints)) if mask >> i & 1), frozenset(atoms))
        for mask, atoms in grouped.items()
    ]
    return sorted(zones, key=lambda zone: (-len(zone.atoms), zone.members))


def pair_matrix(footprints: list[Footprint], zones: list[Zone]) -> list[dict]:
    """Both directions for every pair, counted from the zones that hold both subjects."""
    rows = []
    for a, b in combinations(range(len(footprints)), 2):
        both = [z.atoms for z in zones if a in z.members and b in z.members]
        shared = sum(len(atoms) for atoms in both)
        first, second = footprints[a], footprints[b]
        row = {
            "a": first.label,
            "b": second.label,
            "sharedUnits": shared,
            "shareOfAInB": share(sum(first.weight(atoms) for atoms in both), first.weight()),
            "shareOfBInA": share(sum(second.weight(atoms) for atoms in both), second.weight()),
            "onlyInA": len(first.atoms) - shared,
            "onlyInB": len(second.atoms) - shared,
        }
        if first.weights is not None and second.weights is not None:
            # Shares above are of records, not of cells: a cell with many records counts more.
            row["sharedRecordsOfA"] = sum(first.weight(atoms) for atoms in both)
            row["sharedRecordsOfB"] = sum(second.weight(atoms) for atoms in both)
        rows.append(row)
    return rows


def share(part: int, whole: int) -> float | None:
    return round(part / whole, 4) if whole else None
