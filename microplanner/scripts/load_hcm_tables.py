"""Put a copy of HCM's tables into our own database, in the schema "hcm", for a computer without HCM.

    uv run python scripts/load_hcm_tables.py --boundaries hcm_boundaries.json \\
        --outlines hcm_boundaries.geojson --facilities past_microplan.xlsx \\
        --households golden_set_households.csv --registered-on 2024-06-01

* --boundaries: the tree and the names, {"tree": [...], "names": {...}}, as in tests/fixtures/boundaries.json
* --outlines:   GeoJSON; the property "code" or "boundary_code" says whose outline it is, others are skipped
* --households: CSV with household_id, village_code, lat, lon, members
* --facilities: an HCM microplan workbook; only its sheet "microplan_facility" is read,
                with the columns latitude and longitude if it has them

Everything is loaded or nothing. A second run needs --replace, and only a copy made by this script is
replaced: never the tables of a real HCM. Files with real or anonymised HCM data stay outside the repository.
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
import uuid
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

from openpyxl import load_workbook
from psycopg import sql
from psycopg.types.json import Jsonb
from sqlalchemy import Connection, create_engine, text

from app.adapters.hcm.boundary import BoundaryNode, StaticBoundarySource, names_module
from app.core.config import get_settings
from app.services.planning.tree import usable_point

SCHEMA = "hcm"
MADE_HERE = "Copy of HCM tables, made by scripts/load_hcm_tables.py"
TABLES = Path(__file__).with_name("hcm_tables.sql")
LOADED_BY = "load_hcm_tables"
LARGEST_HOUSEHOLD = 1000  # the same limit as in HCM
FACILITY_SHEET = "microplan_facility"

Row = Sequence[Any]


class LoadError(ValueError):
    """A file can't be used. The message names the row, never what is in it."""


@dataclass(frozen=True)
class Tenant:
    id: str
    hierarchy: str
    locale: str

    def row_id(self, table: str, key: str) -> str:
        """The same id on every run, so two copies of the same files are equal."""
        return str(uuid.uuid5(uuid.NAMESPACE_URL, f"{table}/{self.id}/{key}"))


@dataclass(frozen=True)
class Files:
    boundaries: Path
    outlines: Path | None = None
    households: Path | None = None
    registered_on: date | None = None
    facilities: Path | None = None


def load(connection: Connection, tenant: Tenant, files: Files, *, replace: bool = False) -> dict[str, int]:
    """Create and fill the tables in the transaction of the caller. Returns the rows of each table."""
    make_schema(connection, replace=replace)
    now = _milliseconds(datetime.now(UTC))
    source = StaticBoundarySource(files.boundaries)
    roots = [root["code"] for root in json.loads(files.boundaries.read_text(encoding="utf-8"))["tree"]]
    nodes = [node for root in roots for node in source.descendants(root)]
    codes = {node.code for node in nodes}
    outlines = read_outlines(files.outlines, codes) if files.outlines else {}
    count = {
        "boundary_hierarchy": copy_rows(
            connection,
            "boundary_hierarchy",
            ("id", "tenantid", "hierarchytype", "boundaryhierarchy", "createdtime", "createdby"),
            [_hierarchy_row(tenant, source.levels(), now)],
        ),
        "boundary": copy_rows(
            connection,
            "boundary",
            ("id", "tenantid", "code", "geometry", "createdtime", "createdby"),
            (
                (
                    tenant.row_id("boundary", n.code),
                    tenant.id,
                    n.code,
                    Jsonb(outlines[n.code]) if n.code in outlines else None,
                    now,
                    LOADED_BY,
                )
                for n in nodes
            ),
        ),
        "boundary_relationship": copy_rows(
            connection,
            "boundary_relationship",
            (
                "id",
                "tenantid",
                "code",
                "hierarchytype",
                "boundarytype",
                "parent",
                "ancestralmaterializedpath",
                "createdtime",
                "createdby",
            ),
            _relationship_rows(tenant, nodes, now),
        ),
        "message": copy_rows(
            connection,
            "message",
            ("id", "locale", "code", "message", "tenantid", "module", "createdby"),
            (
                (
                    tenant.row_id("message", n.code),
                    tenant.locale,
                    n.code,
                    n.name,
                    tenant.id,
                    names_module(tenant.hierarchy),
                    1,
                )
                for n in nodes
            ),
        ),
    }
    if files.households:
        if files.registered_on is None:
            raise LoadError("--households needs --registered-on: the tool shows how old the data is")
        registered = _milliseconds(datetime.combine(files.registered_on, datetime.min.time(), UTC))
        count["household"] = _load_households(connection, tenant, files.households, registered)
    if files.facilities:
        count["facility"] = _load_facilities(connection, tenant, files.facilities, now)
    return count


