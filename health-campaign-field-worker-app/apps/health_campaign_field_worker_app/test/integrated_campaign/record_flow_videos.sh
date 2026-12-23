#!/usr/bin/env bash
# Records the videos that start at login into test/integrated_campaign/recording/:
# 4_login_rampur, 5_login_madhopur, 6_login_devgaon, 7_merged_campaigns and
# 8_full_showcase, 9_merge_in_app, 10_final_normal_flow and 11_final_merged_flow.
# Run from the app folder. Needs Flutter 3.22.2 on PATH and ffmpeg.
# To record one video only: ./record_flow_videos.sh 7_merged_campaigns
set -euo pipefail
export TZ=Asia/Kolkata
RECORD_INTEGRATED_FLOW=1 flutter test --no-pub \
  test/integrated_campaign/flow_recording_test.dart \
  ${1:+--plain-name "flow video: $1"}
out=test/integrated_campaign/recording
mkdir -p "$out"
for dir in build/integrated_flow_recording/${1:-*}/; do
  name=$(basename "$dir")
  ffmpeg -y -loglevel error -f concat -safe 0 -i "$dir/frames.txt" \
    -vf fps=25,format=yuv420p -c:v libx264 -crf 20 -movflags +faststart \
    "$out/$name.mp4"
  echo "$out/$name.mp4"
done
