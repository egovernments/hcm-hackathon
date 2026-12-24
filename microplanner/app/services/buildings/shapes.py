"""Load the outlines of HCM's boundaries for a plan, and take them out again (docs/database.md, Ch 10.9)."""

from __future__ import annotations

import json
from collections.abc import Mapping
from typing import Any

from sqlalchemy import Text, delete, func, insert, literal, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Session, aliased

from app.adapters.db.models import (
    BoundaryShape,
    IssueSeverity,
    IssueType,
    ReferenceDataset,
    ReferenceSource,
)
from app.adapters.geo import RoofSource
from app.adapters.hcm.boundary import BoundaryNode, BoundarySource
from app.core.config import Settings
from app.core.errors import InvalidInputError, NotFoundError
from app.domain.actor import Actor
from app.services.buildings.geojson import BROKEN, Polygon, Shapes, read_shapes
from app.services.history.change_log import record
from app.services.issues.commands import NewIssue, sync_issues
from app.services.issues.wording import finding_key, some
from app.services.microplans.commands import get_microplan
from app.services.outside_data.commands import check_label, lock_for_data, look_at_buildings_again
from app.services.outside_data.compare import find_dataset
from app.services.planning.store import as_table
from app.services.upload.limits import check_size
from app.utils.ids import row_id, sha256_bytes

OVERLAP = "boundary_overlap"
NOT_OURS = "shape_outside_plan"
AROUND = "around_the_plan"  # the shape of a province or country: everybody is in it
SMALLEST_OVERLAP = 0.01  # of the smaller shape; two hand-drawn borders never fit exactly
KEPT_IN_EVIDENCE = 100


def load_shapes(
    session: Session,
    settings: Settings,
    microplan_id: str,
    actor: Actor,
    *,
    file_name: str,
    data: bytes,
    label: str,
    data_year: int,
    licence: str | None,
    boundaries: BoundarySource,
    roofs: RoofSource | None = None,
) -> ReferenceDataset:
    """The outlines of the plan's boundaries and, if the file has them, of its neighbours.

    Replaces the ones loaded before. A code the plan's area does not have counts as a neighbour.
    """
    label = check_label(label, data_year)
    check_size(data, settings)
    shapes = read_shapes(file_name, data)
    seen = get_microplan(session, microplan_id)
    nodes = {
        n.code: n for n in boundaries.descendants(seen.boundary_code)
    }  # before the lock: HCM can be slow
    if not nodes.keys() & shapes.by_code.keys():
        raise InvalidInputError(
            "none of these shapes has the HCM code of a boundary in the area of this plan"
        )
    return save_shapes(
        session,
        microplan_id,
        actor,
        shapes,
        label=label,
        data_year=data_year,
        sha256=sha256_bytes(data),
        licence=licence,
        nodes=nodes,
        roofs=roofs,
    )


def save_shapes(
    session: Session,
    microplan_id: str,
    actor: Actor,
    shapes: Shapes,
    *,
    label: str,
    data_year: int,
    sha256: str,
    licence: str | None = None,
    nodes: Mapping[str, BoundaryNode],
    roofs: RoofSource | None = None,
) -> ReferenceDataset:
    """``nodes``: HCM's boundaries in the area of the plan, by code."""
    plan = lock_for_data(session, microplan_id)
    old = find_dataset(session, plan.id, ReferenceSource.BOUNDARY_SHAPES)
    if old is not None:
        session.delete(old)
        session.flush()
    dataset = ReferenceDataset(
        id=row_id("ds"),
        microplan_id=plan.id,
        source=ReferenceSource.BOUNDARY_SHAPES,
        label=label,
        data_year=data_year,
        record_count=0,
        sha256=sha256,
        licence=" ".join((licence or "").split()) or None,
        loaded_by=actor.id,
    )
    session.add(dataset)
    session.flush()
    _save(session, dataset, shapes, nodes)
    record(
        session,
        plan.id,
        actor,
        "load_reference_data",
        target_table="reference_dataset",
        target_id=dataset.id,
        before=old.label if old else None,
        after=label,
        payload={
            "source": dataset.source.value,
            "data_year": data_year,
            "shapes": dataset.record_count,
            "skipped": dataset.skipped,
            "sha256": dataset.sha256,
        },
    )
    _check(session, plan.id, dataset)
    look_at_buildings_again(session, plan, roofs)
    return dataset


