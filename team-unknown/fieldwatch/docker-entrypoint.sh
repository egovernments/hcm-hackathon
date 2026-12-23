#!/bin/sh
# Starts the engine. Every setting comes from the environment: application.yml holds the defaults and any
# environment variable overrides them (Spring's relaxed binding, as in the HCM services), for example
# FIELDWATCH_DAY or SPRING_KAFKA_BOOTSTRAP_SERVERS. JAVA_OPTS and JAVA_ARGS are split into words on purpose.
set -eu
# shellcheck disable=SC2086
exec java ${JAVA_OPTS:-} -jar /app/app.jar ${JAVA_ARGS:-}
