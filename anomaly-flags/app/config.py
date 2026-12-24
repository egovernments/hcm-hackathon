"""Settings. Everything secret or environment-specific is read from env vars."""
import datetime as dt
import logging
import os
import zoneinfo

log = logging.getLogger("anomaly.config")

# ---- time model (T04 locked defaults) -------------------------------------------------------------------------------------
# Every instant is stored as epoch SECONDS (UTC based, a float). The campaign has ONE named timezone, used wherever a local clock
# time or a local date is needed (working-hours rules, shift times, labels). Asia/Kolkata has no daylight-saving time.
# A campaign day is the half-open interval [start, end): the start instant belongs to it, the end instant does not.
CAMPAIGN_TZ_NAME = "Asia/Kolkata"


def _load_zone(name):
    try:
        return zoneinfo.ZoneInfo(name)
    except Exception:                    # no tz database on this machine (for example a minimal image on Windows)
        if name == "Asia/Kolkata":       # a fixed UTC+05:30 is exactly equivalent for this zone
            log.warning("no tz database found for %s: using the equivalent fixed UTC+05:30 offset", name)
            return dt.timezone(dt.timedelta(hours=5, minutes=30), name)
        raise


CAMPAIGN_TZ = _load_zone(CAMPAIGN_TZ_NAME)
IST = CAMPAIGN_TZ                         # historical name, kept for existing callers
SIM_DATE = dt.date(2026, 12, 22)  # the simulated campaign day


def ist(h: int, m: int = 0) -> float:
    return dt.datetime.combine(SIM_DATE, dt.time(h, m), IST).timestamp()


def hhmm_to_ts(s: str) -> float:
    h, m = s.split(":")
    return ist(int(h), int(m))


def utc_offset_seconds(ts: float) -> float:
    """The campaign timezone's offset from UTC at that instant, in seconds. Only for a valid timestamp (see records.valid_timestamp)."""
    return CAMPAIGN_TZ.utcoffset(dt.datetime.fromtimestamp(ts, CAMPAIGN_TZ)).total_seconds()


def local_minutes(ts: float) -> float:
    """Minutes since local (campaign timezone) midnight."""
    return ((ts + utc_offset_seconds(ts)) % 86400) / 60.0


def in_campaign_window(ts: float, start: float = None, end: float = None) -> bool:
    """Half-open: start <= ts < end. An event exactly at the start is inside; one exactly at the end is outside.
    (A definition and a helper only: the engine does not yet refuse events outside the window; that policy is decided later.)"""
    return (SIM_START if start is None else start) <= ts < (SIM_END if end is None else end)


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
# Totals per worker from HCM, made by data-platform/campaign_snapshot.py. Optional: without the file only the demo campaign is shown.
HCM_SNAPSHOT = os.environ.get("NIRAMAYA_HCM_SNAPSHOT", "data/hcm_campaigns.json")
DEMO_PIN = os.environ.get("DEMO_PIN", "niramaya")  # demo login only; set your own
DEMO_PIN_IS_DEFAULT = "DEMO_PIN" not in os.environ  # one shared PIN for every account: fine for a local demo, not for anything else
# The hackathon sandbox always sets TEAM, and gives the service a public address.
ON_SANDBOX = bool(os.environ.get("TEAM"))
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
# Optional AI explanations (app/llm_investigator.py): off unless exactly "1", on request only, synthetic data only.
AI_ENABLED = strict_flag(os.environ.get("NIRAMAYA_AI_ENABLED"))
# HCM totals are eGov's data. They go to the AI service only if this is exactly "1" as well (app/campaign_ai.py).
AI_HCM_TOTALS = strict_flag(os.environ.get("NIRAMAYA_AI_HCM_TOTALS"))
AI_MODEL = os.environ.get("NIRAMAYA_AI_MODEL", "claude-opus-5-6")
AI_MAX_TOKENS = int(os.environ.get("NIRAMAYA_AI_MAX_TOKENS", "8000"))             # per answer, thinking included
AI_DAILY_TOKENS = int(os.environ.get("NIRAMAYA_AI_DAILY_TOKENS", "200000"))       # per process, sliding 24 hours
AI_TIMEOUT_SECONDS = float(os.environ.get("NIRAMAYA_AI_TIMEOUT_SECONDS", "60"))
AI_BREAKER_FAILURES, AI_BREAKER_SECONDS = 3, 300                                  # pause after repeated failures
DEFAULT_SPEED = float(os.environ.get("REPLAY_SPEED", "150"))  # sim seconds per wall second
PUBLIC_BASE_URL = os.environ.get("PUBLIC_BASE_URL", "")
ALERT_WEBHOOK_URL = os.environ.get("ALERT_WEBHOOK_URL", "")  # optional: Slack/Telegram/n8n bridge
NOTIFY_RETRY_SECONDS = int(os.environ.get("NOTIFY_RETRY_SECONDS", "60"))   # minimum wait before an unsent alert is retried
NOTIFY_POLL_SECONDS = float(os.environ.get("NOTIFY_POLL_SECONDS", "2"))    # how often the delivery worker looks for due alerts
NOTIFY_BATCH = int(os.environ.get("NOTIFY_BATCH", "20"))                   # alerts attempted per delivery pass
NOTIFY_WORKERS = int(os.environ.get("NOTIFY_WORKERS", "4"))                # alerts sent in parallel, so one slow gateway call does not hold the rest
SMTP_HOST = os.environ.get("SMTP_HOST", "")
SMTP_PORT = int(os.environ.get("SMTP_PORT", "587"))
SMTP_USER = os.environ.get("SMTP_USER", "")
SMTP_PASSWORD = os.environ.get("SMTP_PASSWORD", "")
SMTP_FROM = os.environ.get("SMTP_FROM", "")
# The simulated people have made-up addresses. For a demo, e-mail alerts of a SYNTHETIC database go to this inbox instead.
DEMO_ALERT_EMAIL = os.environ.get("NIRAMAYA_DEMO_ALERT_EMAIL", "").strip()
