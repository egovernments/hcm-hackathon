"""Settings. Everything secret or environment-specific is read from env vars."""
import datetime as dt
import os

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
SIM_DATE = dt.date(2026, 12, 22)  # the simulated campaign day


def ist(h: int, m: int = 0) -> float:
    return dt.datetime.combine(SIM_DATE, dt.time(h, m), IST).timestamp()


def hhmm_to_ts(s: str) -> float:
    h, m = s.split(":")
    return ist(int(h), int(m))


def local_minutes(ts: float) -> float:
    """Minutes since local (IST) midnight."""
    return ((ts + 19800) % 86400) / 60.0


SIM_START, SIM_END = ist(5), ist(21)          # replay window
SHIFT_START, SHIFT_END = ist(8), ist(16, 30)  # rostered field shift

CAMPAIGN_ID = "SMC-2026-C1"
CAMPAIGN_NAME = "SMC 2026 - Cycle 1 (synthetic)"

def strict_flag(raw) -> bool:
    """True only for the exact text "1". Unset, empty, "true", "yes", " 1", "0" and any typo are all False, so a missing or
    malformed value can never switch on something destructive."""
    return raw == "1"


# The application database (SQLite). It holds flags, audit, dismissals, investigations and rule history: it is application
# history, never rebuilt on start. Locally this is ./data/niramaya.db; the container image sets /data/niramaya.db on a volume.
DB_PATH = os.environ.get("DB_PATH", "data/niramaya.db")
# Permission for the manager's deliberate "Reset day" on a database that was seeded with SYNTHETIC demo data. Off unless the
# environment says exactly "1". It is never used at start-up: a restart does not reset, whatever this is set to.
ALLOW_DEMO_RESET = strict_flag(os.environ.get("NIRAMAYA_ALLOW_DEMO_RESET"))
DEMO_PIN = os.environ.get("DEMO_PIN", "niramaya")  # demo login only; set your own
DEMO_PIN_IS_DEFAULT = "DEMO_PIN" not in os.environ  # one shared PIN for every account: fine for a local demo, not for anything else
# Off by default: the sign-in page then asks for a user ID instead of listing every account to anonymous visitors.
SHOW_LOGIN_USERS = os.environ.get("SHOW_LOGIN_USERS", "0") == "1"
# Sessions and sign-in protection (all overridable by environment variable)
SESSION_TTL_SECONDS = int(os.environ.get("SESSION_TTL_SECONDS", str(8 * 3600)))   # a token stops working after this
LOGIN_MAX_FAILURES = int(os.environ.get("LOGIN_MAX_FAILURES", "5"))               # per client address + user id
LOGIN_USER_MAX_FAILURES = int(os.environ.get("LOGIN_USER_MAX_FAILURES", "30"))    # per user id, any address
LOGIN_WINDOW_SECONDS = int(os.environ.get("LOGIN_WINDOW_SECONDS", "300"))         # sliding window / lockout length
# Behind a reverse proxy the client address is in X-Forwarded-For. Only enable if the proxy sets it; otherwise it can be spoofed.
TRUST_PROXY = os.environ.get("TRUST_PROXY", "0") == "1"
# Investigations (rule-based analysis of each flag, produced in the background)
INVESTIGATION_ENABLED = os.environ.get("INVESTIGATION_ENABLED", "1") == "1"      # "0" switches processing off; stored results stay readable
INVESTIGATION_COOLDOWN_SECONDS = int(os.environ.get("INVESTIGATION_COOLDOWN_SECONDS", "30"))   # minimum gap between runs for one flag
INVESTIGATION_QUEUE_MAX = int(os.environ.get("INVESTIGATION_QUEUE_MAX", "1000"))  # jobs waiting; further automatic jobs are dropped
DEFAULT_SPEED = float(os.environ.get("REPLAY_SPEED", "150"))  # sim seconds per wall second
PUBLIC_BASE_URL = os.environ.get("PUBLIC_BASE_URL", "")
ALERT_WEBHOOK_URL = os.environ.get("ALERT_WEBHOOK_URL", "")  # optional: Slack/Telegram/n8n bridge
NOTIFY_RETRY_SECONDS = int(os.environ.get("NOTIFY_RETRY_SECONDS", "60"))   # minimum wait before an unsent alert is retried
SMTP_HOST = os.environ.get("SMTP_HOST", "")
SMTP_PORT = int(os.environ.get("SMTP_PORT", "587"))
SMTP_USER = os.environ.get("SMTP_USER", "")
SMTP_PASSWORD = os.environ.get("SMTP_PASSWORD", "")
SMTP_FROM = os.environ.get("SMTP_FROM", "")
