"""Load and VALIDATE the extraction allow-list. Validation is code, not convention: a bad allow-list cannot be loaded."""
from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

import yaml

# The ONLY schema this tool may read. It is a constant: no function, flag or file can change it.
SOURCE_SCHEMA = "kb"
ALLOWLIST_PATH = Path(__file__).resolve().parent.parent / "allowlist.yml"

COLUMN_TYPES = {"text", "bigint", "integer", "double", "boolean"}
JSON_KEY_TYPES = {"integer", "number", "boolean", "token", "date_like"}
SCOPES = {"project_time", "via_task", "project_ids", "by_project", "stock_project_ref"}
TRANSFORMS = {"pseudonym_worker", "pseudonym_beneficiary", "party_by_type"}

# Whole tables that must never be extracted (personal data or no value for detection).
FORBIDDEN_TABLES = {
    "individual", "individual_identifier", "household", "household_member", "user_action", "user_location",
    "facility", "pgr_service", "users", "eg_user", "user",
    "address",          # household addresses and their coordinates: excluded from the first snapshot (nothing needs them)
}
# Column names (matched on the source column name, case-insensitive) that indicate personal or free-text data.
FORBIDDEN_COLUMN_RE = re.compile(
    r"(name|mobile|phone|email|photo|image|aadhaar|identifierid|identifiertype|dob|dateofbirth|gender|^age$|height|weight"
    r"|address(line)?[0-9]*$|doorno|landmark|street|building|pincode|city$|householdhead|father|husband|username"
    r"|^tag$|reasonifnotdelivered|waybill|^roles?$|signature|remarks?|comment|description|additionaldetails|fieldid"
    r"|^addressid$|latitude|longitude|^lat$|^lon$|^lng$)",
    re.I,
)
# Columns that are legitimately named like the above but are NOT personal (explicit, reviewed exceptions).
FORBIDDEN_COLUMN_EXCEPTIONS: set[tuple[str, str]] = set()
IDENT_RE = re.compile(r"^[a-z][a-z0-9_]{0,62}$")
JSON_KEY_RE = re.compile(r"^[A-Za-z][A-Za-z0-9]{0,63}$")
# JSON keys that must never be approved, whatever the type.
FORBIDDEN_JSON_KEY_RE = re.compile(
    r"(name|mobile|phone|email|photo|age$|gender|height|weight|head|uniquebeneficiaryid|beneficiaryid|member|address"
    r"|aadhaar|dob|birth|signature|remarks?|comment|latitude|longitude|^lat$|^lon$|^lng$)",
    re.I,
)
# Direct beneficiary identifiers: the ONLY acceptable form is the domain-separated beneficiary pseudonym. (`projectbeneficiaryid`
# and `project_beneficiary.id` are registration record ids, not the person's identifier, and are deliberately not matched.)
BENEFICIARY_ID_RE = re.compile(r"^(beneficiaryid|beneficiaryclientreferenceid|uniquebeneficiaryid|individualid)$", re.I)


class AllowlistError(ValueError):
    pass


@dataclass(frozen=True)
class Column:
    name: str          # source column
    type: str
    target: str        # column name in src.*
    transform: str | None = None
    type_column: str | None = None


@dataclass(frozen=True)
class JsonKey:
    name: str
    type: str


@dataclass(frozen=True)
class JsonFilter:
    column: str
    target: str
    keys: tuple[JsonKey, ...]


@dataclass(frozen=True)
class Table:
    name: str
    scope: str
    pk: str
    columns: tuple[Column, ...]
    json: tuple[JsonFilter, ...]

    def target_columns(self) -> list[str]:
        return [c.target for c in self.columns] + [j.target for j in self.json]


@dataclass(frozen=True)
class Allowlist:
    version: int
    tables: dict[str, Table]


def _check_ident(value: str, what: str) -> None:
    if not isinstance(value, str) or not IDENT_RE.match(value):
        raise AllowlistError(f"invalid {what}: {value!r}")