def remove_shapes(
    session: Session, microplan_id: str, actor: Actor, *, roofs: RoofSource | None = None
) -> None:
    plan = lock_for_data(session, microplan_id)
    old = find_dataset(session, plan.id, ReferenceSource.BOUNDARY_SHAPES)
    if old is None:
        raise NotFoundError("no boundary shapes are loaded for this plan")
    session.delete(old)
    session.flush()
    record(
        session,
        plan.id,
        actor,
        "remove_reference_data",
        target_table="reference_dataset",
        target_id=old.id,
        before=old.label,
    )
    sync_issues(session, plan.id, [], rules=(OVERLAP, NOT_OURS))
    look_at_buildings_again(session, plan, roofs)


# ---------------------------------------------------------------- write
def _save(
    session: Session, dataset: ReferenceDataset, shapes: Shapes, nodes: Mapping[str, BoundaryNode]
) -> None:
    codes = sorted(shapes.by_code)
    paths = {code: _path(code, nodes) for code in codes if code in nodes}
    rows = as_table(
        code=(Text(), codes),
        name=(Text(), [nodes[c].name if c in nodes else c for c in codes]),
        type=(Text(), [nodes[c].level if c in nodes else None for c in codes]),
        path=(Text(), [json.dumps(paths[c]) if c in paths else None for c in codes]),
        shape=(Text(), [_geojson(shapes.by_code[c]) for c in codes]),
    )
    # Crossing lines are repaired; what is left of a "village" without any width is thrown away.
    valid = func.ST_MakeValid(func.ST_SetSRID(func.ST_GeomFromGeoJSON(rows.c.shape), 4326))
    shape = func.ST_Multi(func.ST_CollectionExtract(valid, 3))
    ready = select(rows, shape.label("area")).cte("ready").prefix_with("MATERIALIZED")
    stmt = insert(BoundaryShape).from_select(
        ["id", "reference_dataset_id", "boundary_code", "boundary_name", "boundary_type", "path", "shape"],
        select(
            literal(dataset.id + ":") + ready.c.code,
            literal(dataset.id),
            ready.c.code,
            ready.c.name,
            ready.c.type,
            ready.c.path.cast(JSONB),
            ready.c.area,
        ).where(~func.ST_IsEmpty(ready.c.area)),
    )
    saved = len(list(session.scalars(stmt.returning(BoundaryShape.id))))
    around = _remove_around(session, dataset.id)
    skipped = dict(shapes.skipped)
    if broken := len(codes) - saved:
        skipped[BROKEN] = skipped.get(BROKEN, 0) + broken
    if around:
        skipped[AROUND] = around
    dataset.record_count, dataset.skipped = saved - around, skipped
    session.flush()


def _path(code: str, nodes: Mapping[str, BoundaryNode]) -> dict[str, str]:
    """HCM type -> code, from this boundary up to the area of the plan."""
    path: dict[str, str] = {}
    node = nodes.get(code)
    while node is not None:
        path[node.level] = node.code
        node = nodes.get(node.parent_code) if node.parent_code else None
    return path


def _geojson(polygons: list[Polygon]) -> str:
    return json.dumps({"type": "MultiPolygon", "coordinates": polygons})


