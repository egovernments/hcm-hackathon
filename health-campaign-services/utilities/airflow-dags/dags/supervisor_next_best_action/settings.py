"""Settings from the Airflow Variable supervisor_nba_config (Admin > Variables): one JSON object, all of it optional.

    {"MDMS_SCHEMA_CODE": "HCM.NBA_RULES", "NBA_DEFAULT_TIMEZONE": "UTC"}

A value here wins over the environment variable of the same name; what is not here comes from the environment.
It may hold the two passwords as well. Whoever may read or edit Variables may then see them, so keep that access small.
"""
from __future__ import annotations

VARIABLE = "supervisor_nba_config"
ALLOWED = ("MDMS_SEARCH_URL", "MDMS_SCHEMA_CODE", "MDMS_TENANT_ID", "CLICKHOUSE_URL", "CLICKHOUSE_USER",
           "CLICKHOUSE_PASSWORD", "CLICKHOUSE_DATABASE", "INSIGHTS_DB_HOST", "INSIGHTS_DB_PORT", "INSIGHTS_DB_NAME", "INSIGHTS_DB_USER",
           "INSIGHTS_DB_PASSWORD", "NBA_DEFAULT_TIMEZONE")


def apply(config, env) -> list[str]:
    """Put the settings of the variable into env and return their names. TypeError or ValueError when it cannot be used."""
    if config is None:
        return []
    if not isinstance(config, dict):
        raise TypeError(f"Airflow Variable {VARIABLE} must be a JSON object")
    wrong = sorted(set(config) - set(ALLOWED))
    if wrong:
        raise ValueError(f"Airflow Variable {VARIABLE}: not allowed: {', '.join(wrong)} (allowed: {', '.join(ALLOWED)})")
    values = {k: str(v).strip() for k, v in config.items() if v is not None and str(v).strip()}
    if any(k.startswith("INSIGHTS_DB_") for k in values):
        env.pop("INSIGHTS_DATABASE_URL", None)   # else the one URL of the environment would win over these
    env.update(values)
    return sorted(values)
