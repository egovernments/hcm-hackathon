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
    pg_host: str = ""
    pg_port: int = 5432
    pg_database: str = ""
    pg_user: str = ""
    pg_password: str = field(default="", repr=False)  # never shown in logs
    pg_sslmode: str = "require"
    campaign_path: Path = ROOT / "service" / "campaign.json"
    today: int = 2  # the campaign day the demo treats as today, when reading the shared database
    rules_path: Path = ROOT / "service" / "rules.json"
    mock_dir: Path = ROOT / "mock"
    store_path: Path = Path(tempfile.gettempdir()) / "six-pm-sharp.sqlite"

    @property
    def data_source(self) -> str:
        """'postgres' or 'clickhouse' when a full read-only login is configured, otherwise 'sample'."""
        if self.pg_host and self.pg_database and self.pg_user and self.pg_password:
            return "postgres"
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
        pg_host=env.get("PGHOST", ""),
        pg_port=int(env.get("PGPORT", "5432")),
        pg_database=env.get("PGDATABASE", ""),
        pg_user=env.get("PGUSER", ""),
        pg_password=env.get("PGPASSWORD", ""),
        pg_sslmode=env.get("PGSSLMODE", "require"),
        today=int(env.get("TODAY", "2")),
        store_path=Path(env.get("STORE_PATH") or Path(tempfile.gettempdir()) / "six-pm-sharp.sqlite"),
    )