def make_schema(connection: Connection, *, replace: bool) -> None:
    found = schema_comment(connection)
    if found is not None:
        if found != MADE_HERE:
            raise LoadError(f'the schema "{SCHEMA}" was not made by this script, so it is left alone')
        if not replace:
            raise LoadError(f'the schema "{SCHEMA}" is there already: add --replace to load it again')
        connection.exec_driver_sql(f"DROP SCHEMA {SCHEMA} CASCADE")
    connection.exec_driver_sql(f"CREATE SCHEMA {SCHEMA}")
    connection.exec_driver_sql(f"COMMENT ON SCHEMA {SCHEMA} IS '{MADE_HERE}'")
    in_schema(connection, TABLES)


def schema_comment(connection: Connection) -> str | None:
    """What the schema says about itself; "" if it says nothing, None if there is no schema."""
    query = "SELECT obj_description(oid, 'pg_namespace') FROM pg_namespace WHERE nspname = :name"
    found = connection.execute(text(query), {"name": SCHEMA}).first()
    return None if found is None else found[0] or ""


def in_schema(connection: Connection, statements: Path) -> None:
    """Run a file of CREATE TABLE statements in the schema."""
    path = connection.exec_driver_sql("SHOW search_path").scalar_one()
    connection.exec_driver_sql(f"SET LOCAL search_path TO {SCHEMA}")
    connection.exec_driver_sql(statements.read_text(encoding="utf-8"))
    connection.exec_driver_sql(f"SET LOCAL search_path TO {path}")


def read_outlines(path: Path, codes: set[str]) -> dict[str, dict[str, Any]]:
    found: dict[str, dict[str, Any]] = {}
    for number, feature in enumerate(json.loads(path.read_text(encoding="utf-8"))["features"], start=1):
        properties, geometry = feature.get("properties") or {}, feature.get("geometry") or {}
        code = properties.get("boundary_code") or properties.get("code")
        if code not in codes:
            continue  # a neighbour
        if geometry.get("type") not in ("Polygon", "MultiPolygon"):
            raise LoadError(f"{path.name}, shape {number}: not a polygon")
        found[code] = geometry
    if not found:
        raise LoadError(f"{path.name}: no shape has the code of one of the boundaries")
    return found


def unknown_localities(connection: Connection) -> int:
    """Households of a boundary that is not in the tree. HCM allows them; the tool can't use them."""
    count: int = connection.execute(
        text(
            f"SELECT count(*) FROM {SCHEMA}.household h JOIN {SCHEMA}.address a ON a.id = h.addressid "  # noqa: S608
            f"WHERE NOT EXISTS (SELECT 1 FROM {SCHEMA}.boundary b "
            "WHERE b.code = a.localitycode AND b.tenantid = h.tenantid)"
        )
    ).scalar_one()
    return count


def _hierarchy_row(tenant: Tenant, levels: list[str], now: int) -> Row:
    above = [None, *levels]
    types = [
        {"boundaryType": level, "parentBoundaryType": parent, "active": True}
        for level, parent in zip(levels, above, strict=False)
    ]
    key = tenant.row_id("boundary_hierarchy", tenant.hierarchy)
    return key, tenant.id, tenant.hierarchy, Jsonb(types), now, LOADED_BY


def _relationship_rows(tenant: Tenant, nodes: Iterable[BoundaryNode], now: int) -> Iterator[Row]:
    """HCM's path has every ancestor from the top down: "IN|IN_BR". A root has none. Parents come first."""
    below: dict[str, str] = {}  # code -> the path of its children
    for n in nodes:
        path = below[n.parent_code] if n.parent_code else None
        below[n.code] = f"{path}|{n.code}" if path else n.code
        yield (
            tenant.row_id("boundary_relationship", n.code),
            tenant.id,
            n.code,
            tenant.hierarchy,
            n.level,
            n.parent_code,
            path,
            now,
            LOADED_BY,
        )


def _load_households(connection: Connection, tenant: Tenant, path: Path, registered: int) -> int:
    addresses: list[Row] = []
    households: list[Row] = []
    seen: set[str] = set()
    with path.open(encoding="utf-8-sig", newline="") as file:
        reader = csv.DictReader(file)
        _need(path, reader.fieldnames or [], ("household_id", "village_code", "lat", "lon", "members"))
        for number, row in enumerate(reader, start=2):
            try:
                key, village, members = row["household_id"], row["village_code"], int(row["members"])
                point = _point(row["lat"], row["lon"])
            except (TypeError, ValueError):
                raise LoadError(f"{path.name}, row {number}: a number can't be read") from None
            if not key or not village or not 0 < members <= LARGEST_HOUSEHOLD:
                raise LoadError(f"{path.name}, row {number}: no id, no village or no usable size")
            if key in seen:
                raise LoadError(f"{path.name}, row {number}: this household is there twice")
            seen.add(key)
            address = tenant.row_id("address", f"household/{key}")
            addresses.append((address, tenant.id, *point, village, address))
            households.append(
                (
                    key,
                    tenant.id,
                    key,
                    members,
                    address,
                    LOADED_BY,
                    registered,
                    LOADED_BY,
                    registered,
                    1,
                    False,
                )
            )
    _copy_addresses(connection, addresses)
    return copy_rows(
        connection,
        "household",
        (
            "id",
            "tenantid",
            "clientreferenceid",
            "numberofmembers",
            "addressid",
            "createdby",
            "createdtime",
            "lastmodifiedby",
            "lastmodifiedtime",
            "rowversion",
            "isdeleted",
        ),
        households,
    )


