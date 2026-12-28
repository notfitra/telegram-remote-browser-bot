#!/bin/bash
set -e

# Pindah ke direktori tempat script ini berada
cd "$(dirname "$0")"

echo "=========================================="
echo "🛑 Stopping Telegram Remote Browser Bot (MongoDB Atlas)..."
echo "=========================================="

# Hentikan & hapus container bot dari compose.atlas.yaml saja.
# Container MongoDB lokal tidak ikut dihentikan.
if podman container exists tg-remote-browser-bot 2>/dev/null; then
  if command -v podman-compose >/dev/null 2>&1; then
    podman-compose -f compose.atlas.yaml down || {
      podman stop tg-remote-browser-bot 2>/dev/null || true
      podman rm -f tg-remote-browser-bot 2>/dev/null || true
    }
  else
    podman stop tg-remote-browser-bot 2>/dev/null || true
    podman rm -f tg-remote-browser-bot 2>/dev/null || true
  fi
  echo "✅ Container bot (MongoDB Atlas) telah dihentikan."
else
  echo "ℹ️ Container tg-remote-browser-bot tidak ditemukan atau sudah berhenti."
fi
echo "=========================================="
