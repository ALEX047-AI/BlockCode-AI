#!/usr/bin/env bash
# BlockCode AI 2.0 — запуск (Linux/macOS).
#
#   scripts/run.sh prod      production одной командой: собирает frontend (если нет frontend/dist),
#                            backend раздаёт интерфейс сам — http://127.0.0.1:8765/
#   scripts/run.sh dev       разработка: backend :8765 + dev-сервер Vite :5173 (прокси /api → backend)
#   scripts/run.sh backend   только backend (API и /docs) на 127.0.0.1:8765
#
# Конфигурация: переменные BLOCKCODE_* (см. .env.example); файл .env в корне читается автоматически.
# Окружение Python: VENV (по умолчанию .venv, создаётся scripts/install.sh).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENV="${VENV:-$ROOT/.venv}"
MODE="${1:-prod}"

if [ -f "$ROOT/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$ROOT/.env"
  set +a
fi
HOST="${BLOCKCODE_HOST:-127.0.0.1}"
PORT="${BLOCKCODE_PORT:-8765}"
PY="$VENV/bin/python"
[ -x "$PY" ] || { echo "Нет окружения $VENV: сначала выполните scripts/install.sh" >&2; exit 1; }

backend() {
  exec "$PY" -m uvicorn blockcode.api.app:app --host "$HOST" --port "$PORT"
}

case "$MODE" in
  prod)
    if [ ! -f "$ROOT/frontend/dist/index.html" ]; then
      echo "==> frontend/dist не найден — сборка (npm run build)"
      (cd "$ROOT/frontend" && npm run build)
    fi
    export BLOCKCODE_STATIC_DIR="${BLOCKCODE_STATIC_DIR:-$ROOT/frontend/dist}"
    # Сайт и Developer Center (/site/), если собран: (cd website && npm ci && npm run build)
    if [ -z "${BLOCKCODE_SITE_DIR:-}" ] && [ -f "$ROOT/website/dist/index.html" ]; then
      export BLOCKCODE_SITE_DIR="$ROOT/website/dist"
      echo "==> Сайт и документация: http://$HOST:$PORT/site/"
    fi
    echo "==> BlockCode AI: http://$HOST:$PORT/  (данные: ${BLOCKCODE_DATA_DIR:-~/.blockcode}; Ctrl+C — остановить)"
    backend
    ;;
  backend)
    echo "==> Backend: http://$HOST:$PORT/api/health, документация API: http://$HOST:$PORT/docs"
    backend
    ;;
  dev)
    unset BLOCKCODE_STATIC_DIR
    export BLOCKCODE_BACKEND_URL="${BLOCKCODE_BACKEND_URL:-http://$HOST:$PORT}"
    "$PY" -m uvicorn blockcode.api.app:app --host "$HOST" --port "$PORT" &
    BACK_PID=$!
    trap 'kill "$BACK_PID" 2>/dev/null || true' EXIT INT TERM
    echo "==> Backend: http://$HOST:$PORT (pid $BACK_PID); интерфейс: http://127.0.0.1:5173/"
    cd "$ROOT/frontend" && npx vite --host 127.0.0.1 --port 5173
    ;;
  *)
    echo "Режим: prod | dev | backend" >&2; exit 2 ;;
esac