def _load_facilities(connection: Connection, tenant: Tenant, path: Path, now: int) -> int:
    book = load_workbook(path, read_only=True, data_only=True)
    try:
        if FACILITY_SHEET not in book.sheetnames:
            raise LoadError(f'{path.name} has no sheet "{FACILITY_SHEET}"')
        rows = [list(row) for row in book[FACILITY_SHEET].iter_rows(values_only=True)]
    finally:
        book.close()
    names = [str(cell or "") for cell in (rows[0] if rows else [])]
    wanted = (
        "facility_code",
        "facility_name",
        "facility_type",
        "facility_status",
        "boundary_code",
        "facility_capacity_bales",
    )
    _need(path, names, wanted)
    at = [names.index(name) for name in wanted]
    position = [names.index(name) if name in names else None for name in ("latitude", "longitude")]
    addresses: list[Row] = []
    facilities: list[Row] = []
    for number, row in enumerate(rows[1:], start=2):
        code, name, kind, status, boundary, capacity = (row[i] for i in at)
        if code is None:
            continue
        try:
            point = _point(*(None if i is None else row[i] for i in position))
        except (TypeError, ValueError):
            raise LoadError(f"{path.name}, row {number}: the position can't be read") from None
        address = tenant.row_id("address", f"facility/{code}")
        addresses.append((address, tenant.id, *point, boundary, address))
        facilities.append(
            (
                code,
                tenant.id,
                code,
                status == "Permanent",
                name,
                kind,
                capacity,
                address,
                LOADED_BY,
                now,
                1,
                False,
            )
        )
    _copy_addresses(connection, addresses)
    return copy_rows(
        connection,
        "facility",
        (
            "id",
            "tenantid",
            "clientreferenceid",
            "ispermanent",
            "name",
            "usage",
            "storagecapacity",
            "addressid",
            "createdby",
            "createdtime",
            "rowversion",
            "isdeleted",
        ),
        facilities,
    )


def _copy_addresses(connection: Connection, rows: list[Row]) -> None:
    columns = ("id", "tenantid", "latitude", "longitude", "localitycode", "clientreferenceid")
    copy_rows(connection, "address", columns, rows)


def copy_rows(connection: Connection, table: str, columns: Sequence[str], rows: Iterable[Row]) -> int:
    """Postgres' COPY: 70,000 households take seconds instead of minutes."""
    driver = connection.connection.driver_connection
    assert driver is not None  # an open connection has one
    names = sql.SQL(", ").join(map(sql.Identifier, columns))
    target = sql.Identifier(SCHEMA, table)
    count = 0
    with (
        driver.cursor() as cursor,
        cursor.copy(sql.SQL("COPY {} ({}) FROM STDIN").format(target, names)) as copy,
    ):
        for row in rows:
            copy.write_row(row)
            count += 1
    return count


def _point(latitude: Any, longitude: Any) -> tuple[float | None, float | None]:
    """Both or none: a position with one half missing is an error."""
    if latitude in (None, "") and longitude in (None, ""):
        return None, None
    point = usable_point(float(latitude), float(longitude))
    if point is None:
        raise ValueError
    return point


def _need(path: Path, names: Sequence[str], wanted: Sequence[str]) -> None:
    missing = [name for name in wanted if name not in names]
    if missing:
        raise LoadError(f"{path.name} has no column {', '.join(missing)}")


def _milliseconds(moment: datetime) -> int:
    return int(moment.timestamp() * 1000)


def main() -> None:
    options = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    options.add_argument("--boundaries", type=Path, required=True)
    options.add_argument("--outlines", type=Path)
    options.add_argument("--households", type=Path)
    options.add_argument("--registered-on", type=date.fromisoformat, help="when: 2024-06-01")
    options.add_argument("--facilities", type=Path)
    options.add_argument("--replace", action="store_true", help="load again over an earlier copy")
    given = options.parse_args()
    settings = get_settings()
    tenant = Tenant(settings.hcm_tenant_id, settings.hcm_hierarchy_type, settings.hcm_locale)
    files = Files(given.boundaries, given.outlines, given.households, given.registered_on, given.facilities)
    engine = create_engine(settings.require_database_url())
    try:
        with engine.begin() as connection:
            for table, rows in load(connection, tenant, files, replace=given.replace).items():
                print(f"{SCHEMA}.{table:<22} {rows:>8,}")
            lost = unknown_localities(connection)
    except (ValueError, OSError, KeyError, TypeError) as exc:
        sys.exit(f"Nothing was loaded: {exc}")
    finally:
        engine.dispose()
    if lost:
        print(f"{lost:,} households are of a boundary that is not in the tree")


if __name__ == "__main__":
    main()
