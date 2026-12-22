#!/usr/bin/env bash
# Deploy a service folder (one with a Dockerfile) to the HCM hackathon sandbox.
#
#   ./deploy.sh <dir> [name] [--port N] [--cpu N] [--mem 2Gi]   build what is pushed to GitHub
#   ./deploy.sh --local <dir> [name] [options]                   build your working copy, for quick tests
#   ./deploy.sh secrets <dir> [name]                             upload <dir>/.env.sandbox as the service's variables
#   ./deploy.sh list | limits | logs <name> | remove <name> | ssh
#
# [name] defaults to the folder name, and the address is https://<name>-<team>.hack.digit.org.
# Needs the hcm-sandbox SSH alias from DEPLOY.md (or set HCM_SANDBOX to another ssh target).
# Secrets live on the server in ~/secrets/<name>.env (never in the image); every deploy of
# <name> passes that file to hack-deploy --env-file, which stores it as environment variables.
set -euo pipefail

SANDBOX="${HCM_SANDBOX:-hcm-sandbox}"
SECRETS_DIR_REMOTE="secrets"       # ~/secrets/<name>.env, readable only by the team user
REPO_URL="https://github.com/egovernments/hcm-hackathon.git"
GIT_DIR_REMOTE="hcm-hackathon"     # checkout of the pushed branch, in the team's home on the server
LOCAL_DIR_REMOTE="local-builds"    # working-copy uploads (--local)

die() { echo "deploy.sh: $*" >&2; exit 1; }
usage() { sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }
q() { printf '%q' "$1"; }
sandbox() { ssh -o BatchMode=yes -o ConnectTimeout=15 "$SANDBOX" "$@"; }

[ $# -gt 0 ] || usage 1
case "$1" in
  -h|--help) usage 0 ;;
  list)   sandbox hack-list; exit ;;
  limits) sandbox hack-limits; exit ;;
  logs)   [ -n "${2:-}" ] || die "logs needs a service name"; exec ssh -t "$SANDBOX" hack-logs "$(q "$2")" ;;
  remove) [ -n "${2:-}" ] || die "remove needs a service name"; sandbox hack-remove "$(q "$2")"; exit ;;
  ssh)    exec ssh "$SANDBOX" ;;
esac

mode=git
case "$1" in
  --local) mode=local; shift ;;
  secrets) mode=secrets; shift ;;
esac

[ $# -gt 0 ] || usage 1
[ -d "$1" ] || die "no such folder: $1"
svc_abs="$(cd "$1" && pwd)"; shift
[ -f "$svc_abs/Dockerfile" ] || die "no Dockerfile in $svc_abs"
repo_root="$(git -C "$svc_abs" rev-parse --show-toplevel)" || die "$svc_abs is not inside the git repo"
prefix="$(git -C "$svc_abs" rev-parse --show-prefix)"; prefix="${prefix%/}"
[ -n "$prefix" ] || die "deploy a service folder, not the repo root"

name="$(basename "$svc_abs")"
if [ $# -gt 0 ] && [ "${1#-}" = "$1" ]; then name="$1"; shift; fi
[[ "$name" =~ ^[a-z][a-z0-9-]{0,19}$ ]] || die "service name '$name': small letters, digits or '-', start with a letter, 20 characters or less"
env_remote="$SECRETS_DIR_REMOTE/$name.env"

if [ "$mode" = secrets ]; then
  src="$svc_abs/.env.sandbox"
  [ -f "$src" ] || die "create $src first (copy .env.example; it is gitignored)"
  sandbox "umask 077 && mkdir -p $(q "$SECRETS_DIR_REMOTE") && chmod 700 $(q "$SECRETS_DIR_REMOTE") && cat > $(q "$env_remote")" < "$src"
  echo "Uploaded $(grep -c '=' "$src") setting(s) for service '$name'. The next deploy of '$name' sets them as environment variables."
  exit
fi
extra=$(for a in ${@+"$@"}; do printf '%q ' "$a"; done)

if [ "$mode" = local ]; then
  echo ">> Uploading your working copy of $prefix (uncommitted changes included)"
  sandbox "mkdir -p $(q "$LOCAL_DIR_REMOTE/$prefix")"
  rsync -az --delete \
    --exclude .git --exclude node_modules --exclude data --exclude '.env' --exclude '.env.*' \
    -e "ssh -o BatchMode=yes" "$svc_abs/" "$SANDBOX:$LOCAL_DIR_REMOTE/$prefix/"
  sandbox "cd $(q "$LOCAL_DIR_REMOTE/$prefix") && if [ -f ~/$(q "$env_remote") ]; then exec hack-deploy $(q "$name") --env-file ~/$(q "$env_remote") $extra; else exec hack-deploy $(q "$name") $extra; fi"
  exit
fi

# Git mode: the server builds exactly what is on GitHub for the current branch.
branch="$(git -C "$repo_root" rev-parse --abbrev-ref HEAD)"
[ "$branch" != HEAD ] || die "check out a branch first"
git -C "$repo_root" fetch -q origin "$branch" || die "could not fetch origin/$branch: is the branch pushed?"
if [ -n "$(git -C "$repo_root" status --porcelain -- "$prefix")" ]; then
  echo "warning: $prefix has uncommitted changes. They are not deployed (use --local to test them)." >&2
fi
ahead="$(git -C "$repo_root" rev-list --count "origin/$branch..HEAD")"
if [ "$ahead" -gt 0 ]; then
  echo "warning: $ahead local commit(s) are not pushed. Deploying origin/$branch as it is on GitHub." >&2
fi

remote_script='set -euo pipefail
repo=$1 dir=$2 branch=$3 prefix=$4 name=$5 envf=$HOME/$6; shift 6
mkdir -p "$dir" && cd "$dir"
[ -d .git ] || { git init -q && git remote add origin "$repo"; }
git fetch -q --depth 1 origin "$branch"
git reset -q --hard FETCH_HEAD
git clean -q -fd -- "$prefix"
echo ">> Deploying $prefix from $branch at $(git rev-parse --short HEAD) as \"$name\""
cd "$prefix"
if [ -f "$envf" ]; then set -- --env-file "$envf" "$@"; fi
exec hack-deploy "$name" "$@"'
sandbox "bash -c $(q "$remote_script") deploy $(q "$REPO_URL") $(q "$GIT_DIR_REMOTE") $(q "$branch") $(q "$prefix") $(q "$name") $(q "$env_remote") $extra"
