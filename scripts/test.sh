#!/usr/bin/env bash
# BlockCode AI 2.0 — проверки (те же, что в CI, .github/workflows/ci.yml).
#
#   scripts/test.sh            backend (ruff, mypy, pytest, ссылки в документации) + frontend (tsc, ESLint, vitest, токены, vite build)
#   scripts/test.sh backend    только backend
#   scripts/test.sh frontend   только frontend
#   scripts/test.sh e2e        e2e-сценарии Playwright на production-сборке (нужен Chrome, см. ниже)
#
# E2E: скрипты frontend/e2e/*.mjs запускают Chrome по пути из CHROME (по умолчанию /usr/bin/google-chrome).
# Для каждого скрипта поднимается свой backend с чистым каталогом данных и тестовым AI-провайдером (эхо, без сети).
# cloud-accounts запускается с BLOCKCODE_MODE=cloud. Порт backend — E2E_PORT (по умолчанию 8781).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENV="${VENV:-$ROOT/.venv}"
PY="$VENV/bin/python"
WHAT="${1:-all}"
[ -x "$PY" ] || { echo "Нет окружения $VENV: сначала выполните scripts/install.sh" >&2; exit 1; }

say() { printf '\n==> %s\n' "$*"; }

run_backend() {
  say "Backend: ruff"
  (cd "$ROOT" && "$PY" -m ruff check backend)
  say "Backend: mypy"
  (cd "$ROOT/backend" && "$PY" -m mypy blockcode)
  say "Backend: pytest"
  (cd "$ROOT/backend" && "$PY" -m pytest -p no:cacheprovider -o addopts= -q)
  say "Документация: ссылки"
  "$PY" "$ROOT/scripts/check_md_links.py"
}

run_frontend() {
  cd "$ROOT/frontend"
  say "Frontend: tsc -b";        npx tsc -b
  say "Frontend: ESLint";        npm run lint
  say "Frontend: vitest";        npx vitest run
  say "Frontend: токены";        npm run check:tokens
  say "Frontend: vite build";    npx vite build
  cd "$ROOT"
}

run_e2e() {
  [ -f "$ROOT/frontend/dist/index.html" ] || (cd "$ROOT/frontend" && npx vite build)
  local port="${E2E_PORT:-8781}" failed=0
  for script in foundation-smoke studios-code-blocks studios-map-exec studios-agents-app ai mobile-tablet full-scenario visual-qa \
      cloud-accounts appbuilder-apps aicm-providers code-audit exec-pause raw-rename defense-demo; do
    local data; data="$(mktemp -d)"
    # cloud-accounts — облачный режим (вход обязателен, тестовый провайдер в облаке недоступен)
    local mode=local; [ "$script" = cloud-accounts ] && mode=cloud
    BLOCKCODE_MODE="$mode" BLOCKCODE_DATA_DIR="$data" BLOCKCODE_ENABLE_TEST_PROVIDER=1 BLOCKCODE_STATIC_DIR="$ROOT/frontend/dist" \
      "$PY" -m uvicorn blockcode.api.app:app --host 127.0.0.1 --port "$port" --log-level warning &
    local pid=$!
    for _ in $(seq 1 50); do curl -fs "http://127.0.0.1:$port/api/health" >/dev/null 2>&1 && break; sleep 0.2; done
    say "E2E: $script"
    if ! (cd "$ROOT/frontend" && BC_URL="http://127.0.0.1:$port" BC_PYTHON="$PY" node "e2e/$script.mjs"); then failed=1; fi
    kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true
    rm -rf "$data"
  done
  return "$failed"
}

case "$WHAT" in
  all) run_backend; run_frontend ;;
  backend) run_backend ;;
  frontend) run_frontend ;;
  e2e) run_e2e ;;
  *) echo "Цель: all | backend | frontend | e2e" >&2; exit 2 ;;
esac
say "Проверки пройдены"
