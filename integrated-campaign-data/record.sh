#!/usr/bin/env bash
# Tests the converted lists, then records integrated-visit-demo.mp4.
# Usage: ./record.sh <field app folder of the team branch>
# Needs Flutter 3.22.2 on PATH, FLUTTER_ROOT set, and ffmpeg (or FFMPEG=path).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "$1"
export TZ=Asia/Kolkata
cp -r "$here"/{lists,converted_lists_test.dart,campaign_video_test.dart} test/integrated_campaign/
flutter test test/integrated_campaign/converted_lists_test.dart
RECORD_CAMPAIGN=1 flutter test test/integrated_campaign/campaign_video_test.dart
"${FFMPEG:-ffmpeg}" -y -loglevel error -f concat -safe 0 -i build/campaign_video/frames.txt \
  -vf fps=25,format=yuv420p -c:v libx264 -crf 20 -movflags +faststart "$here/integrated-visit-demo.mp4"
ls -lh "$here/integrated-visit-demo.mp4"
