#!/usr/bin/env bash
# Start every Airflow part in this one container.
# With AIRFLOW_ADMIN_PASSWORD set (in the server's .env), the web page's user "admin" gets
# that password. Without it, Airflow makes one up and prints it once at the start of the log.
set -euo pipefail

if [[ -n "${AIRFLOW_ADMIN_PASSWORD:-}" ]]; then
  umask 077
  python3 -c 'import json, os, sys; json.dump({"admin": os.environ["AIRFLOW_ADMIN_PASSWORD"]}, sys.stdout)' \
    > "${AIRFLOW_HOME}/simple_auth_manager_passwords.json.generated"
fi

exec airflow standalone
