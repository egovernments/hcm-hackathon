#!/bin/bash
# Fills Dockerfile.template from secrets.env and deploys the Airflow container.
#
#   cd utilities/airflow-dags/hcm_analytics_deploy && bash build.sh
#
# The DAGs are taken from ../dags/hcm_analytics (copied into ./dags, the Docker build context).
#
# secrets.env (next to this script or set SECRETS_ENV=<path>; never committed) must define:
#   AIRFLOW_SECRET_KEY      random string: API secret key and JWT secret
#   AIRFLOW_ADMIN_PASSWORD  password of the Airflow UI user "admin"
#   CH_PASSWORD             password of the ClickHouse user "admin" (connection clickhouse_default)
#   AIRFLOW_BASE_URL        public URL of the Airflow UI, e.g. https://airflow.example.org
#
# The last line deploys with the hackathon sandbox's `hack-deploy` tool. Elsewhere, replace it with
# your own build and deploy step, e.g.  docker build -t hcm-airflow . && docker run -p 8080:8080 hcm-airflow
set -euo pipefail
cd "$(dirname "$0")"

set -a
# shellcheck disable=SC1091
. "${SECRETS_ENV:-./secrets.env}"
set +a

: "${AIRFLOW_SECRET_KEY:?missing in secrets.env}"
: "${AIRFLOW_ADMIN_PASSWORD:?missing in secrets.env}"
: "${CH_PASSWORD:?missing in secrets.env}"
: "${AIRFLOW_BASE_URL:?missing in secrets.env}"

rm -rf dags
cp -r ../dags/hcm_analytics dags
find dags -name __pycache__ -prune -exec rm -rf {} +

umask 077  # the filled Dockerfile holds passwords: readable by this user only
sed -e "s|__AIRFLOW_SECRET_KEY__|${AIRFLOW_SECRET_KEY}|g" \
    -e "s|__AIRFLOW_ADMIN_PASSWORD__|${AIRFLOW_ADMIN_PASSWORD}|g" \
    -e "s|__CH_PASSWORD__|${CH_PASSWORD}|g" \
    -e "s|__AIRFLOW_BASE_URL__|${AIRFLOW_BASE_URL}|g" \
    Dockerfile.template > Dockerfile

hack-deploy airflow --port 8080 --cpu 1 --mem 3Gi