def _remove_around(session: Session, dataset_id: str) -> int:
    """A shape from outside that has most of ours in it is above us, not next to us."""
    own, other = aliased(BoundaryShape), aliased(BoundaryShape)
    in_plan = (own.reference_dataset_id == dataset_id, own.path.is_not(None))
    total = select(func.count()).select_from(own).where(*in_plan).scalar_subquery()
    inside = (
        select(func.count())
        .select_from(own)
        .where(*in_plan, func.ST_Covers(other.shape, func.ST_PointOnSurface(own.shape)))
        .correlate(other)
        .scalar_subquery()
    )
    found = select(other.id).where(
        other.reference_dataset_id == dataset_id, other.path.is_(None), inside * 2 > total
    )
    gone = list(session.scalars(found))
    if gone:
        session.execute(delete(BoundaryShape).where(BoundaryShape.id.in_(gone)))
    return len(gone)


# ---------------------------------------------------------------- check
def _check(session: Session, microplan_id: str, dataset: ReferenceDataset) -> None:
    found = [*_overlaps(session, dataset.id), *_not_ours(session, dataset.id)]
    sync_issues(session, microplan_id, found, rules=(OVERLAP, NOT_OURS))


def _overlaps(session: Session, dataset_id: str) -> list[NewIssue]:
    """Two villages can't both have the same ground; a building in it gets the smaller one as its owner."""
    a, b = aliased(BoundaryShape), aliased(BoundaryShape)

    def square_metres(shape: Any) -> Any:
        return func.ST_Area(func.geography(shape))

    both = square_metres(func.ST_Intersection(a.shape, b.shape))
    smaller = func.least(square_metres(a.shape), square_metres(b.shape))
    share = (both / func.nullif(smaller, 0)).label("share")
    pairs = (
        select(a.boundary_code, a.boundary_name, b.boundary_code, b.boundary_name, both, share)
        .where(
            a.reference_dataset_id == dataset_id,
            b.reference_dataset_id == dataset_id,
            a.boundary_type == b.boundary_type,  # a village and its health area do overlap
            a.boundary_code < b.boundary_code,
            func.ST_Intersects(a.shape, b.shape),
            share > SMALLEST_OVERLAP,
        )
        .order_by(share.desc(), a.boundary_code, b.boundary_code)
    )
    found = session.execute(pairs).all()
    if not found:
        return []
    names = [f"{one} and {two} ({part:.0%})" for _, one, _, two, _, part in found]
    return [
        NewIssue(
            type=IssueType.PROBLEM,
            severity=IssueSeverity.WARNING,
            rule=OVERLAP,
            message=(
                f"The shapes of {len(found)} pair(s) of places overlap: {some(names)}. A building in both "
                "counts for the smaller one. Correct the shapes and upload them again."
            ),
            dedupe_key=finding_key(OVERLAP, (f"{one}+{two}" for one, _, two, *_ in found)),
            evidence={
                "pair_count": len(found),
                "pairs": [
                    {
                        "codes": [one, two],
                        "square_km": round(area / 1e6, 3),
                        "share_of_smaller": round(part, 3),
                    }
                    for one, _, two, _, area, part in found[:KEPT_IN_EVIDENCE]
                ],
            },
        )
    ]


def _not_ours(session: Session, dataset_id: str) -> list[NewIssue]:
    """Probably neighbours. A typing error in a code of ours would look the same, and hide a village."""
    stmt = (
        select(BoundaryShape.boundary_code)
        .where(BoundaryShape.reference_dataset_id == dataset_id, BoundaryShape.path.is_(None))
        .order_by(BoundaryShape.boundary_code)
    )
    codes = list(session.scalars(stmt))
    if not codes:
        return []
    return [
        NewIssue(
            type=IssueType.INFO,
            severity=IssueSeverity.INFO,
            rule=NOT_OURS,
            message=(
                f"{len(codes)} shape(s) have a code that the area of this plan does not have: {some(codes)}. "
                "Their buildings are counted as outside the plan. Check that no code is mistyped."
            ),
            dedupe_key=finding_key(NOT_OURS, codes),
            evidence={"shape_count": len(codes), "boundary_codes": codes[:KEPT_IN_EVIDENCE]},
        )
    ]
