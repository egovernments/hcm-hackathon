#!/usr/bin/env bash
# Run the report service on the team's sandbox as "api", from the image that GitHub Actions built.
#
#   SANDBOX_SSH=<login> hackathon/reporting/report-service/deploy.sh <commit>
#
# <login> is the part after "ssh" in the login command on the hub's "SSH access" page.
# <commit> is the full id of a commit on unifyhack whose "UnifyHack images" run is green.
# The server keeps its own ~/report-service/.env (see .env.example); this script never sends one.
set -euo pipefail

: "${SANDBOX_SSH:?Set SANDBOX_SSH to the login on the SSH access page of the hub, for example SANDBOX_SSH=team@server}"
commit="${1:?Give the full id of the commit whose image to run}"
[[ "$commit" =~ ^[0-9a-f]{40}$ ]] || { echo "The commit must be a full id of 40 characters." >&2; exit 1; }

ssh "$SANDBOX_SSH" "cd ~/report-service \
  && { [ -f .env ] || { echo 'No ~/report-service/.env on the server: write it first (see .env.example).' >&2; exit 1; }; } \
  && chmod 600 .env \
  && hack-deploy api --port 8080 --image ghcr.io/egovernments/hcm-hackathon/report-service:$commit --env-file .env"
