"""The four calls, on top of a boundary source and the tree cache."""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from itertools import combinations

from app import compare as engine
from app.cache import TreeCache
from app.dates import Period, day_from_iso, describe_overlap, iso, together
from app.errors import CrosswalkError, invalid, not_found
from app.footprint import (
    ATOM_CELL,
    ATOM_LEAF_CODE,
    SOURCE_RECORDS,
    SOURCE_SHARED_CODES,
    SOURCE_TASKS,
    Footprint,
    boundary_footprint,
)
from app.geometry_footprint import (
    SOURCE_GEOMETRY,
    GeometryStore,
    geometry_footprint,
    leaves_at,
    place,
    restate_by_cells,
)
from app.locate import locate_code, translate
from app.records import Observer, observed_footprint, observed_from_tasks, restate
from app.schemas import (
    BoundarySubject,
    BrowseRequest,
    CampaignSubject,
    CompareRequest,
    ExamplesRequest,
    FootprintRequest,
    LocateRequest,
    MatchRequest,
    MatchSide,
    ProjectSubject,
    Signed,
    TenantsRequest,
    TranslateRequest,
)
from app.settings import Settings
from app.similarity import (
    BASIS_CODE,
    Budget,
    Pair,
    TooMuch,
    choose,
    picture,
    read_places,
    score_pairs,
)
from app.sources import BoundarySource, SeedSource, all_projects
from app.subjects import campaign_footprint, holds, project_footprint, trees_holding_all
from app.tree import Tree, build_tree

EXAMPLE_PATHS = ("/footprint", "/compare", "/locate", "/translate")


