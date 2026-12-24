#!/usr/bin/env bash
# Run this Airflow on the team's sandbox, from the image that GitHub Actions built.
#
#   SANDBOX_SSH=<login> hackathon/airflow/deploy.sh <commit>   run that commit's image on the sandbox
#   hackathon/airflow/deploy.sh --local                        build it here only (needs Docker)
#
# <login> is the part after "ssh" in the login command on the hub's "SSH access" page.
# <commit> is the full id of a commit on unifyhack whose "UnifyHack images" run is green.
# The server keeps its own ~/airflow/.env (see .env.example); this script never sends one.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"

if [[ "${1:-}" == "--local" ]]; then
  docker build -t unifyhack-airflow:local "$here"
  exit
fi

: "${SANDBOX_SSH:?Set SANDBOX_SSH to the login on the SSH access page of the hub, for example SANDBOX_SSH=team@server}"
commit="${1:?Give the full id of the commit whose image to run}"
[[ "$commit" =~ ^[0-9a-f]{40}$ ]] || { echo "The commit must be a full id of 40 characters." >&2; exit 1; }

ssh "$SANDBOX_SSH" "mkdir -p ~/airflow && cd ~/airflow \
  && { [ -f .env ] || { echo 'No ~/airflow/.env on the server: write it first (see .env.example).' >&2; exit 1; }; } \
  && chmod 600 .env \
  && hack-deploy airflow --cpu 2 --mem 4Gi --image ghcr.io/egovernments/hcm-hackathon/airflow:$commit --env-file .env"
