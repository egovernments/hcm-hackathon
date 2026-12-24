#!/bin/sh
# READ-ONLY preflight for Stage 1 step 5. Run inside the WSL distro where Docker runs, after YOU have started Docker:
#   wsl -d Ubuntu-Docker -e sh /mnt/e/Niramaya/hcm-hackathon/anomaly-flags/data-platform/scripts/docker_preflight.sh
# It creates, starts, stops and removes NOTHING, never pulls images, never prints environment variables or secrets.
# The compose validation uses a throw-away placeholder value passed only to that one command's environment.
set -u
D="$(cd "$(dirname "$0")/.." && pwd)"
echo "== versions";  docker version --format 'server={{.Server.Version}}' 2>&1; docker compose version --short 2>&1

echo; echo "== names must be UNUSED (each line should say FREE)"
for n in niramaya-anomaly-db niramaya-anomaly-test-db; do
  docker container inspect "$n" >/dev/null 2>&1 && echo "container $n: IN USE" || echo "container $n: FREE"; done
for n in niramaya_anomaly_pgdata; do
  docker volume inspect "$n" >/dev/null 2>&1 && echo "volume $n: IN USE" || echo "volume $n: FREE"; done
for n in niramaya_anomaly_net niramaya_anomaly_test_net; do
  docker network inspect "$n" >/dev/null 2>&1 && echo "network $n: IN USE" || echo "network $n: FREE"; done
echo "compose projects named niramaya-anomaly*:"; docker ps -a --format '{{.Names}} {{.Label "com.docker.compose.project"}}' | grep -E ' niramaya-anomaly(-test)?$' || echo "(none)"

echo; echo "== ports 55433 and 55434 must be unbound (published or configured)"
docker ps -a --format '{{.Names}} {{.Ports}}' | grep -E '5543[34]' || echo "(no container publishes 55433/55434)"
for c in $(docker ps -aq 2>/dev/null); do docker inspect "$c" --format '{{.Name}} {{json .HostConfig.PortBindings}}' 2>/dev/null | grep -E '5543[34]'; done
ss -ltn 2>/dev/null | grep -E ':5543[34]\b' || echo "(no listener inside WSL on 55433/55434)"

echo; echo "== image tag exists in the registry (metadata only, no layers pulled)"
docker manifest inspect postgres:15.17 >/dev/null 2>&1 && echo "postgres:15.17: tag exists" || echo "postgres:15.17: NOT CONFIRMED (offline or tag missing)"
docker image inspect postgres:15.17 >/dev/null 2>&1 && echo "(already present locally)" || echo "(not present locally; step 5 will pull it)"

echo; echo "== compose validation (no secrets printed; --quiet prints nothing on success)"
V=niramaya-validation-placeholder
env ANOMALY_ADMIN_PASSWORD="$V" docker compose -f "$D/docker-compose.yml" config --quiet && echo "persistent compose: VALID" || echo "persistent compose: INVALID"
env ANOMALY_TEST_PG_PASSWORD="$V" docker compose -f "$D/docker-compose.test.yml" config --quiet && echo "test compose: VALID" || echo "test compose: INVALID"
echo "-- the env file must be REQUIRED: without the variable these two must FAIL (expected):"
env -u ANOMALY_ADMIN_PASSWORD docker compose -f "$D/docker-compose.yml" config --quiet >/dev/null 2>&1 && echo "persistent compose: UNEXPECTEDLY VALID WITHOUT PASSWORD" || echo "persistent compose: refuses to run without the env file variable (good)"
env -u ANOMALY_TEST_PG_PASSWORD docker compose -f "$D/docker-compose.test.yml" config --quiet >/dev/null 2>&1 && echo "test compose: UNEXPECTEDLY VALID WITHOUT PASSWORD" || echo "test compose: refuses to run without the env file variable (good)"
echo "-- compose files reference only their own volume/network (names only):"
env ANOMALY_ADMIN_PASSWORD="$V" docker compose -f "$D/docker-compose.yml" config --volumes
env ANOMALY_TEST_PG_PASSWORD="$V" docker compose -f "$D/docker-compose.test.yml" config --volumes | grep . || echo "(test compose: no volumes)"
echo "(end)"
