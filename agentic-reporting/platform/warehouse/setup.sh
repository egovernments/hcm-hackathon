#!/usr/bin/env bash
# Makes the secrets once, starts ClickHouse, applies sql/setup.sql. Safe to run again.
set -euo pipefail
cd "$(dirname "$0")"; umask 077
if [ ! -f .env ]; then
  pw=$(openssl rand -hex 24)
  { echo "CH_URL=${CLICKHOUSE_URL:-http://127.0.0.1:8524}"; echo "CH_ADMIN_USER=warehouse_admin"; echo "CH_ADMIN_SHA256=$(printf %s "$pw" | sha256sum | cut -d' ' -f1)"
    grep -E '^S3_READER_' ../storage/.env; } > .env
  printf 'CH_ADMIN_PASSWORD=%s\n' "$pw" > .env.admin
fi
if ! grep -q CH_UPLOADS_SHA256 .env; then
  up=$(openssl rand -hex 24)
  echo "CH_UPLOADS_SHA256=$(printf %s "$up" | sha256sum | cut -d' ' -f1)" >> .env
  printf 'CH_URL=%s\nCH_UPLOADS_USER=uploads_loader\nCH_UPLOADS_PASSWORD=%s\n' "${CLICKHOUSE_URL:-http://127.0.0.1:8524}" "$up" > ../storage/.env.clickhouse
fi
docker compose up -d --wait
node ch.mjs --file sql/setup.sql
