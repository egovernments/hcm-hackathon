#!/bin/bash
# Assembles the Airflow image's DAGs and DDL, fills Dockerfile.template from secrets.env and deploys.
#
#   cd utilities/airflow-dags/hcm_analytics_deploy && bash build.sh
#   bash build.sh --stage-only      assemble ./stage only (no secrets needed, nothing deployed)
#
# What goes into ./stage (git-ignored; the Docker build context copies it):
#   stage/dags  the upstream hcm_analytics DAGs at UPSTREAM_DAGS_SHA, with hcm_analytics.patch applied
#               (our changes to them), plus our own files from ../dags/hcm_analytics (tests excluded)
#   stage/ddl   the upstream ClickHouse DDL at UPSTREAM_DDL_SHA, plus ours from ./ddl
#   stage/dags  also the supervisor next-best-action DAG (../dags/supervisor_next_best_action*), and
#   stage/insights-engine  the engine it runs (../../../insights-engine, without tests and docs)
# Upstream files are fetched by commit, so a build always gets the same content.
#
# secrets.env (next to this script or set SECRETS_ENV=<path>; never committed) must define:
#   AIRFLOW_SECRET_KEY      random string: API secret key and JWT secret
#   AIRFLOW_ADMIN_PASSWORD  password of the Airflow UI user "admin"
#   CH_PASSWORD             password of the ClickHouse user "admin" (connection clickhouse_default)
#   AIRFLOW_BASE_URL        public URL of the Airflow UI, e.g. https://airflow.example.org
# AIRFLOW_ENV_FILE (optional, never committed): extra runtime settings passed to the container, e.g. the
#   supervisor_next_best_action settings listed in ../dags/supervisor_next_best_action/.env.example
#
# The last line deploys with the hackathon sandbox's `hack-deploy` tool. Elsewhere, replace it with
# your own build and deploy step, e.g.  docker build -t hcm-airflow . && docker run -p 8080:8080 hcm-airflow
set -euo pipefail
cd "$(dirname "$0")"

# Upstream: the pipeline DAGs (branch airflow-godeep) and their ClickHouse DDL (branch itn-KPIs-new).
UPSTREAM_DAGS_REPO=egovernments/health-campaign-services
UPSTREAM_DAGS_SHA=23d6169b48071290584f60a607877d9018bb3cd5
UPSTREAM_DAGS_DIR=utilities/airflow-dags/dags/hcm_analytics
UPSTREAM_DAGS_FILES="clickhouse_utils.py egov_api_utils.py raw_event_bronze_config.py silver_to_gold_mart_refresh.py
  sql_based_dags/sql_flatten_common.py sql_based_dags/bronze_to_silver_task_orchestrator.py
  sql_based_dags/attendance_log_transformation.py sql_based_dags/attendance_register_transformation.py
  sql_based_dags/attendance_staff_transformation.py sql_based_dags/attendee_transformation.py
  sql_based_dags/bill_detail_transformation.py sql_based_dags/bill_transformation.py
  sql_based_dags/device_token_transformation.py sql_based_dags/hf_referral_transformation.py
  sql_based_dags/household_member_transformation.py sql_based_dags/household_transformation.py
  sql_based_dags/muster_roll_transformation.py sql_based_dags/pgr_transformation.py
  sql_based_dags/project_beneficiary_transformation.py sql_based_dags/project_staff_transformation.py
  sql_based_dags/project_task_transformation.py sql_based_dags/project_transformation.py
  sql_based_dags/referral_transformation.py sql_based_dags/service_task_transformation.py
  sql_based_dags/side_effect_transformation.py sql_based_dags/stock_reconciliation_transformation.py
  sql_based_dags/stock_transformation.py sql_based_dags/user_action_transformation.py"
UPSTREAM_DDL_REPO=prerna-egov/Kafka-Postgres-Health-Analytics
UPSTREAM_DDL_SHA=3352e1cbd7ca9f6d077934981815dd8dcf2e40da
UPSTREAM_DDL_DIR=ClickHouse_ddl
UPSTREAM_DDL_FILES="04_bronze_tables.sql 05_silver_tables.sql 06_dimension_tables.sql 07_mart_tables.sql
  08_coverage_marts.sql 09_complaints_marts.sql 10_overview_marts.sql 11_inventory_marts.sql
  12_dashboard_marts.sql 14_bronze_projections.sql 14_sync_marts.sql 15_referral_marts.sql"

fetch() {  # fetch <repo> <sha> <dir> <file> <destination dir>
    mkdir -p "$(dirname "$5/$4")"
    curl -fsSL --retry 3 -o "$5/$4" "https://raw.githubusercontent.com/$1/$2/$3/$4"
}

stage() {
    rm -rf stage
    mkdir -p stage/dags stage/ddl
    for f in $UPSTREAM_DAGS_FILES; do
        fetch "$UPSTREAM_DAGS_REPO" "$UPSTREAM_DAGS_SHA" "$UPSTREAM_DAGS_DIR" "$f" stage/dags
    done
    patch --quiet -p1 -d stage/dags < hcm_analytics.patch
    (cd ../dags/hcm_analytics && tar cf - --exclude=tests --exclude=__pycache__ .) | tar xf - -C stage/dags
    (cd ../dags && tar cf - --exclude=__pycache__ --exclude=.env.example \
        supervisor_next_best_action_daily.py supervisor_next_best_action) | tar xf - -C stage/dags
    mkdir -p stage/insights-engine
    (cd ../../../insights-engine && tar cf - --exclude=tests --exclude=docs --exclude=__pycache__ .) \
        | tar xf - -C stage/insights-engine
    for f in $UPSTREAM_DDL_FILES; do
        fetch "$UPSTREAM_DDL_REPO" "$UPSTREAM_DDL_SHA" "$UPSTREAM_DDL_DIR" "$f" stage/ddl
    done
    cp ddl/*.sql stage/ddl/
    echo "staged $(find stage/dags -name '*.py' | wc -l) DAG files and $(find stage/ddl -name '*.sql' | wc -l) DDL files"
}

stage
if [ "${1:-}" = "--stage-only" ]; then
    exit 0
fi

set -a
# shellcheck disable=SC1091
. "${SECRETS_ENV:-./secrets.env}"
set +a

: "${AIRFLOW_SECRET_KEY:?missing in secrets.env}"
: "${AIRFLOW_ADMIN_PASSWORD:?missing in secrets.env}"
: "${CH_PASSWORD:?missing in secrets.env}"
: "${AIRFLOW_BASE_URL:?missing in secrets.env}"

umask 077  # the filled Dockerfile holds passwords: readable by this user only
sed -e "s|__AIRFLOW_SECRET_KEY__|${AIRFLOW_SECRET_KEY}|g" \
    -e "s|__AIRFLOW_ADMIN_PASSWORD__|${AIRFLOW_ADMIN_PASSWORD}|g" \
    -e "s|__CH_PASSWORD__|${CH_PASSWORD}|g" \
    -e "s|__AIRFLOW_BASE_URL__|${AIRFLOW_BASE_URL}|g" \
    Dockerfile.template > Dockerfile

hack-deploy airflow --port 8080 --cpu 1 --mem 3Gi ${AIRFLOW_ENV_FILE:+--env-file "$AIRFLOW_ENV_FILE"}
