#!/usr/bin/env bash
# Checks the last commit before a push: the leaderboard score, and the steps of recommendation-engine.yml.
# Works on a temporary copy of HEAD, so uncommitted files neither help nor hurt. Needs gh (logged in), python3 and Docker.
# The checks do not depend on each other, so they run side by side; every one runs even when another fails.
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
root=$(git rev-parse --show-toplevel)
cd "$root"
# shellcheck source=/dev/null
. "$here/github-https.sh"
base=origin/the-daily-dozen
git fetch -q origin main the-daily-dozen
git merge-base --is-ancestor "$base" HEAD || { echo "STOP: the branch does not contain the latest the-daily-dozen. Merge $base first."; exit 1; }

tmp=$(mktemp -d)
run="push-pr-$$"
cleanup() {
  docker rm -f "$run-pg" "$run-tests" "$run-audit" "$run-secrets" >/dev/null 2>&1 || true
  docker network rm "$run" >/dev/null 2>&1 || true
  git worktree remove --force "$tmp/src" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT
git worktree add -q --detach "$tmp/src" HEAD

score() {
  python3 -m venv "$tmp/venv"
  "$tmp/venv/bin/pip" install -q --disable-pip-version-check pyyaml
  cd "$tmp/src" && "$tmp/venv/bin/python" "$root/claude/check_score.py"
}

tests() {
  docker network create "$run" >/dev/null
  docker run --quiet -d --name "$run-pg" --network "$run" -e POSTGRES_USER=nba -e POSTGRES_DB=nba -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine >/dev/null
  docker run --quiet --rm --name "$run-tests" --network "$run" -v "$tmp/src:/src" -v push-pr-pip:/root/.cache/pip -w /src/recommendation-engine \
    -e NBA_PG="host=$run-pg port=5432 user=nba dbname=nba sslmode=disable" python:3.12 bash -euc '
    pip install -q --root-user-action=ignore --disable-pip-version-check -r requirements.txt pyyaml
    python -c "
import os, time, psycopg
for _ in range(30):
    try:
        psycopg.connect(os.environ[\"NBA_PG\"]).close(); break
    except psycopg.OperationalError:
        time.sleep(1)
else:
    raise SystemExit(\"the test database did not start\")"
    python -m pytest -q ../health-campaign-services/utilities/airflow-dags/tests > /tmp/dags.log 2>&1 & dags=$!
    failed=0
    python -m ruff check . || failed=1
    python -m pytest -q tests || failed=1
    wait $dags || failed=1
    cat /tmp/dags.log
    exit $failed'
}

audit() {
  docker run --quiet --rm --name "$run-audit" -v "$tmp/src:/src:ro" -v push-pr-pip-audit:/root/.cache python:3.12 bash -euc '
    pip install -q --root-user-action=ignore --disable-pip-version-check pip-audit
    pip-audit -r /src/recommendation-engine/requirements.txt'
}

secrets() {
  local failed=0
  for folder in recommendation-engine health-campaign-services/utilities/airflow-dags claude .github; do
    docker run --quiet --rm --name "$run-secrets" -v "$tmp/src:/src:ro" ghcr.io/gitleaks/gitleaks:v8.30.1 dir "/src/$folder" --redact --no-banner || failed=1
  done
  return $failed
}

names=(score) pids=()
if git diff --quiet "$base" HEAD -- recommendation-engine health-campaign-services/utilities/airflow-dags .github/workflows/recommendation-engine.yml; then
  echo "CI steps skipped: this change does not trigger recommendation-engine.yml"
else
  names+=(tests audit secrets)
fi
# Each check is its own process with "set -e", so a failing step fails that check.
for name in "${names[@]}"; do (trap - EXIT; set -e; "$name") >"$tmp/$name.log" 2>&1 & pids+=($!); done

failed=()
for i in "${!names[@]}"; do
  if wait "${pids[$i]}"; then result=passed; else result=FAILED; failed+=("${names[$i]}"); fi
  echo "== ${names[$i]}: $result (${SECONDS}s)"
  cat "$tmp/${names[$i]}.log"
done
if ((${#failed[@]})); then echo "STOP: do not push. Failed: ${failed[*]}"; exit 1; fi
echo "All local checks passed. CodeQL runs only on GitHub."
