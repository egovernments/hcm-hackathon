"""Settings come from environment variables; nothing secret lives in the repository."""

import os


def env(name: str, default: str = "") -> str:
    # docker --env-file keeps quotes literally, so strip them.
    return os.environ.get(name, default).strip().strip("\"'")


CAMPAIGN = env("CAMPAIGN_NUMBER")
TENANT = env("TENANT_ID")
MODEL = env("CLAUDE_MODEL", "claude-opus-5-6")
# Names, user names, beneficiary IDs and location are masked unless this is "true".
SHOW_PERSONAL_DATA = env("SHOW_PERSONAL_DATA").lower() == "true"
LOCALE = env("BOUNDARY_LOCALE", "en_IN")

# Host names this server answers to. Add the public name when deploying.
ALLOWED_HOSTS = [h.strip() for h in env("ALLOWED_HOSTS", "127.0.0.1,localhost").split(",") if h.strip()]
