#!/usr/bin/env bash
# Build the report service and run it on the team's sandbox as "api".
#
#   SANDBOX_SSH=<login> hackathon/reporting/report-service/deploy.sh
#
# <login> is the part after "ssh" in the login command on the hub's "SSH access" page.
# The server keeps its own ~/report-service/.env (see .env.example); this script never sends one.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
reporting="$(dirname "$here")"

: "${SANDBOX_SSH:?Set SANDBOX_SSH to the login on the SSH access page of the hub, for example SANDBOX_SSH=team@server}"

rsync -a --delete --exclude target --exclude __pycache__ --exclude .env --exclude /Dockerfile \
  "$reporting/openapi" "$here" "$reporting/../hcm_report_templates.json" "$SANDBOX_SSH:report-service/"

# The sandbox has no volumes, so the configuration that compose mounts goes into the image.
# Its Docker has no BuildKit, so the Maven cache mount and its empty stage are left out.
{
  sed -e '/^# Empty here/d' -e '/^FROM scratch AS m2$/d' -e 's/ --mount=[^ ]*//' "$here/Dockerfile"
  printf '%s\n' 'COPY report-service/config /config/service' 'COPY hcm_report_templates.json /config/templates.json'
} | ssh "$SANDBOX_SSH" 'cat > report-service/Dockerfile'

ssh "$SANDBOX_SSH" 'cd ~/report-service \
  && { [ -f .env ] || { echo "No ~/report-service/.env on the server: write it first (see .env.example)." >&2; exit 1; }; } \
  && chmod 600 .env \
  && echo .env > .dockerignore \
  && hack-deploy api --port 8080 --env-file .env'
