"""Settings: the defaults file, overridden by the environment. No values live in code."""

from __future__ import annotations

import json
import os
import re
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

import h3

ROOT = Path(__file__).resolve().parent.parent
DEFAULTS_FILE = ROOT / "defaults.env"
# Optional and never committed: the settings of one deployment, for a place that can pass
# only a few values in at run time. Read after the defaults and before the environment.
DEPLOY_FILE = ROOT / "deploy.env"


class SettingsError(ValueError):
    """A setting is missing or cannot be read."""


def read_defaults(path: Path = DEFAULTS_FILE) -> dict[str, str]:
    values: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        key, _, value = line.partition("=")
        values[key.strip()] = value.strip()
    return values


@dataclass(frozen=True)
class Settings:
    hcm_url: str
    hcm_timeout_seconds: float
    signin_enabled: bool
    hcm_signin_path: str
    hcm_client_id: str
    hcm_user_type: str
    signin_attempts_per_user: int
    signin_attempts_per_address: int
    signin_window_seconds: float
    signin_attempts_total: int
    signin_proxy_hops: int
    suggest_min_leaves: int
    suggest_max_leaves: int
    seed_dir: Path
    seed_dirs: tuple[Path, ...]  # seed_dir, then SEED_DIR_EXTRA when it is set
    seed_with_hcm: bool
    definitions_path: str
    relationships_path: str
    definitions_limit: int
    boundary_search_path: str
    geometry_batch_codes: int
    geometry_cell_resolution: int
    geometry_min_coverage: float
    geometry_max_leaves: int
    geometry_sample_codes: int
    geometry_max_cells: int
    geometry_max_vertices: int
    geometry_cache_max_codes: int
    match_same_from: float
    match_review_from: float
    match_cells: int
    match_picture_width: int
    match_max_pairs: int
    match_timeout_seconds: float
    match_cells_held: int
    match_max_sides: int
    match_max_codes: int
    match_layout_max_places: int
    project_search_path: str
    project_search_limit: int
    tree_cache_seconds: float
    tree_cache_max_trees: int
    max_subjects: int
    max_campaign_project_ids: int
    max_campaign_projects: int
    max_atoms_returned: int
    browse_page_max: int
    records_enabled: bool
    household_search_path: str
    database_url: str
    database_tenants: dict[str, str]
    access_home_tenant: str
    boundary_schema: str
    boundary_table: str
    boundary_entity_table: str
    records_table: str
    household_table: str
    project_table: str
    project_address_table: str
    task_table: str
    task_date_column: str
    records_cell_resolution: int
    records_bin_decimals: int
    records_min_count: int
    records_query_timeout_seconds: float
    records_batch_codes: int
    records_max_codes: int
    records_max_scan_codes: int
    records_scan_batch_codes: int
    records_total_timeout_seconds: float
    records_cache_seconds: float
    records_cache_max_codes: int
    log_level: str

    @property
    def live(self) -> bool:
        return bool(self.hcm_url)


def _positive(values: Mapping[str, str], key: str, kind: type = int):
    raw = values.get(key, "")
    try:
        number = kind(raw)
    except ValueError as error:
        raise SettingsError(f"{key} must be a number") from error
    if number <= 0:
        raise SettingsError(f"{key} must be greater than zero")
    return number


def _resolution(values: Mapping[str, str], key: str) -> int:
    resolution = int(_positive(values, key))
    if resolution > 15:
        raise SettingsError(f"{key} must be 15 or less")
    return resolution


def _share(values: Mapping[str, str], key: str) -> float:
    try:
        share = float(values[key])
    except ValueError as error:
        raise SettingsError(f"{key} must be a number") from error
    if not 0 <= share <= 1:
        raise SettingsError(f"{key} must be between 0 and 1")
    return share


def _match_levels(values: Mapping[str, str]) -> tuple[float, float]:
    """Above a half, a place can be the same as only one of several that do not overlap."""
    same_from, review_from = _share(values, "MATCH_SAME_FROM"), _share(values, "MATCH_REVIEW_FROM")
    if not 0 < review_from <= same_from or same_from <= 0.5:
        raise SettingsError(
            "MATCH_SAME_FROM must be above 0.5, and MATCH_REVIEW_FROM above 0 and no higher"
        )
    return same_from, review_from


def _hops(values: Mapping[str, str]) -> int:
    if not values["SIGNIN_PROXY_HOPS"].isdigit():
        raise SettingsError("SIGNIN_PROXY_HOPS must be 0 or more")
    return int(values["SIGNIN_PROXY_HOPS"])


def _switch(values: Mapping[str, str], key: str) -> bool:
    if values[key].lower() not in ("true", "false"):
        raise SettingsError(f"{key} must be true or false")
    return values[key].lower() == "true"


