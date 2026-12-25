#!/usr/bin/env bash
# Makes the secrets once (never overwrites), starts SeaweedFS, makes the two buckets. Safe to run again.
set -euo pipefail
cd "$(dirname "$0")"; umask 077; mkdir -p secrets state
r() { openssl rand -hex "$1"; }
if [ ! -f .env ]; then
  cat > .env <<X
S3_ENDPOINT=${S3_URL:-http://127.0.0.1:8522}
S3_SETUP_KEY=setup$(r 8)
S3_SETUP_SECRET=$(r 24)
S3_FILES_KEY=files$(r 8)
S3_FILES_SECRET=$(r 24)
S3_READER_KEY=reader$(r 8)
S3_READER_SECRET=$(r 24)
SESSION_KEY=$(r 32)
X
fi
grep -q S3_SUPERSET_KEY .env || printf 'S3_SUPERSET_KEY=superset%s\nS3_SUPERSET_SECRET=%s\n' "$(r 8)" "$(r 24)" >> .env
[ -f .env.seaweed ] || printf 'WEED_ADMIN_USER=storage-admin\nWEED_ADMIN_PASSWORD=%s\n' "$(r 20)" > .env.seaweed
set -a; . ./.env; set +a
node --input-type=module - <<'X'
import { writeFileSync } from "node:fs";
const e = process.env, who = (name, k, actions) => ({ name, credentials: [{ accessKey: e[`S3_${k}_KEY`], secretKey: e[`S3_${k}_SECRET`] }], actions });
writeFileSync("secrets/s3.json", JSON.stringify({ identities: [
  who("setup", "SETUP", ["Admin", "Read", "Write", "List", "Tagging"]),
  who("files-service", "FILES", ["reports", "datasets"].flatMap((b) => ["Read", "Write", "List", "Tagging"].map((a) => `${a}:${b}`))),
  who("superset-reader", "SUPERSET", ["Read:datasets/superset/*"]),       // only files somebody chose to send there
  who("clickhouse-reader", "READER", ["Read:datasets", "List:datasets"]),
] }, null, 1), { mode: 0o600 });
X
chmod 600 .env .env.seaweed secrets/s3.json
docker compose up -d
cmp -s secrets/s3.json secrets/.loaded || { docker compose restart seaweedfs; cp secrets/s3.json secrets/.loaded; }
for _ in $(seq 60); do [ "$(curl -s -o /dev/null -w '%{http_code}' "${S3_URL:-http://127.0.0.1:8522}/")" = 403 ] && break; sleep 1; done
node -e 'import("./lib/s3.mjs").then((s) => s.makeBuckets()).then(() => console.log("buckets ready"))'
