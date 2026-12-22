"""Settings, read from environment variables (and a local .env when present)."""
import os
from dataclasses import dataclass
from pathlib import Path


def _load_dotenv() -> None:
    for candidate in (Path.cwd() / ".env", Path(__file__).resolve().parents[2] / ".env"):
        if candidate.is_file():
            for line in candidate.read_text().splitlines():
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    key, value = line.split("=", 1)
                    os.environ.setdefault(key.strip(), value.strip())
            return


@dataclass(frozen=True)
class Settings:
    data_source: str
    database_url: str
    hcm_url: str
    hcm_tenant: str
    hcm_username: str
    hcm_password: str
    hcm_write: bool
    access_key: str
    allow_reset: bool
    allowed_origins: tuple
    team: str


def load_settings() -> Settings:
    _load_dotenv()
    env = os.environ.get
    return Settings(
        # On the sandbox a service is handed DATABASE_URL and nothing else, so its presence selects the real area.
        data_source=env("DATA_SOURCE") or ("sandbox" if env("DATABASE_URL") else "sample"),
        database_url=env("DATABASE_URL", ""),
        hcm_url=env("HCM_URL", "").rstrip("/"),
        hcm_tenant=env("HCM_TENANT", "kb"),
        hcm_username=env("HCM_USERNAME", ""),
        hcm_password=env("HCM_PASSWORD", ""),
        hcm_write=env("HCM_WRITE", "0") == "1",
        access_key=env("ACCESS_KEY", ""),
        allow_reset=env("ALLOW_RESET", "0") == "1",
        allowed_origins=tuple(o.strip() for o in env("ALLOWED_ORIGINS", "").split(",") if o.strip()),
        team=env("TEAM", ""),
    )
