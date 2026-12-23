#!/usr/bin/env bash
# Merges the three campaigns with project-factory's code, then records integrated-visit-demo-part2.mp4.
# Usage: NODE_PATH=<folder with esbuild> ./record.sh <field app folder of the team branch>
# Needs node, project-factory's node_modules, and what ../record.sh needs.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
node "$here/merge.mjs"
cd "$1"
export TZ=Asia/Kolkata
cp "$here"/../campaign_video_test.dart "$here"/{merge_video_test.dart,merged.json} test/integrated_campaign/
RECORD_CAMPAIGN=1 flutter test test/integrated_campaign/merge_video_test.dart
"${FFMPEG:-ffmpeg}" -y -loglevel error -f concat -safe 0 -i build/campaign_video/frames.txt \
  -vf fps=25,format=yuv420p -c:v libx264 -crf 20 -movflags +faststart "$here/../integrated-visit-demo-part2.mp4"
ls -lh "$here/../integrated-visit-demo-part2.mp4"