class Crosswalk:
    def __init__(
        self,
        settings: Settings,
        source: BoundarySource,
        cache: TreeCache,
        observer: Observer | None = None,
    ) -> None:
        self.settings = settings
        self.source = source
        self.cache = cache
        self.observer = observer
        self.geometry = GeometryStore(settings, source)
        # Tenants answered from the made-up seed files; the app sets it when it starts.
        self.seed_tenants: frozenset[str] = frozenset()
        self.sign_in_available = False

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
                    "this sign-in cannot list hierarchy types; name the hierarchy type",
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

    def _header(self, request: Signed, records: bool = False) -> dict:
        if not records:
            return {
                "tenantId": request.tenantId,
                "source": SOURCE_SHARED_CODES,
                "atomKind": ATOM_LEAF_CODE,
                "weightedBy": "units",
            }
        return {
            "tenantId": request.tenantId,
            "source": SOURCE_TASKS if request.recordsKind == "tasks" else SOURCE_RECORDS,
            "atomKind": ATOM_CELL,
            "weightedBy": {"households": "households", "tasks": "tasks"}.get(
                request.recordsKind, "records"
            ),
            # /translate replaces this with a split; /compare keeps it.
            "sharesAre": "overlap: a cell counts in full for every subject with records in it",
            "recordsKind": request.recordsKind,
            "cellResolution": self.settings.records_cell_resolution,
            "minimumCount": self.settings.records_min_count,
            "countsAre": (
                f"rounded down to a multiple of {self.settings.records_min_count}"
                if request.recordsKind == "tasks"
                else "exact, where at or above the minimum"
            ),
        }

    def _has_records(self, request: Signed) -> bool:
        return (
            self.settings.records_enabled
            and self.observer is not None
            and self.observer.has(request.tenantId)
        )

    def _observe(self, request: Signed, call: _Call, intended: list[Footprint]) -> list[_Observed]:
        """Each subject placed by records. The caller has already been allowed to read every
        tree involved; one summary read covers the boundary codes of all the subjects."""
        if not self._has_records(request):
            raise invalid(
                f"records mode is switched off or not set up for tenant {request.tenantId}"
            )
        self.source.confirm_records_access(request.tenantId, request.RequestInfo)
        if request.recordsKind == "tasks":
            return [self._observe_tasks(request, call, footprint) for footprint in intended]
        codes = sorted(frozenset().union(*(footprint.atoms for footprint in intended)))
        summaries = self.observer.observe(request.tenantId, codes, request.recordsKind)
        return [
            _Observed(
                observed_footprint(footprint, summaries),
                frozenset(code for code in footprint.atoms if not summaries[code].cells),
            )
            for footprint in intended
        ]

    def _observe_tasks(self, request: Signed, call: _Call, intended: Footprint) -> _Observed:
        """A project or campaign placed by its own tasks, done within the date window. Tasks
        are read for every project of the subject, not only the childless ones: field work is
        often filed on a project one level above the lowest."""
        if not intended.project_places:
            raise invalid(
                f"tasks belong to projects: {intended.label} is a boundary, so ask with "
                'recordsKind "all" or "households", or with a project or campaign'
            )
        window = self._window(request) or (None, None)
        span = (
            None if window[0] is None else window[0] * 86_400_000,
            None if window[1] is None else (window[1] + 1) * 86_400_000 - 1,
        )
        rows = self.observer.tasks(request.tenantId, sorted(intended.project_places), span)
        observed, silent, outside = observed_from_tasks(
            intended,
            call.trees[intended.hierarchy_type],
            rows,
            self.settings.records_cell_resolution,
            self.settings.records_min_count,
        )
        return _Observed(observed, silent, outside)

    def _geometry_header(self, request: Signed) -> dict:
        body = {
            "tenantId": request.tenantId,
            "source": SOURCE_GEOMETRY,
            "atomKind": ATOM_CELL,
            "weightedBy": "cells",
            "cellResolution": self.settings.geometry_cell_resolution,
        }
        radius = getattr(request, "pointRadiusMetres", None)
        return {**body, "pointRadiusMetres": radius} if radius else body

    def _by_geometry(self, request: Signed, intended: list[Footprint]) -> list[Footprint]:
        """Each subject placed by its boundaries' geometry. The boundary search answers any
        caller, so this is reached only with footprints already resolved through a tree,
        which is where this caller's access was checked."""
        codes: set[str] = set()
        for footprint in intended:
            codes |= footprint.atoms
            if footprint.kind in ("boundary", "project") and footprint.code:
                codes.add(footprint.code)
        most = self.settings.geometry_max_leaves
        if len(codes) > most:
            raise invalid(
                f"this needs the geometry of {len(codes)} boundaries and at most {most} are "
                "read in one request; ask about smaller areas"
            )
        raws = self.geometry.get(request.tenantId, sorted(codes), request.RequestInfo)
        radius = getattr(request, "pointRadiusMetres", None)
        return [geometry_footprint(f, raws, self.settings, radius) for f in intended]

    def _some_geometry(self, request: Signed, codes: frozenset[str]) -> bool:
        """Whether a few of these boundaries have any geometry at all. Asked in auto mode
        before the geometry of all of them is fetched: where no boundary has geometry, that
        would be many calls for nothing."""
        sample = spread(sorted(codes), self.settings.geometry_sample_codes)
        raws = self.geometry.get(request.tenantId, sample, request.RequestInfo)
        return any(raw is not None for raw in raws.values())

    def _placed_by_geometry(self, request: Signed, intended: list[Footprint]) -> list | None:
        """For auto mode: every subject placed by geometry, or None when any is not."""
        if not all(self._some_geometry(request, footprint.atoms) for footprint in intended):
            return None
        placed = self._by_geometry(request, intended)
        return placed if all(f.details["placedByGeometry"] for f in placed) else None

    def footprint(self, request: FootprintRequest) -> dict:
        call = self._open(request)
        intended = call.footprint(request.subject)
        budget = [self.settings.max_atoms_returned]

        def part(footprint: Footprint) -> dict:
            body = {
                "source": footprint.source,
                "atomKind": footprint.atom_kind,
                "units": len(footprint.atoms),
            }
            if request.includeAtoms:
                body["atoms"] = self._atoms(footprint.atoms, budget)
                body["atomsTruncated"] = len(body["atoms"]) < len(footprint.atoms)
            return body

        if request.mode == "geometry":
            (placed,) = self._by_geometry(request, [intended])
            return {
                **self._geometry_header(request),
                "subject": placed.describe(),
                **part(placed),
                "placedByGeometry": placed.details["placedByGeometry"],
                "geometryCoverage": placed.details["geometryCoverage"],
                "findings": [finding.as_dict() for finding in placed.findings],
            }
        if request.mode != "records":
            return {
                **self._header(request),
                "subject": intended.describe(),
                **part(intended),
                "findings": [finding.as_dict() for finding in intended.findings],
            }
        (seen,) = self._observe(request, call, [intended])
        observed = seen.footprint
        missing = {"atomKind": ATOM_LEAF_CODE, "units": len(seen.silent)}
        if request.includeAtoms:
            missing["atoms"] = self._atoms(seen.silent, budget)
        body = {
            **self._header(request, records=True),
            "subject": observed.describe(),
            "units": len(observed.atoms),
            "intended": part(intended),
            "observed": {**part(observed), "records": observed.weight()},
            "intendedNotObserved": missing,
            "findings": [finding.as_dict() for finding in observed.findings],
        }
        if seen.outside is None:
            body["observedNotIntended"] = None
            body["observedNotIntendedNote"] = (
                "not known for this kind of record: they are read only for the subject's own "
                'boundary codes. Ask with recordsKind "tasks" for a project or campaign'
            )
        else:
            # By code: tasks filed under a boundary outside the one their own project holds.
            body["observedNotIntended"] = {
                "atomKind": ATOM_LEAF_CODE,
                "units": len(seen.outside),
                "records": sum(seen.outside.values()),
            }
            if request.includeAtoms:
                listed = self._atoms(frozenset(seen.outside), budget)
                body["observedNotIntended"]["atoms"] = listed
        return {**body, **self._against_geometry(request, intended, observed, budget)}

    def _against_geometry(
        self, request: FootprintRequest, intended: Footprint, observed: Footprint, budget: list
    ) -> dict:
        """Where the subject's boundaries also carry geometry: what was observed against what
        was intended, cell for cell. The observed counts are the ones already released, so
        the minimum and the rounding of task counts apply here as everywhere."""
        settings = self.settings
        if not self._some_geometry(request, intended.atoms):
            return {}
        if settings.geometry_cell_resolution != settings.records_cell_resolution:
            return {
                "observedNotIntendedByCellNote": (
                    "geometry and records are set to different cell sizes, so they cannot be "
                    "compared cell for cell"
                )
            }
        (placed,) = self._by_geometry(request, [intended])
        if not placed.details["placedByGeometry"]:
            return {}
        outside, unseen = observed.atoms - placed.atoms, placed.atoms - observed.atoms
        beyond = {
            "atomKind": ATOM_CELL,
            "units": len(outside),
            "records": observed.weight(outside),
        }
        if request.includeAtoms:
            beyond["atoms"] = self._atoms(outside, budget)
        return {
            "intendedByGeometry": {
                "source": SOURCE_GEOMETRY,
                "atomKind": ATOM_CELL,
                "units": len(placed.atoms),
                "geometryCoverage": placed.details["geometryCoverage"],
            },
            "observedNotIntendedByCell": beyond,
            "intendedNotObservedByCell": {"atomKind": ATOM_CELL, "units": len(unseen)},
        }

    def compare(self, request: CompareRequest) -> dict:
        if len(request.subjects) > self.settings.max_subjects:
            raise invalid(f"at most {self.settings.max_subjects} subjects can be compared")
        call = self._open(request)
        resolved = [call.footprint(s) for s in request.subjects]
        if len({footprint.label for footprint in resolved}) != len(resolved):
            raise invalid("two subjects have the same label; give each its own label")
        window = self._window(request)
        footprints = [f for f in resolved if not _outside(f, window)]
        labels = [footprint.label for footprint in footprints]
        trees = [call.trees[n] for n in dict.fromkeys(f.hierarchy_type for f in footprints)]
        reason = engine.not_comparable_reason(trees)
        # Best source first: shared codes, then geometry, then records. Cells are common
        # ground even where codes are not, so for the last two the trees need share none.
        placed = records = None
        if request.mode == "geometry":
            placed = self._by_geometry(request, footprints)
            missing = [f.label for f in placed if not f.details["placedByGeometry"]]
            reason = f"not placed by geometry: {', '.join(missing)}" if missing else None
        elif request.mode == "auto" and reason is not None:
            placed = self._placed_by_geometry(request, footprints)
            reason = reason if placed is None else None
        if placed is not None:
            footprints = placed
        elif request.mode == "records" or (
            request.mode == "auto" and reason is not None and self._has_records(request)
        ):
            records = True
            seen = self._observe(request, call, footprints)
            footprints, reason = [one.footprint for one in seen], None
        elif request.mode == "auto" and reason is not None:
            reason += "; geometry does not place every subject and records mode is not available"
        header = self._geometry_header(request) if placed is not None else None
        body = {
            **(header or self._header(request, bool(records))),
            "comparable": reason is None,
            "subjects": [footprint.describe() for footprint in footprints],
            "trees": engine.tree_overlap(trees),
            "zones": [],
            "matrix": [],
            "findings": [f.as_dict() for footprint in footprints for f in footprint.findings],
        }
        if window:
            body["window"] = {"from": iso(window[0]), "to": iso(window[1])}
            body["outsideWindow"] = [f.label for f in resolved if _outside(f, window)]
        if reason:
            return {**body, "reason": reason}
        zones = engine.find_zones(footprints)
        budget = [self.settings.max_atoms_returned]
        for zone in zones:
            row = {"subjects": [labels[i] for i in zone.members], "units": len(zone.atoms)}
            if records:
                row["records"] = {labels[i]: footprints[i].weight(zone.atoms) for i in zone.members}
            row.update(_overlap([footprints[i] for i in zone.members], window))
            if request.includeAtoms:
                row["atoms"] = self._atoms(zone.atoms, budget)
            body["zones"].append(row)
        if request.includeAtoms:
            listed = sum(len(row["atoms"]) for row in body["zones"])
            body["atomsTruncated"] = listed < sum(row["units"] for row in body["zones"])
        body["matrix"] = engine.pair_matrix(footprints, zones)
        for row, pair in zip(body["matrix"], combinations(footprints, 2), strict=True):
            row.update(_overlap(list(pair), window))
        return body

    def _window(self, request: Signed) -> Period | None:
        if getattr(request, "window", None) is None:
            return None
        window = (
            day_from_iso(request.window.start, "window.from"),
            day_from_iso(request.window.end, "window.to"),
        )
        if together([window]) is None:
            raise invalid("window.from is after window.to")
        return window

    def tenants(self, request: TenantsRequest) -> dict:
        """What this deployment serves and how. Seed tenants are made up and listed to
        anyone. The home tenant and the imported copies are named only to a caller who
        passes the check that gates using them: a household search in the home tenant."""
        settings = self.settings
        listed = [
            {
                "id": tenant,
                "kind": "seed",
                "signIn": "not needed",
                "answeredFrom": "made-up seed data",
                "modes": ["shared codes", "geometry", "records"],
            }
            for tenant in sorted(self.seed_tenants)
        ]
        accepted = None
        home = settings.access_home_tenant
        if settings.live and home and request.RequestInfo.get("authToken"):
            try:
                self.source.confirm_records_access(home, request.RequestInfo)
                accepted = True
            except CrosswalkError as error:
                if error.status not in (401, 403):
                    raise
                accepted = False
        if accepted:
            modes = ["records"] if settings.records_enabled else []
            listed.append(
                {
                    "id": home,
                    "kind": "home",
                    "signIn": "needed",
                    "answeredFrom": "HCM",
                    "modes": ["shared codes", "geometry"],
                }
            )
            listed.extend(
                {
                    "id": tenant,
                    "kind": "copied",
                    "signIn": "needed",
                    "answeredFrom": "an imported copy in the database, which HCM does not serve",
                    "modes": modes,
                }
                for tenant in sorted(settings.database_tenants)
            )
        answer = {
            "tenants": listed,
            "signInAvailable": self.sign_in_available,
            "maxSubjects": settings.max_subjects,
            "recordsMode": settings.records_enabled,
        }
        return answer if accepted is None else {**answer, "signInAccepted": accepted}

    def examples(self, request: ExamplesRequest) -> dict:
        """Worked examples for a seed tenant, from its seed file. Each example is a call to
        this service and the words to show with it; a page runs the call, so nothing about
        an example is written into the page. Real tenants have none."""
        found = None
        if request.tenantId in self.seed_tenants:
            found = SeedSource(self.settings.seed_dir).examples(request.tenantId)
        if found is None:
            raise not_found(f"tenant {request.tenantId} has no worked examples")
        steps = [*found.get("cards", []), *found.get("tour", [])]
        if any(step["call"]["path"] not in EXAMPLE_PATHS for step in steps):
            raise invalid("the examples file names a call this service does not have")
        return {"tenantId": request.tenantId, **{k: v for k, v in found.items() if k != "note"}}

    def suggest(self, request: Signed) -> dict:
        """An example to try on a real tenant, picked here so that no real code has to be
        written into a page or a file: a unit one level above the lowest of the tenant's first
        map, of about the size of a facility, and the second map to restate it in, at a fine
        level and at the level above. Always the same pick for the same trees. It passes
        through the trees' own access check like every other call."""
        call = self._open(request)
        trees = []
        # At most as many trees are tried as the cache may hold, whatever a tenant has.
        names = sorted(self._hierarchy_types(request))[: self.settings.tree_cache_max_trees]
        for name in names:
            try:
                tree = call.tree(name)
            except CrosswalkError as error:
                if error.status not in (401, 403, 404):
                    raise
                continue
            if len(tree.levels) >= 3:
                trees.append(tree)
            if len(trees) == 2:
                break
        if len(trees) < 2:
            raise not_found(f"tenant {request.tenantId} has no two maps to show an example with")
        own, other = trees
        wanted = (self.settings.suggest_min_leaves + self.settings.suggest_max_leaves) / 2

        def fit(code: str) -> tuple:
            size = len(own.leaves_of(code))
            inside = self.settings.suggest_min_leaves <= size <= self.settings.suggest_max_leaves
            return (not inside, abs(size - wanted), hashlib.sha256(code.encode()).hexdigest())

        code = min(own.codes_at(own.levels[-2]), key=fit)
        return {
            "tenantId": request.tenantId,
            "subject": {
                "hierarchyType": own.hierarchy_type,
                "code": code,
                "boundaryType": own.levels[-2],
                "leafUnits": len(own.leaves_of(code)),
            },
            "target": {
                "hierarchyType": other.hierarchy_type,
                "fine": other.levels[-2],
                "coarse": other.levels[-3],
            },
        }

    def browse(self, request: BrowseRequest) -> dict:
        """One step of walking a tree: its hierarchy types, or one page of one node's
        children. Never a whole tree: a page is at most BROWSE_PAGE_MAX rows, and the tree
        behind it passes the same access check as for every other call."""
        if request.hierarchyType is None:
            return {"tenantId": request.tenantId, "hierarchyTypes": self._hierarchy_types(request)}
        tree = self._open(request).tree(request.hierarchyType)
        if request.parent is None:
            parent, codes = None, [c for c, node in tree.nodes.items() if node.parent is None]
        elif request.parent in tree.nodes:
            node = tree.nodes[request.parent]
            parent = {
                "code": node.code,
                "boundaryType": node.boundary_type,
                "path": [
                    {"code": c, "boundaryType": tree.nodes[c].boundary_type} for c in node.path
                ],
            }
            codes = list(tree.children.get(request.parent, ()))
        else:
            raise not_found(
                f"boundary {request.parent} is not in hierarchy type {request.hierarchyType}"
            )
        if request.prefix:
            wanted = request.prefix.casefold()
            codes = [code for code in codes if code.casefold().startswith(wanted)]
        codes.sort()
        limit = min(request.limit, self.settings.browse_page_max)
        page = codes[request.offset : request.offset + limit]
        return {
            "tenantId": request.tenantId,
            "hierarchyType": request.hierarchyType,
            "levels": list(tree.levels),
            "parent": parent,
            "total": len(codes),
            "offset": request.offset,
            "limit": limit,
            "more": request.offset + len(page) < len(codes),
            "children": [
                {
                    "code": code,
                    "boundaryType": tree.nodes[code].boundary_type,
                    "hasChildren": bool(tree.children.get(code)),
                    "leafUnits": len(tree.leaves_of(code)),
                }
                for code in page
            ],
        }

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
        if request.code is None:
            return {
                **self._geometry_header(request),
                "by": "position",
                "trees": [self._locate_position(request, tree) for tree in trees],
            }
        return {
            "tenantId": request.tenantId,
            "code": request.code,
            "trees": locate_code(trees, request.code),
        }

    def _locate_position(self, request: LocateRequest, tree: Tree) -> dict:
        """Where a position falls in one tree. The position is used and then forgotten: it
        is not logged, not kept and not repeated in the answer or in any error."""
        name = tree.hierarchy_type
        scope = request.within.get(name)
        if scope is not None and scope not in tree.nodes:
            raise not_found(f"boundary {scope} is not in hierarchy type {name}")
        leaves = tree.leaves_of(scope) if scope else tree.all_leaves
        most = self.settings.geometry_max_leaves
        if len(leaves) > most:
            raise invalid(
                f"{name} has {len(leaves)} leaf boundaries here and geometry is read for at "
                f"most {most}; name a node of it to search within in `within`"
            )
        raws = self.geometry.get(request.tenantId, sorted(leaves), request.RequestInfo)
        matched = leaves_at(
            raws, sorted(leaves), self.settings, request.latitude, request.longitude
        )
        if not matched:
            return {"hierarchyType": name, "found": False, "leavesSearched": len(leaves)}
        (placed,) = locate_code([tree], next(iter(sorted(matched))))
        answer = {**placed, "matchedBy": matched[placed["path"][-1]["code"]]}
        answer["leavesSearched"] = len(leaves)
        if len(matched) > 1:
            # Overlapping boundaries: no winner is picked, the others are named.
            answer["alsoIn"] = sorted(matched)[1:]
        return answer

    def translate(self, request: TranslateRequest) -> dict:
        call = self._open(request)
        footprint = call.footprint(request.subject)
        own = call.trees[footprint.hierarchy_type]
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
        if request.mode == "geometry" or (request.mode == "auto" and reason):
            answer = self._translate_by_geometry(request, footprint, target, body)
            if answer is not None:
                return answer
        if request.mode == "records" or (
            request.mode == "auto" and reason and self._has_records(request)
        ):
            return self._translate_by_records(request, call, footprint, target, body)
        if reason:
            return {**body, "reason": reason, "units": []}
        allowed = self.settings.max_atoms_returned if request.includeAtoms else 0
        return {**body, **translate(footprint, target, request.target.boundaryType, allowed)}

    def match(self, request: MatchRequest) -> dict:
        """The places of the second tree that are the same as places of the first, each with
        a confidence, and the block a merged campaign's configuration takes."""
        sides, settings = (request.first, request.second), self.settings
        if request.first.hierarchyType == request.second.hierarchyType:
            raise invalid("name two different hierarchy types to match")
        call = self._open(request)
        trees = [call.tree(side.hierarchyType) for side in sides]
        codes = [_places_of(tree, side) for tree, side in zip(trees, sides, strict=True)]
        shared = set(codes[0]) & set(codes[1])  # one boundary in both trees: nothing to score
        places, without = [], []
        for tree, listed in zip(trees, codes, strict=True):
            listed = [code for code in listed if code not in shared]
            needed = {leaf for code in listed for leaf in tree.leaves_of(code)} | set(listed)
            if len(needed) > settings.geometry_max_leaves:
                raise invalid(
                    f"{tree.hierarchy_type} needs the geometry of {len(needed)} boundaries and at "
                    f"most {settings.geometry_max_leaves} are read; name a node in `within`"
                )
            raws = self.geometry.get(request.tenantId, sorted(needed), request.RequestInfo)
            read, _ = read_places(tree, listed, raws, settings.geometry_max_vertices)
            by_code = {code: place for code, place in read.items() if place.area > 0}
            places.append(list(by_code.values()))
            without.append([code for code in listed if code not in by_code])
        by_code = [{place.code: place for place in side} for side in places]
        budget = Budget(settings)

        def row(pair: Pair) -> dict:
            body = pair.describe()
            if request.includeMatrix and pair.basis != BASIS_CODE:
                budget.check()
                shapes = (by_code[0][pair.first], by_code[1][pair.second])
                body["matrix"] = picture(pair, shapes, settings)
            return body

        # Over a bound the whole request is refused: part of an answer would read as all of it.
        try:
            scored = score_pairs(*places, settings, budget)
            listed = [pair for pair in scored if pair.level >= settings.match_review_from]
            matched, review = choose(listed, settings.match_same_from)
            matched = [Pair(code, code, 1.0, BASIS_CODE) for code in sorted(shared)] + matched
            rows = [row(pair) for pair in matched]
            for_review = [{**row(pair), "reason": reason} for pair, reason in review]
        except TooMuch as problem:
            raise invalid(f"{problem}; name a node in `within`") from problem
        done = ({p.first for p in matched}, {p.second for p in matched})
        name = request.second.hierarchyType
        return {
            "tenantId": request.tenantId,
            "confidenceIs": "shared area divided by combined area; 1 is the same shape",
            "sameFrom": settings.match_same_from,
            "reviewFrom": settings.match_review_from,
            "matches": rows,
            "review": for_review,
            "unmatched": {
                side: [code for code in listed if code not in found]
                for side, listed, found in zip(("first", "second"), codes, done, strict=True)
            },
            "withoutShape": dict(zip(("first", "second"), without, strict=True)),
            "villages": [
                {
                    "boundaryCode": pair.first,
                    "similarVillage": [
                        {
                            "hierarchyType": name,
                            "boundaryCode": pair.second,
                            "confidence": pair.confidence,
                        }
                    ],
                }
                for pair in matched
            ],
        }

    def _translate_by_geometry(
        self, request: TranslateRequest, intended: Footprint, target: Tree, body: dict
    ) -> dict | None:
        """The subject's cells in the target tree's units, by the geometry of both. None in
        auto mode when geometry cannot answer, so that the next source is tried."""
        asked, level = request.mode == "geometry", request.target.boundaryType
        if not target.codes_at(level):
            raise invalid(f"{target.hierarchy_type} has no boundaries of type {level}")
        within = request.target.within
        if within is not None and within not in target.nodes:
            raise not_found(f"boundary {within} is not in hierarchy type {target.hierarchy_type}")
        leaves = target.leaves_of(within) if within else target.all_leaves
        most = self.settings.geometry_max_leaves
        if len(leaves) > most:
            if not asked:
                return None
            raise invalid(
                f"{target.hierarchy_type} has {len(leaves)} leaf boundaries here and geometry is "
                f"read for at most {most}; name a node to look within in target.within"
            )
        if not asked and not (
            self._some_geometry(request, intended.atoms) and self._some_geometry(request, leaves)
        ):
            return None
        (subject,) = self._by_geometry(request, [intended])
        header = {**body, **self._geometry_header(request), "subject": subject.describe()}
        header["findings"] = [finding.as_dict() for finding in subject.findings]
        if not subject.details["placedByGeometry"]:
            reason = f"not placed by geometry: {subject.label}"
            return {**header, "comparable": False, "reason": reason, "units": []} if asked else None
        raws = self.geometry.get(request.tenantId, sorted(leaves), request.RequestInfo)
        found = place(raws, sorted(leaves), self.settings, request.pointRadiusMetres)
        units: dict[str, frozenset[str]] = {}
        for leaf, cells in found.cells.items():
            if unit := target.ancestor_at(leaf, level):
                units[unit] = units.get(unit, frozenset()) | cells
        if not units and not asked:
            return None
        return {
            **header,
            "comparable": True,
            "targetLeaves": len(leaves),
            "targetLeavesWithGeometry": len(found.cells),
            **restate_by_cells(subject.atoms, units, level),
        }

    def _translate_by_records(
        self, request: TranslateRequest, call: _Call, intended: Footprint, target: Tree, body: dict
    ) -> dict:
        """Find the target tree's leaves with records in the subject's cells, then read the
        whole of each target unit those leaves belong to."""
        level = request.target.boundaryType
        if not target.codes_at(level):
            raise invalid(f"{target.hierarchy_type} has no boundaries of type {level}")
        subject = self._observe(request, call, [intended])[0].footprint
        near = self.observer.codes_near(request.tenantId, sorted(target.all_leaves), subject.atoms)
        unit_codes = {unit for code in near if (unit := target.ancestor_at(code, level))}
        leaves = sorted(frozenset().union(*(target.leaves_of(unit) for unit in unit_codes)))
        # The target tree's units have no tasks of their own: they are read as address records.
        kind = "all" if request.recordsKind == "tasks" else request.recordsKind
        summaries = self.observer.observe(request.tenantId, leaves, kind)
        units: dict[str, dict[str, int]] = {}
        for unit in unit_codes:
            cells = units.setdefault(unit, {})
            for code in target.leaves_of(unit):
                for cell, records in summaries[code].cells.items():
                    cells[cell] = cells.get(cell, 0) + records
        return {
            **body,
            **self._header(request, records=True),
            "comparable": True,
            "subject": subject.describe(),
            "findings": [finding.as_dict() for finding in subject.findings],
            "targetCodesLookedThrough": len(target.all_leaves),
            # Counted after the minimum is applied: a code with a few records there is not told.
            "targetCodesSharingCells": sum(
                1 for code in leaves if summaries[code].cells.keys() & subject.atoms
            ),
            **restate(subject, {u: c for u, c in units.items() if c}, level),
        }


