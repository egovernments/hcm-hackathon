"""One hierarchy type's tree, indexed by code so every lookup is a dictionary read."""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Node:
    code: str
    boundary_type: str
    path: tuple[str, ...]  # ancestor codes from the root down to this node

    @property
    def parent(self) -> str | None:
        return self.path[-2] if len(self.path) > 1 else None


@dataclass
class Tree:
    tenant: str
    hierarchy_type: str
    levels: tuple[str, ...]
    nodes: dict[str, Node]
    children: dict[str, tuple[str, ...]]
    duplicate_codes: int = 0
    _leaves: dict[str, frozenset[str]] = field(default_factory=dict, repr=False)

    @property
    def all_leaves(self) -> frozenset[str]:
        if "" not in self._leaves:
            self._leaves[""] = frozenset(c for c in self.nodes if not self.children.get(c))
        return self._leaves[""]

    @property
    def ragged_leaves(self) -> frozenset[str]:
        """Leaves that stop above the lowest level of the hierarchy definition."""
        lowest = self.levels[-1] if self.levels else None
        return frozenset(c for c in self.all_leaves if self.nodes[c].boundary_type != lowest)

    def leaves_of(self, code: str) -> frozenset[str]:
        """Leaf descendants of a node; a leaf is its own only leaf."""
        if code not in self._leaves:
            found, stack = [], [code]
            while stack:
                current = stack.pop()
                kids = self.children.get(current)
                if kids:
                    stack.extend(kids)
                else:
                    found.append(current)
            self._leaves[code] = frozenset(found)
        return self._leaves[code]

    def ancestor_at(self, code: str, boundary_type: str) -> str | None:
        """The node of the given level on this code's path, the code itself included."""
        for ancestor in self.nodes[code].path:
            if self.nodes[ancestor].boundary_type == boundary_type:
                return ancestor
        return None

    def codes_at(self, boundary_type: str) -> list[str]:
        return [c for c, n in self.nodes.items() if n.boundary_type == boundary_type]


def ordered_levels(definition: dict | None) -> tuple[str, ...]:
    """Boundary types from the top level down, following parentBoundaryType."""
    entries = (definition or {}).get("boundaryHierarchy") or []
    child_of = {e.get("parentBoundaryType"): e["boundaryType"] for e in entries}
    levels, current = [], child_of.get(None)
    while current is not None and current not in levels:
        levels.append(current)
        current = child_of.get(current)
    return tuple(levels)


def build_tree(tenant: str, hierarchy_type: str, roots: list, definition: dict | None) -> Tree:
    """Index the nested relationship response. A repeated code keeps its first place."""
    nodes: dict[str, Node] = {}
    children: dict[str, list[str]] = {}
    duplicates = 0
    stack = [(root, ()) for root in reversed(roots)]
    while stack:
        raw, parent_path = stack.pop()
        code = raw["code"]
        if code in nodes:
            duplicates += 1
            continue
        nodes[code] = Node(code, raw.get("boundaryType") or "", (*parent_path, code))
        if parent_path:
            children.setdefault(parent_path[-1], []).append(code)
        stack.extend((child, nodes[code].path) for child in reversed(raw.get("children") or []))
    return Tree(
        tenant=tenant,
        hierarchy_type=hierarchy_type,
        levels=ordered_levels(definition),
        nodes=nodes,
        children={code: tuple(kids) for code, kids in children.items()},
        duplicate_codes=duplicates,
    )
