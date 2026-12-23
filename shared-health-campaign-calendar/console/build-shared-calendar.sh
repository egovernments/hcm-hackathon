#!/usr/bin/env bash
# Builds the shared calendar view (shared-health-campaign-calendar/frontend) for the console's
# /shared-calendar/ path, into console/shared-calendar-build/.
#
#   ./console/build-shared-calendar.sh
#   ./deploy.sh --local console console      (needs console/build/ too: ./console/build.sh)
#
# Needs Node 18 or later and yarn. The app's own code is not changed: PUBLIC_PATH sets its
# base path, and console/shared-calendar/globalConfigs.js replaces its public/globalConfigs.js.
# Source maps are left out of the output.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
APP="${SHARED_CALENDAR_APP:-$HERE/../frontend}"
OUT="${SHARED_CALENDAR_OUT:-$HERE/shared-calendar-build}"
BASE_PATH="/shared-calendar/"

[ -f "$APP/package.json" ] || { echo "No calendar app in $APP: pull the exception-handlers branch first." >&2; exit 1; }
command -v yarn >/dev/null 2>&1 || { echo "yarn is needed (it comes with Node: corepack enable)." >&2; exit 1; }

echo ">> Building the shared calendar view for $BASE_PATH"
(cd "$APP" && yarn install --frozen-lockfile --non-interactive && PUBLIC_PATH="$BASE_PATH" yarn build)

rm -rf "$OUT"
rsync -a --exclude '*.map' "$APP/build/" "$OUT/"
cp "$HERE/shared-calendar/globalConfigs.js" "$OUT/globalConfigs.js"

grep -qE "src=\"?${BASE_PATH}globalConfigs\.js" "$OUT/index.html" \
  || { echo "The build does not load its files from $BASE_PATH: check PUBLIC_PATH in the app's webpack.common.js." >&2; exit 1; }
echo ">> Done: $(du -sh "$OUT" | cut -f1) in console/shared-calendar-build. Deploy with: ./deploy.sh --local console console"
