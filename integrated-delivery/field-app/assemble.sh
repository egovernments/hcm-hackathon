#!/usr/bin/env bash
# Make a buildable copy of the field worker app with the visit plan added: the app source from the
# snapshot, the new files from overlay/, and app.patch applied to four existing files. The snapshot
# itself is only read.
#
#   ./assemble.sh [output folder]      default: build/ next to this script (git-ignored)
#
# Then, in <output>/apps/health_campaign_field_worker_app: add .env (see env.example) and
# android/app/google-services.json, and build with Flutter 3.22.2 and Java 17.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
source_tree="$repo/health-campaign-field-worker-app"
out="${1:-$here/build}"

[ -d "$source_tree/apps/health_campaign_field_worker_app" ] || { echo "Field app source not found at $source_tree" >&2; exit 1; }
case "$(cd "$(dirname "$out")" && pwd)/$(basename "$out")" in
  "$repo/DIGIT-"*|"$repo/health-"*) echo "Refusing to write into a snapshot folder: $out" >&2; exit 1 ;;
esac

rm -rf "$out"
mkdir -p "$out"
rsync -a --exclude .dart_tool --exclude /build --exclude '.env' "$source_tree/" "$out/"
rsync -a "$here/overlay/" "$out/"
patch -d "$out" -p1 --no-backup-if-mismatch < "$here/app.patch"
echo "Field app with the visit plan is in $out"
