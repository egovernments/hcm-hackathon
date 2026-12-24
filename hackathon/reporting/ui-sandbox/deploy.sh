#!/usr/bin/env bash
# Build the dashboard with the Report Assistant and run it on the team's sandbox as "ui".
#
#   SANDBOX_SSH=<login> hackathon/reporting/ui-sandbox/deploy.sh
#
# <login> is the part after "ssh" in the login command on the hub's "SSH access" page.
# The server keeps its own ~/report-ui/.env (see .env.example); this script never sends one.
# The report service must already run as "api": the dashboard reaches it at http://api:8080.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"

: "${SANDBOX_SSH:?Set SANDBOX_SSH to the login on the SSH access page of the hub, for example SANDBOX_SSH=team@server}"

rsync -a --delete --exclude node_modules --exclude .env --exclude deploy.sh \
  "$here/" "$here/../../../DIGIT-Frontend/health/micro-ui-react19" "$SANDBOX_SSH:report-ui/"

ssh "$SANDBOX_SSH" 'cd ~/report-ui \
  && { [ -f .env ] || { echo "No ~/report-ui/.env on the server: write it first (see .env.example)." >&2; exit 1; }; } \
  && chmod 600 .env \
  && hack-deploy ui --port 80 --cpu 500m --mem 256Mi --env-file .env'
