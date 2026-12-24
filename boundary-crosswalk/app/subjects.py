"""Projects and campaigns as subjects. A project holds one boundary; a campaign is a set of
projects, and its footprint comes from the projects that have no child project."""

from __future__ import annotations

from app.dates import Period, period_of
from app.footprint import (
    ATOM_LEAF_CODE,
    SOURCE_SHARED_CODES,
    Finding,
    Footprint,
    tree_findings,
)
from app.tree import Tree


def boundary_of(project: dict) -> tuple[str, str | None] | None:
    address = project.get("address") or {}
    code = address.get("boundary")
    return (code, address.get("boundaryType")) if code else None


def holds(tree: Tree, project: dict) -> bool:
    """True when the project's boundary is in the tree at the level the project names."""
    place = boundary_of(project)
    if place is None or place[0] not in tree.nodes:
        return False
    return place[1] is None or tree.nodes[place[0]].boundary_type == place[1]


def trees_holding_all(projects: list[dict], trees: list[Tree]) -> list[Tree]:
    """Trees that hold every placed project: the candidates for the type it was created with."""
    placed = [project for project in projects if boundary_of(project)]
    return [tree for tree in trees if placed and all(holds(tree, p) for p in placed)]


def leaf_projects(projects: list[dict]) -> list[dict]:
    """Projects that are no other project's parent within the set."""
    parents = {project.get("parent") for project in projects}
    return [project for project in projects if project["id"] not in parents]


def _period(projects: list[dict]) -> Period:
    periods = [period_of(p.get("startDate"), p.get("endDate")) for p in projects]
    starts = [start for start, _ in periods if start is not None]
    ends = [end for _, end in periods]
    return (min(starts) if starts else None, None if None in ends else max(ends))


def project_footprint(tree: Tree, project: dict, label: str | None, type_from: str) -> Footprint:
    return campaign_footprint(tree, [project], None, label or f"project:{project['id']}", type_from)


def campaign_footprint(
    tree: Tree, projects: list[dict], root_id: str | None, label: str | None, type_from: str
) -> Footprint:
    """Children win, for projects as for boundaries: only projects with no child project
    place atoms. What the root covers and no such project does is reported as a gap."""
    single = len(projects) == 1 and root_id is None
    label = label or f"campaign:{root_id or projects[0]['id']}"
    leaves = leaf_projects(projects)
    covered: dict[str, int] = {}
    unplaced = 0
    for project in leaves:
        if not holds(tree, project):
            unplaced += 1
            continue
        for atom in tree.leaves_of(boundary_of(project)[0]):
            covered[atom] = covered.get(atom, 0) + 1
    atoms = frozenset(covered)
    findings = tree_findings(tree, atoms, label)

    def add(kind: str, message: str, count: int) -> None:
        if count:
            findings.append(Finding(kind, message, count, label))

    add(
        "project not placed",
        f"projects whose boundary is missing or not in {tree.hierarchy_type} at the level named",
        unplaced,
    )
    add(
        "projects overlap",
        "units covered by more than one project of this subject",
        sum(1 for times in covered.values() if times > 1),
    )
    root = next((p for p in projects if p["id"] == root_id), None)
    if root is not None and holds(tree, root):
        add(
            "gap",
            "units inside the root project's boundary that no project without children covers",
            len(tree.leaves_of(boundary_of(root)[0]) - atoms),
        )
    if len({period_of(p.get("startDate"), p.get("endDate")) for p in leaves}) > 1:
        add(
            "dates differ", "projects of this subject do not all run on the same dates", len(leaves)
        )
    place = boundary_of(root or projects[0]) if (single or root) else None
    details = {"hierarchyTypeFrom": type_from, "projects": len(projects)}
    if not single:
        details["projectsPlacingUnits"] = len(leaves) - unplaced
    return Footprint(
        label=label,
        kind="project" if single else "campaign",
        atoms=atoms,
        atom_kind=ATOM_LEAF_CODE,
        source=SOURCE_SHARED_CODES,
        hierarchy_type=tree.hierarchy_type,
        code=place[0] if place else None,
        boundary_type=place[1] if place else None,
        findings=tuple(findings),
        period=_period(leaves),
        details=details,
        project_places={p["id"]: boundary_of(p)[0] for p in projects if boundary_of(p)},
    )
