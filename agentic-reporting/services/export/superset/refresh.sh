#!/bin/sh
# Copies the synthetic database that 8510 serves now into the throwaway Superset. Run it after the data is rebuilt.
set -e
cd "$(dirname "$0")"
cp ../../../app/data/reporting.duckdb data/next.duckdb
mv data/next.duckdb data/reporting.duckdb
docker compose restart superset
