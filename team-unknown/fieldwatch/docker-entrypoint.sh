#!/bin/sh
# Loads the engine's settings from secrets/engine.env when it was built into the image,
# then starts the engine. Variables already set (PORT, DATABASE_URL, HCM_URL, TEAM) are kept.
set -eu
if [ -f /app/secrets/engine.env ]; then
  set -a
  . /app/secrets/engine.env
  set +a
fi
exec java -XX:MaxRAMPercentage=70 -jar /app/app.jar
