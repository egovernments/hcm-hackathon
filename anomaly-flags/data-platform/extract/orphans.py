"""Orphan (dangling reference) reporting, done INSIDE the database on the rows of the current batch. Parents are never
created, copied or guessed; children are never dropped; we only count. A reference is an orphan when it is non-null and no
parent row with that key exists anywhere in src."""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Relation:
    name: str
    child: str
    fk: str
    parent: str
    pk: str
    where: str | None = None     # optional extra condition on the child rows


RELATIONS = (
    Relation("project_task.projectid->project", "project_task", "projectid", "project", "id"),
    Relation("project_task.addressid->address", "project_task", "addressid", "address", "id"),
    Relation("project_task.projectbeneficiaryid->project_beneficiary", "project_task", "projectbeneficiaryid", "project_beneficiary", "id"),
    Relation("task_resource.taskid->project_task", "task_resource", "taskid", "project_task", "id"),
    Relation("project_address.projectid->project", "project_address", "projectid", "project", "id"),
    Relation("project_target.projectid->project", "project_target", "projectid", "project", "id"),
    Relation("project_staff.projectid->project", "project_staff", "projectid", "project", "id"),
    Relation("project_beneficiary.projectid->project", "project_beneficiary", "projectid", "project", "id"),
    Relation("project.parent->project", "project", "parent", "project", "id"),
    Relation("stock.referenceid->project", "stock", "referenceid", "project", "id", "c.referenceidtype = 'PROJECT'"),
)


def orphan_sql(batch_id: str) -> str:
    """One SQL expression yielding a jsonb object {relation: {checked, null_reference, orphans}} for this batch."""
    parts = []
    for r in RELATIONS:
        extra = f" AND {r.where}" if r.where else ""
        parts.append(
            f"'{r.name}', (SELECT jsonb_build_object('checked', count(*), "
            f"'null_reference', count(*) FILTER (WHERE c.{r.fk} IS NULL), "
            f"'orphans', count(*) FILTER (WHERE c.{r.fk} IS NOT NULL AND p.{r.pk} IS NULL)) "
            f"FROM src.{r.child} AS c LEFT JOIN src.{r.parent} AS p ON p.{r.pk} = c.{r.fk} "
            f"WHERE c._batch_id = '{batch_id}'::uuid{extra})"
        )
    return "jsonb_build_object(" + ", ".join(parts) + ")"
