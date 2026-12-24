"""Runtime settings. 12-factor: everything comes from environment variables (prefix ``MP_``) or
``microplanner/.env`` (found from this file's location, so it works from any working directory).

Secrets are ``SecretStr``: they print as ``**********`` and never end up in logs.

Never read ``os.environ`` anywhere else; import :func:`get_settings` instead.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import AliasChoices, Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

PACKAGE_DIR = Path(__file__).resolve().parents[1]  # app/
PROJECT_DIR = Path(__file__).resolve().parents[2]  # microplanner/ (where .env lives)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=PROJECT_DIR / ".env", env_prefix="MP_", extra="ignore", hide_input_in_errors=True
    )

    env: Literal["local", "test", "prod"] = "local"
    log_level: str = "INFO"
    # Asked from every caller when set (app/api/access.py). Required with env = "prod".
    access_password: SecretStr | None = Field(default=None, min_length=16)

    # Signs the personal links of a collection (Ch 14). Unset: plans can't collect their data with forms.
    link_secret: SecretStr | None = Field(default=None, min_length=32)

    # --- LLM (Claude via the official Anthropic SDK) ---
    llm_provider: Literal["claude", "fake"] = "fake"
    # Standard name, no MP_ prefix. If unset, the SDK falls back to an `ant auth login` profile.
    anthropic_api_key: SecretStr | None = Field(
        default=None, validation_alias=AliasChoices("ANTHROPIC_API_KEY", "MP_ANTHROPIC_API_KEY")
    )
    llm_model: str = "claude-opus-5-5"
    llm_effort: Literal["low", "medium", "high"] = "low"  # small, well-specified tasks
    llm_timeout_seconds: float = Field(default=30, gt=0)  # per try; after that the code decides alone
    llm_parallel_calls: int = Field(default=4, gt=0)  # sheets asked about at the same time

    # --- HCM / eGov ---
    hcm_base_url: str = "http://localhost:8080"
    # The schema of our database with HCM's tables. A server can have one for each state or country.
    hcm_schema: str = Field(default="hcm", pattern=r"^[a-z_][a-z0-9_]*$")
    hcm_tenant_id: str = "kb"
    hcm_hierarchy_type: str = "ADMIN"
    hcm_locale: str = "en_IN"
    hcm_auth_token: SecretStr | None = None
    # A JSON file instead of HCM's boundary service: {"tree": [...], "names": {...}} as in the tests.
    hcm_boundary_file: Path | None = None
    hcm_cache_seconds: float = Field(default=300, ge=0)  # boundaries change rarely; matching asks again

    # --- Storage ---
    storage_dir: Path = PROJECT_DIR / "var"  # uploaded files go to <storage_dir>/uploads/<plan>/
    # Our own Postgres + PostGIS (D18). No default on purpose: it is environment-specific and holds a
    # password. Local value: see .env.example. Read it through require_database_url().
    database_url: SecretStr | None = None
    # Tests create and drop this database. Default: database_url with "_test" added to the name.
    test_database_url: SecretStr | None = None

    # --- Upload limits (untrusted files) ---
    max_upload_bytes: int = Field(default=10 * 1024 * 1024, gt=0)
    max_unzipped_bytes: int = Field(default=100 * 1024 * 1024, gt=0)  # an xlsx is a zip file
    max_sheets: int = Field(default=50, gt=0)
    max_sheet_rows: int = Field(default=20_000, gt=0)
    max_sheet_columns: int = Field(default=200, gt=0)

    # --- Matching thresholds (rapidfuzz scores, 0-100) ---
    column_auto_accept: float = 90.0
    # A category (vehicle, road type...) has few different values. A column with more is not one, and its
    # values, perhaps names, are never sent to the AI.
    max_category_values: int = Field(default=50, gt=0)
    boundary_auto_match: float = 92.0
    # From this score a name is matched without asking if it is the only one that comes close and nothing
    # (numbers, kind, words) tells them apart: a typo.
    boundary_auto_typo: float = 88.0
    boundary_suggest: float = 70.0
    # A village whose health area is unknown is compared with every village of the plan's area. Above this
    # many comparisons (about 10 seconds) such villages get no suggestions until the health area is known.
    max_boundary_comparisons: int = Field(default=5_000_000, gt=0)

    # --- Outside data (Ch 10) ---
    # WorldPop's GeoTIFF of the country, on this server. Unset: plans are not compared with WorldPop.
    worldpop_file: Path | None = None
    worldpop_year: int | None = Field(default=None, ge=2000, le=2100)
    worldpop_radius_km: float = Field(default=2, gt=0, le=20)  # people further from every village don't count
    # An area is compared with WorldPop only if this share of its people lives in villages with a position.
    min_share_on_map: float = Field(default=0.7, ge=0, le=1)
    source_gap_percent: float = Field(default=15, gt=0)  # a larger difference becomes an issue
    max_household_rows: int = Field(default=500_000, gt=0)
    # A village with fewer registered households has no number and no position from them: a sum over
    # two families is almost a record about each of them.
    min_households: int = Field(default=5, ge=1)

    # --- Collecting data with forms (Ch 14) ---
    # A person in the field sees a note when their number is further from the last campaign than this.
    fill_warning_percent: float = Field(default=50, gt=0)

    # --- Buildings (Ch 10.9) ---
    # Google Open Buildings: a CSV of the area on this server, cut out with scripts/cut_buildings.py.
    # Unset: plans can't be checked against buildings.
    buildings_file: Path | None = None
    buildings_year: int | None = Field(default=None, ge=2000, le=2100)
    # Who made the file: the map has to say so. For a file with roofs of others as well, name them all.
    buildings_label: str = Field(default="Google Open Buildings", min_length=1, max_length=200)
    buildings_licence: str = Field(default="CC BY 4.0", min_length=1, max_length=200)
    buildings_min_area_m2: float = Field(default=10, ge=0)  # a smaller roof is a kiosk or a latrine
    buildings_min_confidence: float = Field(default=0.7, ge=0, le=1)  # how sure Google is that it is a roof
    max_buildings: int = Field(default=300_000, gt=0)  # in the area of one plan
    # Without an outline a building belongs to the nearest village, if that is not further than this.
    village_radius_km: float = Field(default=2, gt=0, le=20)
    # Buildings of nobody become an issue when this many stand together, each this near to the next one.
    gap_min_buildings: int = Field(default=10, gt=0)
    gap_group_metres: float = Field(default=200, gt=0, le=5000)
    # An extra camp is suggested if it brings at least this many more people within reach.
    min_camp_people: int = Field(default=200, gt=0)
    max_camps: int = Field(default=5, ge=0, le=20)  # suggested at the same time
    min_site_coverage: float = Field(default=0.8, ge=0, le=1)  # less of the people in reach is worth a note
    # First values of two rates; the user changes them per plan.
    site_reach_km: float = Field(default=3, gt=0, le=100)
    people_per_building: float = Field(default=4, gt=0, le=100)

    # --- Paths to bundled data ---
    profiles_dir: Path = PACKAGE_DIR / "profiles"
    master_data_dir: Path = PACKAGE_DIR / "master_data"
    context_dir: Path = PACKAGE_DIR / "context"

    def require_database_url(self) -> str:
        """The database URL, or a clear error saying how to set it."""
        if self.database_url is None:
            raise ConfigurationError(
                "MP_DATABASE_URL is not set. Copy .env.example to .env (local Postgres from "
                "docker-compose.yml) or export MP_DATABASE_URL."
            )
        return self.database_url.get_secret_value()

    def required_access_password(self) -> SecretStr | None:
        """The shared password, None if this server asks for none. A public server can't start without."""
        if self.access_password is None and self.env == "prod":
            raise ConfigurationError(
                "MP_ENV=prod needs MP_ACCESS_PASSWORD (at least 16 characters): the API has no login of "
                "its own. Make one with: openssl rand -hex 24"
            )
        return self.access_password


class ConfigurationError(RuntimeError):
    """Required configuration is missing or wrong. Raised at startup, before any request is served."""


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
