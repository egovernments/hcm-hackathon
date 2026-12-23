#!/usr/bin/env bash
# Build this Airflow and run it on the team's sandbox.
#
#   SANDBOX_SSH=<login> hackathon/airflow/deploy.sh   send it to the sandbox and deploy it
#   hackathon/airflow/deploy.sh --local               build it here only (needs Docker)
#
# <login> is the part after "ssh" in the login command on the hub's "SSH access" page.
# The server keeps its own ~/airflow/.env (see .env.example); this script never sends one.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"

if [[ "${1:-}" == "--local" ]]; then
  docker build -t unifyhack-airflow:local "$here"
  exit
fi

: "${SANDBOX_SSH:?Set SANDBOX_SSH to the login on the SSH access page of the hub, for example SANDBOX_SSH=team@server}"
rsync -a --delete --exclude .env --exclude __pycache__ "$here/" "$SANDBOX_SSH:airflow/"
ssh "$SANDBOX_SSH" 'cd ~/airflow \
  && { [ -f .env ] || { echo "No ~/airflow/.env on the server: write it first (see .env.example)." >&2; exit 1; }; } \
  && chmod 600 .env \
  && hack-deploy airflow --cpu 2 --mem 4Gi --env-file .env'
