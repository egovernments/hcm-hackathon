"""Trees read from the read-only database, for tenants whose data is an imported copy.

HCM does not serve such a tenant: its boundary service and its household search refuse every
sign-in for it. So the tree comes from the boundary_relationship table, and the caller is
checked with a household search against one "home" tenant that HCM does serve. A caller HCM
would not show households in the home tenant is shown nothing from the copy."""

from __future__ import annotations

from psycopg import sql

from app.db import ReadOnlyDatabase
from app.errors import not_found
from app.project_db import DatabaseProjects
from app.settings import Settings
from app.sources import BoundarySource, RequestInfo

_TYPES = sql.SQL("SELECT DISTINCT hierarchytype FROM {table} WHERE tenantid = %s ORDER BY 1")
_ENTITIES = sql.SQL("SELECT code, geometry FROM {table} WHERE tenantid = %s AND code = ANY(%s)")
_NODES = sql.SQL(
    "SELECT code, boundarytype, parent FROM {table} WHERE tenantid = %s AND hierarchytype = %s"
)


def nest(rows: list[tuple]) -> list[dict]:
    """(code, boundaryType, parent) rows as the boundary service's nested nodes."""
    nodes = {
        code: {"code": code, "boundaryType": boundary_type, "children": []}
        for code, boundary_type, _ in rows
    }
    roots = []
    for code, _, parent in sorted(rows, key=lambda row: row[0]):
        (nodes[parent]["children"] if parent in nodes and parent != code else roots).append(
            nodes[code]
        )
    return roots


class DatabaseTrees:
    name = "database"

    def __init__(self, settings: Settings, database: ReadOnlyDatabase, hcm: BoundarySource) -> None:
        self._settings = settings
        self._database = database
        self._hcm = hcm
        self._projects = DatabaseProjects(settings, database)
        self._table = sql.Identifier(settings.boundary_schema, settings.boundary_table)
        self._entities = sql.Identifier(settings.boundary_schema, settings.boundary_entity_table)

    def _gate(self, request_info: RequestInfo) -> None:
        self._hcm.confirm_records_access(self._settings.access_home_tenant, request_info)

    def hierarchy_definitions(self, tenant: str, request_info: RequestInfo) -> list[dict]:
        self._gate(request_info)
        rows = self._database.rows(_TYPES.format(table=self._table), (tenant,), "hierarchy types")
        return [{"hierarchyType": name} for (name,) in rows]

    def relationships(self, tenant: str, hierarchy_type: str, request_info: RequestInfo) -> list:
        self._gate(request_info)
        query = _NODES.format(table=self._table)
        rows = self._database.rows(query, (tenant, hierarchy_type), "the boundary tree")
        if not rows:
            raise not_found(f"no tree for hierarchy type {hierarchy_type} in tenant {tenant}")
        return nest(rows)

    def confirm_access(
        self, tenant: str, hierarchy_type: str, top_level: str | None, request_info: RequestInfo
    ) -> None:
        self._gate(request_info)

    def confirm_records_access(self, tenant: str, request_info: RequestInfo) -> None:
        self._gate(request_info)

    def boundaries(self, tenant: str, codes: list[str], request_info: RequestInfo) -> list[dict]:
        """The boundary entities of the copy, with whatever geometry they carry. Behind the
        same check as the tree: unlike the boundary service's own search, this one refuses."""
        self._gate(request_info)
        query = _ENTITIES.format(table=self._entities)
        rows = self._database.rows(query, (tenant, codes), "boundary geometry")
        return [{"code": code, "tenantId": tenant, "geometry": geometry} for code, geometry in rows]

    def projects(
        self, tenant: str, ids: list[str], with_descendants: bool, request_info: RequestInfo
    ) -> list[dict]:
        self._gate(request_info)
        return self._projects.projects(tenant, ids, with_descendants)


class RoutedSource:
    """HCM for the tenants it serves, the database copy for the tenants named in settings."""

    name = "hcm and database"

    def __init__(self, settings: Settings, hcm: BoundarySource, copy: BoundarySource) -> None:
        self._copied = settings.database_tenants
        self._hcm = hcm
        self._copy = copy

    def _for(self, tenant: str) -> BoundarySource:
        return self._copy if tenant in self._copied else self._hcm

    def hierarchy_definitions(self, tenant: str, request_info: RequestInfo) -> list[dict]:
        return self._for(tenant).hierarchy_definitions(tenant, request_info)

    def relationships(self, tenant: str, hierarchy_type: str, request_info: RequestInfo) -> list:
        return self._for(tenant).relationships(tenant, hierarchy_type, request_info)

    def confirm_access(
        self, tenant: str, hierarchy_type: str, top_level: str | None, request_info: RequestInfo
    ) -> None:
        self._for(tenant).confirm_access(tenant, hierarchy_type, top_level, request_info)

    def confirm_records_access(self, tenant: str, request_info: RequestInfo) -> None:
        self._for(tenant).confirm_records_access(tenant, request_info)

    def boundaries(self, tenant: str, codes: list[str], request_info: RequestInfo) -> list[dict]:
        return self._for(tenant).boundaries(tenant, codes, request_info)

    def projects(
        self, tenant: str, ids: list[str], with_descendants: bool, request_info: RequestInfo
    ) -> list[dict]:
        return self._for(tenant).projects(tenant, ids, with_descendants, request_info)
