"""Settings, read from environment variables only. No secret is stored in the repo."""
import os
import tempfile
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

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
    # Sign-in with an HCM account. HCM_URL is given by the hackathon platform to every deployed service.
    hcm_url: str = ""
    login_tenant: str = "kb"
    require_login: bool = False  # when set, the day API answers only to a signed-in HCM user
    login_roles: tuple = ()  # HCM role codes that may sign in; empty means any HCM employee login
    hcm_console_url: str = ""  # where the screen's 'HCM Console' link goes
    admin_roles: tuple = ()  # HCM role codes that may change the rule set of a campaign type; empty means: no check
    # HCM role codes that prepare and confirm the plan (the district supervisor). A signed-in user without one sees the
    # confirmed plan and cannot change it (the health facility supervisor). Empty means: no check.
    planner_roles: tuple = ()
    campaigns_dir: Path = ROOT / "service" / "campaigns"  # more campaigns to offer beside the main one, one file each
    campaign_type: str = ""  # which prepared rule set the campaign gets; empty means: from the campaign file, else the default set
    hourly_check: bool = False  # run the hourly check for today in the background, on the hour
    practice: bool = False  # adds the practice campaign on made-up data, for trying out situations day by day
    demo_reset: bool = False  # lets POST /reset clear a day on real data, for rehearsing the demo
    today: int | None = None  # a campaign day to treat as today, for a demonstration on a finished campaign. None: from the campaign's dates
    clickhouse_port: int = 443
    # Which campaign, area and cycle to read. All from the environment; none is kept in the repo.
    tenant: str = ""
    campaign_number: str = ""
    supervisor_node: str = ""
    cycle_start: date = date(2000, 1, 1)
    cycle_days: int = 4
    today_day: int = 2
    target_type: str = "INDIVIDUAL"
    capacity_factor: float = 1.28  # what a team can do in a day, as a share of its daily plan (assumed)
    rules_path: Path = ROOT / "service" / "rules.json"
    mock_dir: Path = ROOT / "mock"
    store_path: Path = Path(tempfile.gettempdir()) / "six-pm-sharp.sqlite"

    @property
    def data_source(self) -> str:
        """'postgres' or 'clickhouse' when a full read-only login is configured, otherwise 'sample'. Postgres wins if both are."""
        if self.pg_host and self.pg_database and self.pg_user and self.pg_password:
            return "postgres"
        full = (self.clickhouse_host and self.clickhouse_user and self.clickhouse_password
                and self.tenant and self.campaign_number and self.supervisor_node)
        return "clickhouse" if full else "sample"


def _from_database_url(env) -> dict:
    """PG settings from DATABASE_URL, which the hackathon platform gives every deployed service.

    Used only when USE_DATABASE_URL=1, so a plain start (the evaluator's) stays on sample data. PG* values win where set.
    """
    url = env.get("DATABASE_URL", "")
    if env.get("USE_DATABASE_URL") != "1" or not url:
        return {}
    u = urlsplit(url)
    found = dict(PGHOST=u.hostname or "", PGPORT=str(u.port or 5432), PGDATABASE=u.path.lstrip("/"),
                 PGUSER=unquote(u.username or ""), PGPASSWORD=unquote(u.password or ""),
                 PGSSLMODE=parse_qs(u.query).get("sslmode", ["require"])[0])
    return {k: v for k, v in found.items() if v and not env.get(k)}


def load(env=None) -> Settings:
    env = os.environ if env is None else env
    env = {**env, **_from_database_url(env)}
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
        today=int(env["TODAY"]) if env.get("TODAY") else None,
        demo_reset=env.get("DEMO_RESET") == "1",
        practice=env.get("PRACTICE_CAMPAIGN") == "1",
        campaign_type=env.get("CAMPAIGN_TYPE", "").strip().upper(),
        hourly_check=env.get("HOURLY_CHECK") == "1",
        hcm_url=env.get("HCM_URL", ""),
        login_tenant=env.get("HCM_LOGIN_TENANT", "kb"),
        require_login=env.get("REQUIRE_LOGIN") == "1",
        login_roles=tuple(r.strip() for r in env.get("LOGIN_ROLES", "").split(",") if r.strip()),
        hcm_console_url=env.get("HCM_CONSOLE_URL", ""),
        admin_roles=tuple(r.strip() for r in env.get("ADMIN_ROLES", "").split(",") if r.strip()),
        planner_roles=tuple(r.strip() for r in env.get("PLANNER_ROLES", "").split(",") if r.strip()),
        clickhouse_port=int(env.get("CLICKHOUSE_PORT", "443")),
        tenant=env.get("HCM_TENANT", ""),
        campaign_number=env.get("HCM_CAMPAIGN", ""),
        supervisor_node=env.get("HCM_SUPERVISOR_AREA", ""),
        cycle_start=date.fromisoformat(env.get("HCM_CYCLE_START", "2000-01-01")),
        cycle_days=int(env.get("HCM_CYCLE_DAYS", "4")),
        today_day=int(env.get("HCM_TODAY", "2")),
        target_type=env.get("HCM_TARGET_TYPE", "INDIVIDUAL"),
        capacity_factor=float(env.get("CAPACITY_FACTOR", "1.28")),
        store_path=Path(env.get("STORE_PATH") or Path(tempfile.gettempdir()) / "six-pm-sharp.sqlite"),
    )
