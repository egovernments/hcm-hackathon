#!/usr/bin/env bash
# Records the three demo videos (one per village) into test/integrated_campaign/recording/.
# Run from the app folder. Needs Flutter 3.22.2 on PATH and ffmpeg.
set -euo pipefail
RECORD_INTEGRATED=1 flutter test test/integrated_campaign/recording_test.dart
out=test/integrated_campaign/recording
mkdir -p "$out"
for dir in build/integrated_recording/*/; do
  name=$(basename "$dir")
  ffmpeg -y -loglevel error -f concat -safe 0 -i "$dir/frames.txt" \
    -vf fps=25,format=yuv420p -c:v libx264 -crf 20 -movflags +faststart \
    "$out/$name.mp4"
  echo "$out/$name.mp4"
done
