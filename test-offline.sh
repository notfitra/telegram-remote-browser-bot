#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

IMAGE="${IMAGE:-localhost/fitra17/tg-remote-browser-bot:test-offline}"
BASE_URL="${BASE_URL:-http://localhost:3003}"
COMPOSE_BASE="compose.yaml"
COMPOSE_TEST="compose.test.yaml"

for cmd in podman podman-compose curl; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "❌ Command tidak ditemukan: $cmd" >&2
    exit 1
  fi
done

if [[ ! -f "$COMPOSE_TEST" ]]; then
  cat > "$COMPOSE_TEST" <<'YAML'
services:
  app:
    image: localhost/fitra17/tg-remote-browser-bot:test-offline
YAML
  echo "==> Membuat $COMPOSE_TEST"
fi

echo "==> Building $IMAGE"
podman build -t "$IMAGE" .

echo "==> Starting test stack"
podman-compose -f "$COMPOSE_BASE" -f "$COMPOSE_TEST" up -d

echo "==> Waiting for $BASE_URL/health"
for _ in $(seq 1 30); do
  if health="$(curl -fsS "$BASE_URL/health" 2>/dev/null)"; then
    echo "✅ Health: $health"
    podman ps --filter name=tg-remote-browser
    exit 0
  fi
  sleep 2
done

echo "❌ Health check gagal" >&2
podman logs --tail 100 tg-remote-browser-bot >&2 || true
exit 1