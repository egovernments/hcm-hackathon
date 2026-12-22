"""Settings, read from environment variables (and a local .env when present)."""
import os
import secrets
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
    data_source = env("DATA_SOURCE") or ("sandbox" if env("DATABASE_URL") else "sample")
    access_key = env("ACCESS_KEY", "")
    if data_source == "sandbox" and not access_key:
        # Real data is never served without a key. With none given, make one for this run and say it once
        # in the service's own log, which only the team can read.
        access_key = secrets.token_urlsafe(12)
        print(f"ACCESS_KEY was not set. Access key for this run: {access_key}", flush=True)
    return Settings(
        # On the sandbox a service is handed DATABASE_URL and nothing else, so its presence selects the real area.
        data_source=data_source,
        database_url=env("DATABASE_URL", ""),
        hcm_url=env("HCM_URL", "").rstrip("/"),
        hcm_tenant=env("HCM_TENANT", "kb"),
        hcm_username=env("HCM_USERNAME", ""),
        hcm_password=env("HCM_PASSWORD", ""),
        hcm_write=env("HCM_WRITE", "0") == "1",
        access_key=access_key,
        allow_reset=env("ALLOW_RESET", "0") == "1",
        allowed_origins=tuple(o.strip() for o in env("ALLOWED_ORIGINS", "").split(",") if o.strip()),
        team=env("TEAM", ""),
    )
