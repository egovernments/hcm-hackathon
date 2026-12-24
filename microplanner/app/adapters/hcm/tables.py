"""Read HCM's own tables (docs/database.md, Ch 0.1). They are in our database, in a schema of
their own (``MP_HCM_SCHEMA``).

Only SELECT statements: the tables belong to HCM. ``scripts/hcm_tables.sql`` has their columns, and
``scripts/load_hcm_tables.py`` makes a copy for a computer without HCM. Of a household only the village, the
number of people, the position and the date are read, and of a user the id, the name and the roles (D8).
"""

from __future__ import annotations

import re
from collections.abc import Collection
from dataclasses import dataclass
from datetime import UTC, datetime
from logging import getLogger
from typing import Any, Protocol

from sqlalchemy import func, select, text
from sqlalchemy.exc import ProgrammingError
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.hcm.boundary import (
    BoundaryNode,
    BoundaryType,
    FoundArea,
    find_areas,
    names_module,
    top_down,
)
from app.core.config import ConfigurationError, Settings

NEEDED = (
    "boundary",
    "boundary_hierarchy",
    "boundary_relationship",
    "message",
    "household",
    "address",
    "facility",
)
# Who works where. The tool also works without them: then the planner types the names.
STAFF = ("eg_hrms_jurisdiction", "eg_hrms_employee", "eg_user", "eg_userrole_v1")
_ENCRYPTED = re.compile(r"\d+\|")  # how HCM's encryption service writes a value: "<number of the key>|<text>"
log = getLogger(__name__)

# The path of a boundary has every code above it, from the top down: "COD|COD_11". A root has none.
_NODES = """
    SELECT r.code, coalesce(m.message, r.code), r.boundarytype, r.parent,
           EXISTS (SELECT 1 FROM boundary_relationship c
                   WHERE c.parent = r.code AND c.tenantid = r.tenantid AND c.hierarchytype = r.hierarchytype)
    FROM boundary_relationship r
    LEFT JOIN message m
      ON m.tenantid = r.tenantid AND m.locale = :locale AND m.module = :module AND m.code = r.code
    WHERE r.tenantid = :tenant AND r.hierarchytype = :hierarchy
"""
_PARENTS_FIRST = (
    " ORDER BY coalesce(cardinality(string_to_array(r.ancestralmaterializedpath, '|')), 0), r.code"
)


@dataclass(frozen=True)
class RegisteredHousehold:
    boundary_code: str
    people: int | None
    latitude: float | None
    longitude: float | None
    registered: datetime


@dataclass(frozen=True)
class Facility:
    code: str
    name: str
    kind: str | None
    boundary_code: str
    point: tuple[float, float] | None  # latitude, longitude
    is_permanent: bool


@dataclass(frozen=True)
class StaffMember:
    user_id: str
    name: str
    roles: tuple[str, ...]
    boundary_code: str


class HcmData(Protocol):
    """What HCM knows about an area besides its boundaries. ``codes``: the boundaries of the area."""

    def households(self, codes: Collection[str], *, limit: int) -> list[RegisteredHousehold]:
        """In a fixed order, so that the same households give the same fingerprint."""

    def outlines(self, codes: Collection[str]) -> dict[str, Any]:
        """Boundary code -> GeoJSON geometry. HCM knows many boundaries without an outline."""

    def facilities(self, codes: Collection[str]) -> list[Facility]: ...

    def staff(self, codes: Collection[str]) -> list[StaffMember]:
        """Who works in exactly these boundaries, by name. Empty if this server may not read that."""


