#!/bin/bash
# Starts Airflow 3 in one container: scheduler + dag-processor in the background, api-server (UI) in front.
# Nothing persists across restarts (no volume): the SQLite metadata DB is recreated each start.
set -euo pipefail
# user-service lookups go through the HCM gateway (open without login); the boundary-service is not
# used (boundary levels come from ClickHouse, see boundary_levels_from_clickhouse.py).
export EGOV_USER_SERVICE_BASE_URL="${EGOV_USER_SERVICE_BASE_URL:-${HCM_URL:-}}"
# MDMS v1-style search is served by mdms-v2 on this gateway (EGOV_MDMS_SEARCH_PATH in the Dockerfile)
export EGOV_MDMS_SERVICE_BASE_URL="${EGOV_MDMS_SERVICE_BASE_URL:-${HCM_URL:-}}"
python - <<'PY'
import json, os
json.dump({"admin": os.environ["AIRFLOW_ADMIN_PASSWORD"]},
          open("/opt/airflow/simple_auth_passwords.json", "w"))
PY
airflow db migrate
airflow scheduler &
airflow dag-processor &
exec airflow api-server --port 8080 --proxy-headers