def _places_of(tree: Tree, side: MatchSide) -> list[str]:
    """The codes of one side of a match, checked against the caller's own words."""
    if side.within and side.within not in tree.nodes:
        raise not_found(f"boundary {side.within} is not in hierarchy type {side.hierarchyType}")
    if side.boundaryType is None:
        return sorted(tree.leaves_of(side.within) if side.within else tree.all_leaves)
    if side.boundaryType not in tree.levels:
        raise not_found(f"{side.hierarchyType} has no level {side.boundaryType}")
    return sorted(
        code
        for code in tree.codes_at(side.boundaryType)
        if not side.within or side.within in tree.nodes[code].path
    )


def spread(codes: list[str], count: int) -> list[str]:
    """Up to `count` of the codes: the first, the last and the rest evenly between. Codes
    that sort together are often loaded together, so the first few alone would miss
    geometry that only a later part of a tree has."""
    if len(codes) <= count:
        return codes
    if count == 1:
        return codes[:1]
    step = (len(codes) - 1) / (count - 1)
    return [codes[round(position * step)] for position in range(count)]


def _outside(footprint: Footprint, window: Period | None) -> bool:
    """A dated subject that is not active on any day of the window. Boundaries never are."""
    if window is None or footprint.period is None:
        return False
    return together([footprint.period, window]) is None


