"""Settings: the defaults file, overridden by the environment. No values live in code."""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULTS_FILE = ROOT / "defaults.env"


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
    seed_dir: Path
    definitions_path: str
    relationships_path: str
    definitions_limit: int
    project_search_path: str
    project_search_limit: int
    tree_cache_seconds: float
    tree_cache_max_trees: int
    max_subjects: int
    max_campaign_project_ids: int
    max_atoms_returned: int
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


def load_settings(env: Mapping[str, str] | None = None) -> Settings:
    values = read_defaults()
    values.update({k: v for k, v in (os.environ if env is None else env).items() if k in values})
    seed_dir = Path(values["SEED_DIR"])
    return Settings(
        hcm_url=values["HCM_URL"].rstrip("/"),
        hcm_timeout_seconds=_positive(values, "HCM_TIMEOUT_SECONDS", float),
        seed_dir=seed_dir if seed_dir.is_absolute() else ROOT / seed_dir,
        definitions_path=values["BOUNDARY_DEFINITIONS_PATH"],
        relationships_path=values["BOUNDARY_RELATIONSHIPS_PATH"],
        definitions_limit=_positive(values, "BOUNDARY_DEFINITIONS_LIMIT"),
        project_search_path=values["PROJECT_SEARCH_PATH"],
        project_search_limit=_positive(values, "PROJECT_SEARCH_LIMIT"),
        tree_cache_seconds=_positive(values, "TREE_CACHE_SECONDS", float),
        tree_cache_max_trees=_positive(values, "TREE_CACHE_MAX_TREES"),
        max_subjects=_positive(values, "MAX_SUBJECTS"),
        max_campaign_project_ids=_positive(values, "MAX_CAMPAIGN_PROJECT_IDS"),
        max_atoms_returned=_positive(values, "MAX_ATOMS_RETURNED"),
        log_level=values["LOG_LEVEL"].upper(),
    )
