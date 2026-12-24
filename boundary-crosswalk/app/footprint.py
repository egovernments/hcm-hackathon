"""A footprint: the set of atoms a subject covers, and how that set was found."""

from __future__ import annotations

from dataclasses import dataclass, field

from app.dates import Period, iso
from app.errors import not_found
from app.tree import Tree

SOURCE_SHARED_CODES = "shared codes"
SOURCE_RECORDS = "records"
SOURCE_TASKS = "project tasks"
ATOM_LEAF_CODE = "leaf code"
ATOM_CELL = "H3 cell"


@dataclass(frozen=True)
class Finding:
    kind: str
    message: str
    count: int
    subject: str | None = None

    def as_dict(self) -> dict:
        body = {"kind": self.kind, "message": self.message, "count": self.count}
        return {**body, "subject": self.subject} if self.subject else body


@dataclass(frozen=True)
class Footprint:
    label: str
    kind: str
    atoms: frozenset[str]
    atom_kind: str
    source: str
    hierarchy_type: str | None = None
    code: str | None = None
    boundary_type: str | None = None
    findings: tuple[Finding, ...] = ()
    period: Period | None = None  # when the subject is active; None for a boundary
    details: dict = field(default_factory=dict)
    weights: dict[str, int] | None = None  # records per atom, in records mode
    # project id -> the boundary code it holds, for a project or campaign subject
    project_places: dict[str, str] | None = None

    def weight(self, atoms: frozenset[str] | None = None) -> int:
        """Records in these atoms, all of them by default. One per atom without counts."""
        atoms = self.atoms if atoms is None else atoms
        return len(atoms) if self.weights is None else sum(self.weights[a] for a in atoms)

    def describe(self) -> dict:
        body = {
            "label": self.label,
            "kind": self.kind,
            "hierarchyType": self.hierarchy_type,
            "code": self.code,
            "boundaryType": self.boundary_type,
            "units": len(self.atoms),
            "source": self.source,
        }
        body = {key: value for key, value in body.items() if value is not None}
        body.update(self.details)
        if self.period is not None:
            body["activeFrom"], body["activeTo"] = iso(self.period[0]), iso(self.period[1])
        return body


def tree_findings(tree: Tree, atoms: frozenset[str], label: str) -> list[Finding]:
    """What the tree itself says about a set of its leaves."""
    findings = []
    ragged = atoms & tree.ragged_leaves
    if ragged:
        findings.append(
            Finding(
                "ragged leaf",
                "units that stop above the lowest level of the hierarchy and count as leaves",
                len(ragged),
                label,
            )
        )
    if tree.duplicate_codes:
        findings.append(
            Finding(
                "repeated code",
                f"codes listed more than once in {tree.hierarchy_type}; the first place was kept",
                tree.duplicate_codes,
                label,
            )
        )
    return findings


def boundary_footprint(tree: Tree, code: str, label: str | None = None) -> Footprint:
    """Children win: a node's footprint is the union of its leaf descendants."""
    node = tree.nodes.get(code)
    if node is None:
        raise not_found(f"boundary {code} is not in hierarchy type {tree.hierarchy_type}")
    label = label or f"{tree.hierarchy_type}:{code}"
    atoms = tree.leaves_of(code)
    return Footprint(
        label=label,
        kind="boundary",
        atoms=atoms,
        atom_kind=ATOM_LEAF_CODE,
        source=SOURCE_SHARED_CODES,
        hierarchy_type=tree.hierarchy_type,
        code=code,
        boundary_type=node.boundary_type,
        findings=tuple(tree_findings(tree, atoms, label)),
    )
