from pathlib import Path

SECRET_KEY = Path("/secrets/superset_key").read_text().strip()
SQLALCHEMY_DATABASE_URI = "sqlite:////app/superset_home/superset.db"
WTF_CSRF_ENABLED = True
TALISMAN_ENABLED = False  # plain HTTP on the private network only
SESSION_COOKIE_SAMESITE = "Lax"
RATELIMIT_ENABLED = False
APP_NAME = "Throwaway Superset: synthetic data"
