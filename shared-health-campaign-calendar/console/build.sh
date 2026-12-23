#!/usr/bin/env bash
# Builds our HCM console (React 19, "console" variant) into console/build/.
#
#   ./console/build.sh
#   ./deploy.sh --local console console
#
# Needs Node 20 and `yarn install` done once in DIGIT-Frontend/health/micro-ui-react19/web.
# Stop the local dev server (yarn start) first: both write the module dist folders.
#
# The console variant lives in web/builds/console (index.js, package.json with
# homepage /console/, public/index.html). This script swaps those files in for the build
# and always puts the originals back, even if the build fails. A copy of the originals stays
# in console/.build-backup/ until the build ends; if the script is killed, copy them back by hand.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
WEB="$(cd "$HERE/../../DIGIT-Frontend/health/micro-ui-react19/web" && pwd)"
VARIANT="$WEB/builds/console"
# The sandbox serves this file; contextPath "console", tenant kb.
GLOBAL_CONFIG="${REACT_APP_GLOBAL:-/hcm-assets/globalConfigsConsoleDemo.js}"
BACKUP="$HERE/.build-backup"

major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo none)"
if [ "$major" != "20" ]; then
  echo "Node 20 is needed (found: $major). On macOS with Homebrew:" >&2
  echo '  export PATH="/opt/homebrew/opt/node@20/bin:$PATH"' >&2
  exit 1
fi
if lsof -nP -iTCP:3000 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Something is listening on port 3000 (the dev server?). Stop it first." >&2
  exit 1
fi
if [ -e "$BACKUP" ]; then
  echo "$BACKUP exists: an earlier build did not finish. Put its files back in $WEB, then delete it." >&2
  exit 1
fi

mkdir -p "$BACKUP"
cp "$WEB/src/index.js" "$BACKUP/index.js"
cp "$WEB/package.json" "$BACKUP/package.json"
cp "$WEB/public/index.html" "$BACKUP/index.html"
[ -f "$WEB/.env" ] && cp "$WEB/.env" "$BACKUP/env"

restore() {
  cp "$BACKUP/index.js" "$WEB/src/index.js"
  cp "$BACKUP/package.json" "$WEB/package.json"
  cp "$BACKUP/index.html" "$WEB/public/index.html"
  [ -f "$BACKUP/env" ] && cp "$BACKUP/env" "$WEB/.env"
  rm -rf "$BACKUP"
  echo ">> Restored the dev files in $WEB"
}
trap restore EXIT

cp "$VARIANT/index.js" "$WEB/src/index.js"
cp "$VARIANT/package.json" "$WEB/package.json"
cp "$VARIANT/public/index.html" "$WEB/public/index.html"
# The local .env points the app at the dev proxy; the deployed build must not carry it.
rm -f "$WEB/.env"

echo ">> Building the console variant (globalConfigs: $GLOBAL_CONFIG). This takes a few minutes."
(cd "$WEB" && REACT_APP_GLOBAL="$GLOBAL_CONFIG" NODE_ENV=production yarn build:prod)

rm -rf "$HERE/build"
cp -R "$WEB/build" "$HERE/build"
echo ">> Done: $(du -sh "$HERE/build" | cut -f1) in console/build. Deploy with: ./deploy.sh --local console console"
