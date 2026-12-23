"""The four calls, on top of a boundary source and the tree cache."""

from __future__ import annotations

from app import compare as engine
from app.cache import TreeCache
from app.errors import CrosswalkError, invalid, not_found
from app.footprint import ATOM_LEAF_CODE, SOURCE_SHARED_CODES, Footprint, boundary_footprint
from app.locate import locate_code, translate
from app.schemas import (
    BoundarySubject,
    CompareRequest,
    FootprintRequest,
    LocateRequest,
    Signed,
    TranslateRequest,
)
from app.settings import Settings
from app.sources import BoundarySource
from app.tree import Tree, build_tree


class Crosswalk:
    def __init__(self, settings: Settings, source: BoundarySource, cache: TreeCache) -> None:
        self.settings = settings
        self.source = source
        self.cache = cache

    def _open(self, request: Signed) -> _Call:
        return _Call(self, request)

    def _hierarchy_types(self, request: Signed) -> list[str]:
        """Every hierarchy type of the tenant, for a caller HCM lets list them. Asked with the
        caller's own sign-in each time and never kept: some roles may read a tree but not
        the definitions, and one caller's list must not reach another."""
        try:
            found = self.source.hierarchy_definitions(request.tenantId, request.RequestInfo)
        except CrosswalkError as error:
            if error.status in (401, 403):
                raise CrosswalkError(
                    error.status,
                    error.code,
                    "this sign-in cannot list hierarchy types; name them in hierarchyTypes",
                ) from None
            raise
        if not found:
            raise not_found(f"tenant {request.tenantId} has no hierarchy types")
        return [definition["hierarchyType"] for definition in found]

    def _atoms(self, atoms: frozenset[str], budget: list[int]) -> list[str]:
        """Sorted atoms, up to what is left of the response's allowance."""
        listed = sorted(atoms)[: budget[0]]
        budget[0] -= len(listed)
        return listed

    def _header(self, request: Signed) -> dict:
        return {
            "tenantId": request.tenantId,
            "source": SOURCE_SHARED_CODES,
            "atomKind": ATOM_LEAF_CODE,
            "weightedBy": "units",
        }

    def footprint(self, request: FootprintRequest) -> dict:
        footprint = self._open(request).footprint(request.subject)
        body = {
            **self._header(request),
            "subject": footprint.describe(),
            "units": len(footprint.atoms),
            "findings": [finding.as_dict() for finding in footprint.findings],
        }
        if request.includeAtoms:
            body["atoms"] = self._atoms(footprint.atoms, [self.settings.max_atoms_returned])
            body["atomsTruncated"] = len(body["atoms"]) < len(footprint.atoms)
        return body

    def compare(self, request: CompareRequest) -> dict:
        if len(request.subjects) > self.settings.max_subjects:
            raise invalid(f"at most {self.settings.max_subjects} subjects can be compared")
        call = self._open(request)
        footprints = [call.footprint(s) for s in request.subjects]
        labels = [footprint.label for footprint in footprints]
        if len(set(labels)) != len(labels):
            raise invalid("two subjects have the same label; give each its own label")
        trees = list(call.trees.values())
        reason = engine.not_comparable_reason(trees)
        body = {
            **self._header(request),
            "comparable": reason is None,
            "subjects": [footprint.describe() for footprint in footprints],
            "trees": engine.tree_overlap(trees),
            "zones": [],
            "matrix": [],
            "findings": [f.as_dict() for footprint in footprints for f in footprint.findings],
        }
        if reason:
            return {**body, "reason": reason}
        zones = engine.find_zones(footprints)
        budget = [self.settings.max_atoms_returned]
        for zone in zones:
            row = {"subjects": [labels[i] for i in zone.members], "units": len(zone.atoms)}
            if request.includeAtoms:
                row["atoms"] = self._atoms(zone.atoms, budget)
            body["zones"].append(row)
        if request.includeAtoms:
            listed = sum(len(row["atoms"]) for row in body["zones"])
            body["atomsTruncated"] = listed < sum(row["units"] for row in body["zones"])
        body["matrix"] = engine.pair_matrix(footprints, zones)
        return body

    def locate(self, request: LocateRequest) -> dict:
        call = self._open(request)
        names = (
            self._hierarchy_types(request)
            if request.hierarchyTypes == "all"
            else request.hierarchyTypes
        )
        if not names:
            raise invalid("name at least one hierarchy type")
        if len(names) > self.settings.tree_cache_max_trees:
            raise invalid(
                f"{len(names)} hierarchy types asked for; name at most "
                f"{self.settings.tree_cache_max_trees} of them in hierarchyTypes"
            )
        trees = [call.tree(name) for name in dict.fromkeys(names)]
        return {
            "tenantId": request.tenantId,
            "code": request.code,
            "trees": locate_code(trees, request.code),
        }

    def translate(self, request: TranslateRequest) -> dict:
        call = self._open(request)
        footprint = call.footprint(request.subject)
        own = call.tree(request.subject.hierarchyType)
        target = call.tree(request.target.hierarchyType)
        trees = [own] if own is target else [own, target]
        reason = engine.not_comparable_reason(trees)
        body = {
            **self._header(request),
            "comparable": reason is None,
            "subject": footprint.describe(),
            "target": request.target.model_dump(),
            "trees": engine.tree_overlap(trees),
            "findings": [finding.as_dict() for finding in footprint.findings],
        }
        if reason:
            return {**body, "reason": reason, "units": []}
        return {**body, **translate(footprint, target, request.target.boundaryType)}


class _Call:
    """One request: the caller's sign-in, and each tree it needs, fetched or confirmed once.

    The relationship search is the only access check, and it runs for every tree on every
    request. A tree not in the cache is loaded with the caller's sign-in, which is the check.
    A tree another request loaded is served only after a top-level relationship search with
    this caller's sign-in succeeds."""

    def __init__(self, service: Crosswalk, request: Signed) -> None:
        self.service = service
        self.request = request
        self.trees: dict[str, Tree] = {}

    def tree(self, hierarchy_type: str) -> Tree:
        if hierarchy_type not in self.trees:
            self.trees[hierarchy_type] = self._fetch(hierarchy_type)
        return self.trees[hierarchy_type]

    def footprint(self, subject: BoundarySubject) -> Footprint:
        return boundary_footprint(self.tree(subject.hierarchyType), subject.code, subject.label)

    def _fetch(self, hierarchy_type: str) -> Tree:
        tenant, sign_in, source = (
            self.request.tenantId,
            self.request.RequestInfo,
            self.service.source,
        )
        loaded_now = []

        def load() -> Tree:
            roots = source.relationships(tenant, hierarchy_type, sign_in)
            loaded_now.append(True)
            return build_tree(tenant, hierarchy_type, roots)

        tree = self.service.cache.get((tenant, hierarchy_type), load)
        if not loaded_now:
            source.confirm_access(
                tenant, hierarchy_type, tree.levels[0] if tree.levels else None, sign_in
            )
        return tree
