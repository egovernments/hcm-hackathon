"""Runtime settings. 12-factor: everything comes from environment variables (prefix ``MP_``) or ``.env``.

Never read ``os.environ`` anywhere else; import :func:`get_settings` instead.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

PACKAGE_DIR = Path(__file__).resolve().parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="MP_", extra="ignore")

    env: Literal["local", "test", "prod"] = "local"
    log_level: str = "INFO"

    # --- LLM (Claude via the official Anthropic SDK). The SDK reads ANTHROPIC_API_KEY itself. ---
    llm_provider: Literal["claude", "fake"] = "fake"
    llm_model: str = "claude-opus-5-5"
    llm_effort: Literal["low", "medium", "high"] = "low"  # small, well-specified tasks

    # --- HCM / eGov ---
    hcm_base_url: str = "http://localhost:8080"
    hcm_tenant_id: str = "kb"
    hcm_hierarchy_type: str = "ADMIN"
    hcm_locale: str = "en_IN"
    hcm_auth_token: str | None = None

    # --- Storage ---
    upload_dir: Path = Path("var/uploads")
    checkpointer: Literal["memory", "postgres"] = "memory"
    database_url: str | None = None

    # --- Matching thresholds (rapidfuzz scores, 0-100) ---
    column_auto_accept: float = 90.0
    boundary_auto_match: float = 92.0
    boundary_suggest: float = 70.0

    # --- Paths to bundled data ---
    profiles_dir: Path = PACKAGE_DIR / "profiles"
    context_dir: Path = PACKAGE_DIR / "context"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
