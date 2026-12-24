"""Place a code in several trees, and restate a footprint in another tree's units."""

from __future__ import annotations

from app.compare import share
from app.errors import invalid
from app.footprint import Footprint
from app.tree import Tree


def locate_code(trees: list[Tree], code: str) -> list[dict]:
    """The node's path in every tree given. A dictionary read per tree, no service call."""
    placed = []
    for tree in trees:
        node = tree.nodes.get(code)
        if node is None:
            placed.append({"hierarchyType": tree.hierarchy_type, "found": False})
            continue
        placed.append(
            {
                "hierarchyType": tree.hierarchy_type,
                "found": True,
                "boundaryType": node.boundary_type,
                "isLeaf": not tree.children.get(code),
                "leafUnits": len(tree.leaves_of(code)),
                "path": [
                    {"code": c, "boundaryType": tree.nodes[c].boundary_type} for c in node.path
                ],
            }
        )
    return placed


def translate(
    footprint: Footprint, target: Tree, boundary_type: str, atoms_allowed: int = 0
) -> dict:
    """The target tree's units at one level that the footprint touches, with both shares.
    When atoms are asked for, each unit also lists the leaf units it shares with the
    footprint, up to the allowance."""
    if not target.codes_at(boundary_type):
        known = ", ".join(target.levels) or "none listed"
        raise invalid(
            f"{target.hierarchy_type} has no boundaries of type {boundary_type} (levels: {known})"
        )
    touched: dict[str, int] = {}
    held: dict[str, list[str]] = {}
    outside_tree = above_level = 0
    for atom in footprint.atoms:
        if atom not in target.nodes:
            outside_tree += 1
            continue
        unit = target.ancestor_at(atom, boundary_type)
        if unit is None:
            above_level += 1
        else:
            touched[unit] = touched.get(unit, 0) + 1
            held.setdefault(unit, []).append(atom)
    size = len(footprint.atoms)
    units = [
        {
            "code": unit,
            "boundaryType": boundary_type,
            "sharedUnits": shared,
            "unitSize": len(target.leaves_of(unit)),
            "shareOfSubjectInUnit": share(shared, size),
            "shareOfUnitInSubject": share(shared, len(target.leaves_of(unit))),
        }
        for unit, shared in touched.items()
    ]
    units.sort(key=lambda row: (-row["sharedUnits"], row["code"]))
    for row in units if atoms_allowed else []:
        row["atoms"] = sorted(held[row["code"]])[:atoms_allowed]
        atoms_allowed -= len(row["atoms"])
    return {
        "units": units,
        "placedUnits": sum(touched.values()),
        "notInTargetTree": outside_tree,
        "aboveTargetLevel": above_level,
    }