class HcmTables:
    """Implements :class:`HcmData` and :class:`.boundary.BoundarySource`."""

    def __init__(self, sessions: sessionmaker[Session], settings: Settings) -> None:
        self._sessions = sessions
        self._schema = settings.hcm_schema
        self._tenant = settings.hcm_tenant_id
        self._hierarchy = {"tenant": settings.hcm_tenant_id, "hierarchy": settings.hcm_hierarchy_type}
        self._names = {"locale": settings.hcm_locale, "module": names_module(settings.hcm_hierarchy_type)}

    def check(self) -> None:
        """At startup: a missing table is found now and not in the middle of a plan."""
        query = "SELECT " + ", ".join(f"to_regclass('{name}') IS NOT NULL" for name in NEEDED)
        missing = [name for name, there in zip(NEEDED, self._rows(query)[0], strict=True) if not there]
        if missing:
            raise ConfigurationError(
                f"HCM's tables are not in this database (schema {self._schema}: {', '.join(missing)}). "
                "Load a copy with scripts/load_hcm_tables.py; its --help says how"
            )
        try:
            known = self._levels()
        except ProgrammingError as exc:
            raise ConfigurationError(
                f"this user of the database may not read the schema {self._schema}"
            ) from exc
        if not known:
            raise ConfigurationError(
                f"HCM's tables have no boundaries for tenant {self._tenant!r} and hierarchy "
                f"{self._hierarchy['hierarchy']!r} (MP_HCM_TENANT_ID, MP_HCM_HIERARCHY_TYPE)"
            )

    # ------------------------------------------------------------ boundaries
    def descendants(self, root_code: str, *, fresh: bool = False) -> list[BoundaryNode]:
        inside = " AND (r.code = :root OR :root = ANY (string_to_array(r.ancestralmaterializedpath, '|')))"
        return self._nodes(inside, root=root_code)

    def node(self, code: str) -> BoundaryNode | None:
        return next(iter(self._nodes(" AND r.code = :code", code=code)), None)

    def levels(self) -> list[str]:
        return self._levels()

    def find(self, search: str, *, limit: int) -> list[FoundArea]:
        """Villages are left out: a plan is about an area with villages in it."""
        lowest = self._levels()[-1:]
        return find_areas(self._nodes(" AND r.boundarytype <> ALL (:lowest)", lowest=lowest), search, limit)

    def _nodes(self, which: str, **values: Any) -> list[BoundaryNode]:
        rows = self._rows(_NODES + which + _PARENTS_FIRST, **self._hierarchy, **self._names, **values)
        return [
            BoundaryNode(
                code=code, name=name, level=level, parent_code=parent or None, is_leaf=not has_children
            )
            for code, name, level, parent, has_children in rows
        ]

    def _levels(self) -> list[str]:
        query = (
            "SELECT boundaryhierarchy FROM boundary_hierarchy "
            "WHERE tenantid = :tenant AND hierarchytype = :hierarchy"
        )
        rows = self._rows(query, **self._hierarchy)
        return top_down([BoundaryType.model_validate(t) for t in rows[0][0]]) if rows else []

    # ------------------------------------------------------------ what HCM knows about them
    def households(self, codes: Collection[str], *, limit: int) -> list[RegisteredHousehold]:
        query = """
            SELECT a.localitycode, h.numberofmembers, a.latitude, a.longitude, h.createdtime
            FROM household h JOIN address a ON a.id = h.addressid
            WHERE h.tenantid = :tenant AND h.isdeleted IS NOT TRUE AND h.createdtime IS NOT NULL
              AND a.localitycode = ANY (:codes)
            ORDER BY h.id LIMIT :limit"""
        rows = self._rows(query, tenant=self._tenant, codes=list(codes), limit=limit)
        return [
            RegisteredHousehold(
                code, people, latitude, longitude, datetime.fromtimestamp(created / 1000, UTC)
            )
            for code, people, latitude, longitude, created in rows
        ]

    def outlines(self, codes: Collection[str]) -> dict[str, Any]:
        query = """
            SELECT code, geometry FROM boundary
            WHERE tenantid = :tenant AND code = ANY (:codes) AND jsonb_typeof(geometry) = 'object'
            ORDER BY code"""
        return {code: shape for code, shape in self._rows(query, tenant=self._tenant, codes=list(codes))}

    def facilities(self, codes: Collection[str]) -> list[Facility]:
        query = """
            SELECT f.id, f.name, f.usage, a.localitycode, a.latitude, a.longitude, f.ispermanent
            FROM facility f JOIN address a ON a.id = f.addressid
            WHERE f.tenantid = :tenant AND f.isdeleted IS NOT TRUE AND f.name IS NOT NULL
              AND a.localitycode = ANY (:codes)
            ORDER BY f.id"""
        return [
            Facility(
                code,
                name,
                kind,
                boundary,
                None if latitude is None or longitude is None else (latitude, longitude),
                bool(permanent),
            )
            for code, name, kind, boundary, latitude, longitude, permanent in self._rows(
                query, tenant=self._tenant, codes=list(codes)
            )
        ]

    def staff(self, codes: Collection[str]) -> list[StaffMember]:
        """Reads only the columns named here: the table of the users also has passwords and phones."""
        if not self._may_read_staff():
            return []
        # A code is there once for each tenant, so the name of the hierarchy is not needed to find it.
        query = """
            SELECT DISTINCT j.boundary, trim(u.uuid), u.name,
                   ARRAY(SELECT DISTINCT r.role_code FROM eg_userrole_v1 r
                         WHERE r.user_id = u.id AND r.user_tenantid = u.tenantid ORDER BY 1)
            FROM eg_hrms_jurisdiction j
            JOIN eg_hrms_employee e ON e.uuid = j.employeeid
            JOIN eg_user u ON u.uuid = CAST(e.uuid AS char(36))
            WHERE j.tenantid = :tenant AND j.boundary = ANY (:codes) AND j.isactive IS NOT FALSE
              AND e.active IS NOT FALSE AND u.active AND u.name IS NOT NULL
            ORDER BY j.boundary, u.name, trim(u.uuid)"""
        rows = self._rows(query, tenant=self._tenant, codes=list(codes))
        readable = [row for row in rows if not _ENCRYPTED.match(row[2])]
        if len(readable) < len(rows):
            log.warning(
                "HCM keeps the names of its staff encrypted, so %d were left out", len(rows) - len(readable)
            )
        return [StaffMember(user, name, tuple(roles), code) for code, user, name, roles in readable]

    def _may_read_staff(self) -> bool:
        """The rights can be on single columns only, which is better: see SECURITY.md."""
        may = (
            f"coalesce(has_any_column_privilege(to_regclass('{name}')::oid, 'SELECT'), false)"
            for name in STAFF
        )
        return bool(self._rows("SELECT " + " AND ".join(may))[0][0])

    def _rows(self, query: str, **values: Any) -> list[Any]:
        """The queries name no schema: until the end of the transaction, the one of the settings counts."""
        with self._sessions() as session:
            session.execute(select(func.set_config("search_path", self._schema, True)))
            return list(session.execute(text(query), values))