def _overlap(footprints: list[Footprint], window: Period | None) -> dict:
    periods = [f.period for f in footprints if f.period is not None]
    return describe_overlap([*periods, window] if periods and window else periods) | {
        "datedSubjects": len(periods)
    }


@dataclass(frozen=True)
class _Observed:
    footprint: Footprint
    silent: frozenset[str]  # intended leaf codes with nothing shown
    outside: dict[str, int] | None = None  # tasks per code outside their project's boundary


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

    def footprint(self, subject: BoundarySubject | ProjectSubject | CampaignSubject) -> Footprint:
        if isinstance(subject, BoundarySubject):
            return boundary_footprint(self.tree(subject.hierarchyType), subject.code, subject.label)
        if isinstance(subject, ProjectSubject):
            projects = self._projects([subject.projectId], False)
            tree, type_from = self._tree_of(subject.hierarchyType, projects)
            return project_footprint(tree, projects[0], subject.label, type_from)
        if subject.rootProjectId:
            projects = all_projects(self._projects([subject.rootProjectId], True))
            most = self.service.settings.max_campaign_projects
            if len(projects) > most:
                raise invalid(
                    f"this root has {len(projects)} projects and at most {most} are accepted; "
                    "ask about a project lower down"
                )
        else:
            most = self.service.settings.max_campaign_project_ids
            if len(subject.projectIds) > most:
                raise invalid(f"a campaign can list at most {most} project ids")
            projects = self._projects(list(dict.fromkeys(subject.projectIds)), False)
        tree, type_from = self._tree_of(subject.hierarchyType, projects)
        return campaign_footprint(tree, projects, subject.rootProjectId, subject.label, type_from)

    def _projects(self, ids: list[str], with_descendants: bool) -> list[dict]:
        """Read with the caller's sign-in on every request; projects are never cached."""
        found = self.service.source.projects(
            self.request.tenantId, ids, with_descendants, self.request.RequestInfo
        )
        missing = set(ids) - {project.get("id") for project in found}
        if missing:
            raise not_found(f"{len(missing)} of {len(ids)} projects were not found")
        return found

    def _tree_of(self, named: str | None, projects: list[dict]) -> tuple[Tree, str]:
        """The hierarchy type a project was created with is not stored on the project. It is
        the one the caller names, or the single type that holds every project boundary.
        It is never guessed: with several candidates the caller is asked to name one."""
        if named:
            tree = self.tree(named)
            if not any(holds(tree, project) for project in projects):
                raise not_found(f"no project boundary is in hierarchy type {named} at its level")
            return tree, "request"
        names = self.service._hierarchy_types(self.request)
        if len(names) > self.service.settings.tree_cache_max_trees:
            raise invalid("too many hierarchy types to search; name the hierarchy type")
        readable = []
        for name in names:
            try:
                readable.append(self.tree(name))
            except CrosswalkError as error:
                if error.status not in (401, 403, 404):
                    raise
        candidates = trees_holding_all(projects, readable)
        if len(candidates) == 1:
            return candidates[0], "inferred: the only hierarchy type holding every project boundary"
        held = ", ".join(tree.hierarchy_type for tree in candidates) or "none"
        raise invalid(
            f"the hierarchy type cannot be told from the project boundaries (held by: {held}); "
            "name it in hierarchyType"
        )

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