_TABLE_SETTINGS = (
    "RECORDS_TABLE",
    "HOUSEHOLD_TABLE",
    "BOUNDARY_SCHEMA",
    "BOUNDARY_TABLE",
    "BOUNDARY_ENTITY_TABLE",
    "PROJECT_TABLE",
    "PROJECT_ADDRESS_TABLE",
    "TASK_TABLE",
)
TASK_DATE_COLUMNS = ("actualstartdate", "clientcreatedtime", "createdtime", "plannedstartdate")


def _task_date(values: Mapping[str, str]) -> str:
    if values["TASK_DATE_COLUMN"] not in TASK_DATE_COLUMNS:
        raise SettingsError(f"TASK_DATE_COLUMN must be one of {', '.join(TASK_DATE_COLUMNS)}")
    return values["TASK_DATE_COLUMN"]


_IDENTIFIER = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
_METRES_PER_DEGREE = 111_320
BIN_TO_CELL_RATIO = 3  # the rounding step must be at least this many times smaller


def _schemas(values: Mapping[str, str]) -> dict[str, str]:
    try:
        schemas = json.loads(values["DATABASE_TENANTS"] or "{}")
    except ValueError as error:
        raise SettingsError("DATABASE_TENANTS must be a JSON object") from error
    tables = [values[key] for key in _TABLE_SETTINGS]
    names = [*tables, *(schemas.values() if isinstance(schemas, dict) else [""])]
    if not isinstance(schemas, dict) or not all(
        isinstance(name, str) and _IDENTIFIER.fullmatch(name) for name in names
    ):
        raise SettingsError(
            "DATABASE_TENANTS and the table settings must hold plain database names"
        )
    needed = ("HCM_URL", "DATABASE_URL", "ACCESS_HOME_TENANT")
    if schemas and not all(values[key] for key in needed):
        raise SettingsError(f"DATABASE_TENANTS needs {', '.join(needed)}: HCM must check callers")
    return schemas


def _cell_grid(values: Mapping[str, str]) -> tuple[int, int]:
    resolution = _resolution(values, "RECORDS_CELL_RESOLUTION")
    decimals = int(_positive(values, "RECORDS_BIN_DECIMALS"))
    edge = h3.average_hexagon_edge_length(resolution, unit="m")
    if _METRES_PER_DEGREE / 10**decimals * BIN_TO_CELL_RATIO > edge:
        raise SettingsError(
            "RECORDS_BIN_DECIMALS is too coarse for RECORDS_CELL_RESOLUTION: the rounding step "
            f"must be at least {BIN_TO_CELL_RATIO} times smaller than a cell edge"
        )
    return resolution, decimals


