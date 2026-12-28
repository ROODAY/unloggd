#!/usr/bin/env bash
# Builds and starts the image, then follows the setup guide's backup and restore steps.
# Deletes this Compose project's data, so only run it somewhere disposable, such as CI.
set -euo pipefail
[ "${CI:-}" = true ] || { echo "This deletes the app's data. Set CI=true to run it anyway."; exit 1; }

url=http://127.0.0.1:3414
status() { curl -s -o /dev/null -w '%{http_code}' "$url$1"; }
expect() { [ "$2" = "$3" ] || { echo "FAILED: $1: wanted '$3', got '$2'"; docker compose logs app; exit 1; }; echo "ok: $1"; }
key() { docker compose exec -T app sha256sum /data/secret.key; }

rm -rf backup-1 backup-2
docker compose up -d --build --wait --wait-timeout 60
expect "health" "$(status /api/health)" 200
expect "the page loads" "$(curl -s "$url/" | grep -c '<div id="root">')" 1
expect "the queue needs a sign-in" "$(status /api/queue)" 401
expect "runs without root" "$(docker compose exec -T app id -un)" node
expect "the key is private" "$(docker compose exec -T app stat -c %a /data/secret.key)" 600
expect "only this computer can connect" "$(docker compose port app 3414)" 127.0.0.1:3414
expect "the address and port can be changed" "$(BIND_ADDRESS=0.0.0.0 HOST_PORT=8080 docker compose config | grep -cE 'host_ip: 0.0.0.0|published: "8080"')" 2
expect "no development tools in the image" "$(docker compose exec -T app sh -c 'ls node_modules | grep -cE "^(vite|vitest|typescript)$" || true')" 0

before=$(key)
SECONDS=0
docker compose stop
[ "$SECONDS" -lt 8 ] || { echo "FAILED: took ${SECONDS}s to stop"; exit 1; }
echo "ok: stops promptly"
docker compose cp app:/data ./backup-1
docker compose up -d --wait --wait-timeout 60
docker compose exec -T app touch /data/newer
docker compose stop
docker compose cp app:/data ./backup-2
expect "backups have the database at the top" "$(ls backup-1/unlogged.db backup-2/unlogged.db | wc -l)" 2
docker compose down
docker compose up -d --wait --wait-timeout 60
expect "data outlives the container" "$(key)" "$before"

docker compose down --volumes
docker compose create
docker compose cp ./backup-2/. app:/data
docker compose run --rm --no-deps --user root --cap-add CHOWN --cap-add DAC_OVERRIDE app chown -R node:node /data
docker compose up -d --wait --wait-timeout 60
expect "a backup restores" "$(key)" "$before"
expect "it is the newer backup" "$(docker compose exec -T app sh -c 'test -e /data/newer && echo yes')" yes
expect "the restored app can write" "$(docker compose exec -T app sh -c 'test -w /data/unlogged.db && echo yes')" yes
docker compose down --volumes
