"""Settings, read from environment variables only. No secret is stored in the repo."""
import os
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Settings:
    host: str = "0.0.0.0"
    port: int = 8080
    clickhouse_host: str = ""
    clickhouse_user: str = ""
    clickhouse_password: str = field(default="", repr=False)  # never shown in logs
    clickhouse_database: str = "analytics"
    rules_path: Path = ROOT / "service" / "rules.json"
    mock_dir: Path = ROOT / "mock"
    store_path: Path = Path(tempfile.gettempdir()) / "six-pm-sharp.sqlite"

    @property
    def data_source(self) -> str:
        """'clickhouse' when a full read-only login is configured, otherwise 'sample'."""
        full = self.clickhouse_host and self.clickhouse_user and self.clickhouse_password
        return "clickhouse" if full else "sample"


def load(env=None) -> Settings:
    env = os.environ if env is None else env
    return Settings(
        host=env.get("HOST", "0.0.0.0"),
        port=int(env.get("PORT", "8080")),
        clickhouse_host=env.get("CLICKHOUSE_HOST", ""),
        clickhouse_user=env.get("CLICKHOUSE_USER", ""),
        clickhouse_password=env.get("CLICKHOUSE_PASSWORD", ""),
        clickhouse_database=env.get("CLICKHOUSE_DATABASE", "analytics"),
        store_path=Path(env.get("STORE_PATH") or Path(tempfile.gettempdir()) / "six-pm-sharp.sqlite"),
    )
