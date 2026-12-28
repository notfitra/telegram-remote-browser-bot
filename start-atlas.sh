#!/bin/bash
set -e

# Pindah ke direktori tempat script ini berada
cd "$(dirname "$0")"

# Pastikan folder bind mount profile tersedia dan milik user container (rootless)
mkdir -p profiles
podman unshare chown -R 1001:1001 profiles

echo "=========================================="
echo "🚀 Starting Telegram Remote Browser Bot (MongoDB Atlas)..."
echo "=========================================="

if [ ! -f .env ]; then
  echo "⚠️  File .env tidak ditemukan! Silakan salin dari .env.example terlebih dahulu:"
  echo "    cp .env.example .env"
  exit 1
fi

if ! grep -Eq '^MONGODB_URI="?mongodb\+srv://' .env; then
  echo "⚠️  MONGODB_URI di .env bukan connection string MongoDB Atlas (mongodb+srv://)."
  echo "    Pastikan .env memakai URI Atlas sebelum melanjutkan."
fi


# 1. Pull image terbaru dari Docker Hub
echo "⬇️  Pulling image terbaru dari Docker Hub..."
podman-compose -f compose.atlas.yaml pull

# 2. Nyalakan container bot saja (tanpa MongoDB lokal)
echo "▶️  Menjalankan container bot dengan compose.atlas.yaml..."
podman-compose -f compose.atlas.yaml up -d

# 3. Tunggu health endpoint sebelum menganggap start berhasil
PORT="$(awk -F= '/^PORT=/{gsub(/["\r]/, "", $2); print $2; exit}' .env)"
PORT="${PORT:-3003}"
HEALTH_URL="http://127.0.0.1:${PORT}/health"

echo "⏳ Menunggu bot health di ${HEALTH_URL}..."
HEALTHY=0
for _ in $(seq 1 30); do
  if HEALTH_BODY="$(curl -fsS "$HEALTH_URL" 2>/dev/null)"; then
    echo "✅ Health OK: ${HEALTH_BODY}"
    HEALTHY=1
    break
  fi
  sleep 2
done

if [ "${HEALTHY}" != "1" ]; then
  echo "❌ Health check gagal setelah 60 detik."
  echo "--- Log tg-remote-browser-bot ---"
  podman logs --tail 100 tg-remote-browser-bot >&2 || true
  exit 1
fi

# 4. Bersihkan sisa image versi lama (dangling) yang tertimpa oleh pull baru
echo "🧹 Membersihkan sisa image lama yang tertimpa..."
podman image prune -f

echo ""
echo "=========================================="
echo "✅ Bot berhasil dinyalakan (MongoDB Atlas)!"
echo "=========================================="
podman ps --filter "name=tg-remote-browser-bot"

echo ""
echo "💡 Untuk melihat live log, jalankan:"
echo "   podman logs -f tg-remote-browser-bot"
echo "=========================================="
