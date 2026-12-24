"""Put INVENTED staff into the copy of HCM's tables: who works in which health area.

    uv run python scripts/demo_staff.py

Only for a copy made by scripts/load_hcm_tables.py, never for a real HCM. seed.py does this by itself. Every
person has the last name "Demo", so nobody takes them for somebody real. Most health areas get one person;
some get two, so that the planner has to choose, and some get nobody. Run it again: the same people come back.
"""

from __future__ import annotations

import sys
from itertools import groupby
from pathlib import Path

from load_hcm_tables import (
    LOADED_BY,
    MADE_HERE,
    SCHEMA,
    LoadError,
    Tenant,
    copy_rows,
    in_schema,
    schema_comment,
)
from sqlalchemy import Connection, create_engine, text
from sqlalchemy.exc import SQLAlchemyError

from app.core.config import ConfigurationError, get_settings

TABLES = Path(__file__).with_name("hcm_staff_tables.sql")
NAMES = (
    "Amina", "Bruno", "Clara", "David", "Esther", "Felix", "Grace", "Hugo", "Irene", "Joseph", "Karim",
    "Lydia", "Moses", "Nadia", "Oscar", "Paula", "Ruth", "Samuel", "Teresa", "Victor",
)  # fmt: skip
WORKER, SUPERVISOR = "HEALTH_FACILITY_WORKER", "TEAM_SUPERVISOR"
# The roles of the people of the first health area of a zone, of the second, and so on, and then again.
PATTERN = ((WORKER,), (WORKER,), (WORKER, SUPERVISOR), (SUPERVISOR,), (WORKER,), ())


def add_demo_staff(connection: Connection, tenant: Tenant) -> int:
    """In the transaction of the caller. Returns the number of people."""
    if schema_comment(connection) != MADE_HERE:
        raise LoadError(
            f'the schema "{SCHEMA}" is not a copy made by load_hcm_tables.py, so it is left alone'
        )
    connection.exec_driver_sql(
        ";".join(
            f"DROP TABLE IF EXISTS {SCHEMA}.{t}"
            for t in ("eg_userrole_v1", "eg_user", "eg_hrms_jurisdiction", "eg_hrms_employee")
        )
    )
    in_schema(connection, TABLES)
    people = [
        (code, level, role)
        for _, areas in groupby(_health_areas(connection, tenant), key=lambda area: area[0])
        for number, (_, code, level) in enumerate(areas)
        for role in PATTERN[number % len(PATTERN)]
    ]
    employees, jurisdictions, users, roles = [], [], [], []
    for number, (code, level, role) in enumerate(people, start=1):
        user = tenant.row_id("eg_user", f"{code}/{role}")
        name = f"{NAMES[(number - 1) % len(NAMES)]} Demo"
        employees.append((number, user, f"DEMO_{number}", True, tenant.id, LOADED_BY, 0))
        area = tenant.row_id("eg_hrms_jurisdiction", f"{code}/{role}")
        jurisdictions.append((area, user, tenant.hierarchy, level, code, tenant.id, LOADED_BY, 0, True))
        users.append((number, user, name, True, tenant.id))
        roles.append((role, tenant.id, number, tenant.id))
    employee = "id uuid code active tenantid createdby createddate"
    copy_rows(connection, "eg_hrms_employee", employee.split(), employees)
    works_in = "uuid employeeid hierarchy boundarytype boundary tenantid createdby createddate isactive"
    copy_rows(connection, "eg_hrms_jurisdiction", works_in.split(), jurisdictions)
    copy_rows(connection, "eg_user", ("id", "uuid", "name", "active", "tenantid"), users)
    copy_rows(connection, "eg_userrole_v1", ("role_code", "role_tenantid", "user_id", "user_tenantid"), roles)
    return len(people)


def _health_areas(connection: Connection, tenant: Tenant) -> list[tuple[str | None, str, str]]:
    """Parent, code and level of every boundary with villages, in a fixed order.

    Villages are the lowest level, not every boundary without children: a copy can have zones that are empty.
    """
    query = f"""
        WITH tree AS (
            SELECT parent, code, boundarytype,
                   coalesce(cardinality(string_to_array(ancestralmaterializedpath, '|')), 0) AS depth
            FROM {SCHEMA}.boundary_relationship WHERE tenantid = :tenant AND hierarchytype = :hierarchy)
        SELECT parent, code, boundarytype FROM tree
        WHERE code IN (SELECT parent FROM tree WHERE depth = (SELECT max(depth) FROM tree))
        ORDER BY parent, code"""  # noqa: S608 - our own constant
    rows = connection.execute(text(query), {"tenant": tenant.id, "hierarchy": tenant.hierarchy})
    return [(parent, code, level) for parent, code, level in rows]


def main() -> None:
    settings = get_settings()
    tenant = Tenant(settings.hcm_tenant_id, settings.hcm_hierarchy_type, settings.hcm_locale)
    engine = create_engine(settings.require_database_url())
    try:
        with engine.begin() as connection:
            count = add_demo_staff(connection, tenant)
    except (LoadError, ConfigurationError, SQLAlchemyError) as exc:
        sys.exit(f"Nothing was changed: {exc}")
    finally:
        engine.dispose()
    print(f"{count:,} invented people work in the health areas now")


if __name__ == "__main__":
    main()
