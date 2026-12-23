"""The four calls, on top of a boundary source and the tree cache."""

from __future__ import annotations

from app import compare as engine
from app.cache import TreeCache
from app.errors import invalid, not_found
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

    def _definitions(self, request: Signed) -> dict[str, dict]:
        """Asked on every request with the caller's own sign-in, before any cached tree is
        read: HCM decides who may see a tenant's boundaries, the cache never does."""
        found = self.source.hierarchy_definitions(request.tenantId, request.RequestInfo)
        if not found:
            raise not_found(f"tenant {request.tenantId} has no hierarchy types")
        return {definition["hierarchyType"]: definition for definition in found}

    def _tree(self, request: Signed, hierarchy_type: str, definitions: dict[str, dict]) -> Tree:
        if hierarchy_type not in definitions:
            raise not_found(
                f"hierarchy type {hierarchy_type} is not defined in tenant {request.tenantId}"
            )

        def load() -> Tree:
            roots = self.source.relationships(request.tenantId, hierarchy_type, request.RequestInfo)
            return build_tree(request.tenantId, hierarchy_type, roots, definitions[hierarchy_type])

        return self.cache.get((request.tenantId, hierarchy_type), load)

    def _resolve(self, request: Signed, subject: BoundarySubject, definitions) -> Footprint:
        tree = self._tree(request, subject.hierarchyType, definitions)
        return boundary_footprint(tree, subject.code, subject.label)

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
        footprint = self._resolve(request, request.subject, self._definitions(request))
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
        definitions = self._definitions(request)
        footprints = [self._resolve(request, s, definitions) for s in request.subjects]
        labels = [footprint.label for footprint in footprints]
        if len(set(labels)) != len(labels):
            raise invalid("two subjects have the same label; give each its own label")
        trees = [
            self._tree(request, name, definitions)
            for name in dict.fromkeys(s.hierarchyType for s in request.subjects)
        ]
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
        definitions = self._definitions(request)
        names = list(definitions) if request.hierarchyTypes == "all" else request.hierarchyTypes
        if not names:
            raise invalid("name at least one hierarchy type")
        if len(names) > self.settings.tree_cache_max_trees:
            raise invalid(
                f"{len(names)} hierarchy types asked for; name at most "
                f"{self.settings.tree_cache_max_trees} of them in hierarchyTypes"
            )
        trees = [self._tree(request, name, definitions) for name in dict.fromkeys(names)]
        return {
            "tenantId": request.tenantId,
            "code": request.code,
            "trees": locate_code(trees, request.code),
        }

    def translate(self, request: TranslateRequest) -> dict:
        definitions = self._definitions(request)
        footprint = self._resolve(request, request.subject, definitions)
        own = self._tree(request, request.subject.hierarchyType, definitions)
        target = self._tree(request, request.target.hierarchyType, definitions)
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