def parse(doc: dict) -> Allowlist:
    if not isinstance(doc, dict):
        raise AllowlistError("allow-list must be a mapping")
    if doc.get("source_schema") != SOURCE_SCHEMA:
        raise AllowlistError(f"source_schema must be {SOURCE_SCHEMA!r}")
    tables_doc = doc.get("tables")
    if not isinstance(tables_doc, dict) or not tables_doc:
        raise AllowlistError("tables must be a non-empty mapping")
    tables: dict[str, Table] = {}
    for tname, t in tables_doc.items():
        _check_ident(tname, "table name")
        if tname in FORBIDDEN_TABLES:
            raise AllowlistError(f"table {tname!r} is forbidden")
        if t.get("scope") not in SCOPES:
            raise AllowlistError(f"{tname}: unknown scope {t.get('scope')!r}")
        cols: list[Column] = []
        seen: set[str] = set()
        for c in t.get("columns") or []:
            name = c.get("name")
            _check_ident(name, f"{tname} column")
            if c.get("type") not in COLUMN_TYPES:
                raise AllowlistError(f"{tname}.{name}: type must be one of {sorted(COLUMN_TYPES)} (raw JSONB is not allowed)")
            if FORBIDDEN_COLUMN_RE.search(name) and (tname, name) not in FORBIDDEN_COLUMN_EXCEPTIONS:
                raise AllowlistError(f"{tname}.{name}: column name looks personal/free-text and is forbidden")
            target = c.get("as", name)
            _check_ident(target, f"{tname}.{name} target")
            tr = c.get("transform")
            if tr is not None and tr not in TRANSFORMS:
                raise AllowlistError(f"{tname}.{name}: unknown transform {tr!r}")
            tc = c.get("type_column")
            if (tr == "party_by_type") != (tc is not None):
                raise AllowlistError(f"{tname}.{name}: type_column is required for (and only for) party_by_type")
            if tr and c["type"] != "text":
                raise AllowlistError(f"{tname}.{name}: transformed columns must be text")
            if tr is None and re.search(r"(createdby|staffid)", name):
                raise AllowlistError(f"{tname}.{name}: worker identifiers must carry a pseudonym transform")
            if BENEFICIARY_ID_RE.match(name) and tr != "pseudonym_beneficiary":
                raise AllowlistError(f"{tname}.{name}: beneficiary identifiers must carry the pseudonym_beneficiary transform")
            if tr == "pseudonym_beneficiary" and not BENEFICIARY_ID_RE.match(name):
                raise AllowlistError(f"{tname}.{name}: pseudonym_beneficiary is only for beneficiary identifier columns")
            if target in seen or target.startswith("_"):
                raise AllowlistError(f"{tname}: duplicate or reserved target column {target!r}")
            seen.add(target)
            cols.append(Column(name, c["type"], target, tr, tc))
        names = {c.name for c in cols}
        for c in cols:
            if c.type_column and c.type_column not in names:
                raise AllowlistError(f"{tname}.{c.name}: type_column {c.type_column!r} must itself be an allowed column")
        if t.get("pk") not in names:
            raise AllowlistError(f"{tname}: pk must be one of the allowed columns")
        jfs: list[JsonFilter] = []
        for j in t.get("json") or []:
            col = j.get("column")
            _check_ident(col, f"{tname} json column")
            target = j.get("as")
            _check_ident(target, f"{tname}.{col} json target")
            if target in seen:
                raise AllowlistError(f"{tname}: duplicate target {target!r}")
            seen.add(target)
            keys: list[JsonKey] = []
            kseen: set[str] = set()
            for k in j.get("keys") or []:
                kn = k.get("name")
                if not isinstance(kn, str) or not JSON_KEY_RE.match(kn):
                    raise AllowlistError(f"{tname}.{col}: invalid json key {kn!r}")
                if FORBIDDEN_JSON_KEY_RE.search(kn):
                    raise AllowlistError(f"{tname}.{col}: json key {kn!r} looks personal and is forbidden")
                if k.get("type") not in JSON_KEY_TYPES:
                    raise AllowlistError(f"{tname}.{col}.{kn}: json type must be one of {sorted(JSON_KEY_TYPES)}")
                if kn in kseen:
                    raise AllowlistError(f"{tname}.{col}: duplicate json key {kn!r}")
                kseen.add(kn)
                keys.append(JsonKey(kn, k["type"]))
            if not keys:
                raise AllowlistError(f"{tname}.{col}: json filter needs at least one approved key")
            jfs.append(JsonFilter(col, target, tuple(keys)))
        tables[tname] = Table(tname, t["scope"], t["pk"], tuple(cols), tuple(jfs))
    return Allowlist(int(doc.get("version", 0)), tables)


def load(path: Path | str = ALLOWLIST_PATH) -> Allowlist:
    with open(path, "r", encoding="utf-8") as fh:
        return parse(yaml.safe_load(fh))
