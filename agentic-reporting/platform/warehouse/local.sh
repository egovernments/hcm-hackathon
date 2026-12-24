#!/usr/bin/env bash
# ClickHouse without Docker, on this machine only, until Ctrl+C. Needs the program `clickhouse` 25.8 (https://clickhouse.com/docs/install).
# The same settings as the container, with its data in state/clickhouse. For the reports only: people's SQL sign-in needs the containers.
set -euo pipefail
cd "$(dirname "$0")"; ./setup.sh secrets
to=$PWD/state/clickhouse; mkdir -p "$to/config.d" "$to/users.d"; chmod 700 "$to"
sed -e 's#<host>0.0.0.0</host>#<host>127.0.0.1</host>#' -e "s#<port>8123</port>#<port>${CLICKHOUSE_PORT:-8524}</port>#" -e "s#<port>9000</port>#<port>${CLICKHOUSE_NATIVE_PORT:-8529}</port>#" server/config.xml > "$to/config.d/hack.xml"
cp server/users.xml "$to/users.d/hack.xml"
cat > "$to/config.xml" <<XML
<clickhouse>
  <path>$to/data/</path><tmp_path>$to/tmp/</tmp_path><user_files_path>$to/files/</user_files_path><format_schema_path>$to/schemas/</format_schema_path>
  <user_directories><users_xml><path>$to/users.xml</path></users_xml><local_directory><path>$to/access/</path></local_directory></user_directories>
  <default_profile>default</default_profile><default_database>default</default_database>
</clickhouse>
XML
echo '<clickhouse><profiles><default/></profiles><quotas><default/></quotas><users/></clickhouse>' > "$to/users.xml"
set -a; . ./.env; set +a
export S3_DATASETS=${S3_URL:-http://127.0.0.1:8522}/datasets/ S3_HOST=${S3_HOST:-127.0.0.1} S3_READER_KEY=${S3_READER_KEY:-} S3_READER_SECRET=${S3_READER_SECRET:-}
cd "$to" && exec "${CLICKHOUSE:-clickhouse}" server --config-file="$to/config.xml"