def load_settings(
    env: Mapping[str, str] | None = None, deploy_file: Path | None = None
) -> Settings:
    values = read_defaults()
    if deploy_file is not None and deploy_file.is_file():
        overrides = read_defaults(deploy_file)
        unknown = sorted(set(overrides) - set(values))
        if unknown:
            raise SettingsError(f"{deploy_file.name} names unknown settings: {', '.join(unknown)}")
        values.update(overrides)
    values.update({k: v for k, v in (os.environ if env is None else env).items() if k in values})
    seed_dir = Path(values["SEED_DIR"])
    resolution, decimals = _cell_grid(values)
    same_from, review_from = _match_levels(values)
    return Settings(
        hcm_url=values["HCM_URL"].rstrip("/"),
        hcm_timeout_seconds=_positive(values, "HCM_TIMEOUT_SECONDS", float),
        signin_enabled=_switch(values, "SIGNIN_ENABLED"),
        hcm_signin_path=values["HCM_SIGNIN_PATH"],
        hcm_client_id=values["HCM_CLIENT_ID"],
        hcm_user_type=values["HCM_USER_TYPE"],
        signin_attempts_per_user=_positive(values, "SIGNIN_ATTEMPTS_PER_USER"),
        signin_attempts_per_address=_positive(values, "SIGNIN_ATTEMPTS_PER_ADDRESS"),
        signin_window_seconds=_positive(values, "SIGNIN_WINDOW_SECONDS", float),
        signin_attempts_total=_positive(values, "SIGNIN_ATTEMPTS_TOTAL"),
        signin_proxy_hops=_hops(values),
        suggest_min_leaves=_positive(values, "SUGGEST_MIN_LEAVES"),
        suggest_max_leaves=_positive(values, "SUGGEST_MAX_LEAVES"),
        seed_dir=seed_dir if seed_dir.is_absolute() else ROOT / seed_dir,
        seed_dirs=tuple(
            dict.fromkeys(
                Path(name) if Path(name).is_absolute() else ROOT / name
                for name in (values["SEED_DIR"], values["SEED_DIR_EXTRA"])
                if name
            )
        ),
        seed_with_hcm=_switch(values, "SEED_WITH_HCM"),
        definitions_path=values["BOUNDARY_DEFINITIONS_PATH"],
        relationships_path=values["BOUNDARY_RELATIONSHIPS_PATH"],
        definitions_limit=_positive(values, "BOUNDARY_DEFINITIONS_LIMIT"),
        boundary_search_path=values["BOUNDARY_SEARCH_PATH"],
        geometry_batch_codes=_positive(values, "GEOMETRY_BATCH_CODES"),
        geometry_cell_resolution=_resolution(values, "GEOMETRY_CELL_RESOLUTION"),
        geometry_min_coverage=_share(values, "GEOMETRY_MIN_COVERAGE"),
        geometry_max_leaves=_positive(values, "GEOMETRY_MAX_LEAVES"),
        geometry_sample_codes=_positive(values, "GEOMETRY_SAMPLE_CODES"),
        geometry_max_cells=_positive(values, "GEOMETRY_MAX_CELLS"),
        geometry_max_vertices=_positive(values, "GEOMETRY_MAX_VERTICES"),
        geometry_cache_max_codes=_positive(values, "GEOMETRY_CACHE_MAX_CODES"),
        match_same_from=same_from,
        match_review_from=review_from,
        match_cells=_positive(values, "MATCH_CELLS"),
        match_picture_width=_positive(values, "MATCH_PICTURE_WIDTH"),
        match_max_pairs=_positive(values, "MATCH_MAX_PAIRS"),
        match_timeout_seconds=_positive(values, "MATCH_TIMEOUT_SECONDS", float),
        match_cells_held=_positive(values, "MATCH_CELLS_HELD"),
        match_max_sides=max(2, _positive(values, "MATCH_MAX_SIDES")),
        match_max_codes=_positive(values, "MATCH_MAX_CODES"),
        match_layout_max_places=_positive(values, "MATCH_LAYOUT_MAX_PLACES"),
        project_search_path=values["PROJECT_SEARCH_PATH"],
        project_search_limit=_positive(values, "PROJECT_SEARCH_LIMIT"),
        tree_cache_seconds=_positive(values, "TREE_CACHE_SECONDS", float),
        tree_cache_max_trees=_positive(values, "TREE_CACHE_MAX_TREES"),
        max_subjects=_positive(values, "MAX_SUBJECTS"),
        max_campaign_project_ids=_positive(values, "MAX_CAMPAIGN_PROJECT_IDS"),
        max_campaign_projects=_positive(values, "MAX_CAMPAIGN_PROJECTS"),
        max_atoms_returned=_positive(values, "MAX_ATOMS_RETURNED"),
        browse_page_max=_positive(values, "BROWSE_PAGE_MAX"),
        records_enabled=_switch(values, "RECORDS_ENABLED"),
        household_search_path=values["HOUSEHOLD_SEARCH_PATH"],
        database_url=values["DATABASE_URL"],
        database_tenants=_schemas(values),
        access_home_tenant=values["ACCESS_HOME_TENANT"],
        boundary_schema=values["BOUNDARY_SCHEMA"],
        boundary_table=values["BOUNDARY_TABLE"],
        boundary_entity_table=values["BOUNDARY_ENTITY_TABLE"],
        records_table=values["RECORDS_TABLE"],
        household_table=values["HOUSEHOLD_TABLE"],
        project_table=values["PROJECT_TABLE"],
        project_address_table=values["PROJECT_ADDRESS_TABLE"],
        task_table=values["TASK_TABLE"],
        task_date_column=_task_date(values),
        records_cell_resolution=resolution,
        records_bin_decimals=decimals,
        records_min_count=_positive(values, "RECORDS_MIN_COUNT"),
        records_query_timeout_seconds=_positive(values, "RECORDS_QUERY_TIMEOUT_SECONDS", float),
        records_batch_codes=_positive(values, "RECORDS_BATCH_CODES"),
        records_max_codes=_positive(values, "RECORDS_MAX_CODES"),
        records_max_scan_codes=_positive(values, "RECORDS_MAX_SCAN_CODES"),
        records_scan_batch_codes=_positive(values, "RECORDS_SCAN_BATCH_CODES"),
        records_total_timeout_seconds=_positive(values, "RECORDS_TOTAL_TIMEOUT_SECONDS", float),
        records_cache_seconds=_positive(values, "RECORDS_CACHE_SECONDS", float),
        records_cache_max_codes=_positive(values, "RECORDS_CACHE_MAX_CODES"),
        log_level=values["LOG_LEVEL"].upper(),
    )
