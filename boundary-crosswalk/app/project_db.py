"""Projects of an imported-copy tenant, read from its schema in the project service's shape.

HCM does not serve such a tenant, so its project search cannot be used. The same fields are
read from the project table and its address table: id, parent, the hierarchy path, the dates
in epoch milliseconds and the one boundary the project holds."""

from __future__ import annotations

from psycopg import sql

from app.db import ReadOnlyDatabase
from app.errors import invalid
from app.settings import Settings

_PROJECTS = sql.SQL(
    "SELECT p.id, p.parent, p.projecthierarchy, p.startdate, p.enddate, p.name, p.projecttype,"
    " a.boundary, a.boundarytype"
    " FROM {schema}.{project} p LEFT JOIN {schema}.{address} a ON a.projectid = p.id"
    " WHERE p.isdeleted IS NOT TRUE AND {which}"
)
_BY_ID = sql.SQL("p.id = ANY(%s)")
# Descendants by the hierarchy path, which is indexed for prefix searches. One more than the
# cap is asked for, so that "too many" can be told from "exactly the cap".
_BELOW = sql.SQL("p.projecthierarchy LIKE %s LIMIT %s")


def _like(prefix: str) -> str:
    escaped = prefix.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return escaped + ".%"


class DatabaseProjects:
    def __init__(self, settings: Settings, database: ReadOnlyDatabase) -> None:
        self._settings = settings
        self._database = database

    def _read(self, tenant: str, which: sql.Composable, params: tuple) -> list[dict]:
        settings = self._settings
        query = _PROJECTS.format(
            schema=sql.Identifier(settings.database_tenants[tenant]),
            project=sql.Identifier(settings.project_table),
            address=sql.Identifier(settings.project_address_table),
            which=which,
        )
        found: dict[str, dict] = {}
        for row in self._database.rows(query, params, "projects"):
            project_id, parent, path, start, end, name, kind, boundary, boundary_type = row
            found.setdefault(
                project_id,
                {
                    "id": project_id,
                    "tenantId": tenant,
                    "name": name,
                    "projectType": kind,
                    "parent": parent or None,
                    "projectHierarchy": path,
                    "startDate": start,
                    "endDate": end,
                    "address": {"boundary": boundary, "boundaryType": boundary_type},
                },
            )
        return list(found.values())

    def projects(self, tenant: str, ids: list[str], with_descendants: bool) -> list[dict]:
        found = self._read(tenant, _BY_ID, (ids,))
        if not with_descendants:
            return found
        most = self._settings.max_campaign_projects
        for project in found:
            path = project["projectHierarchy"] or project["id"]
            below = self._read(tenant, _BELOW, (_like(path), most + 1))
            if len(below) > most:
                raise invalid(
                    f"this root has more than {most} projects below it; ask about a project "
                    "lower down"
                )
            project["descendants"] = below
        return found
