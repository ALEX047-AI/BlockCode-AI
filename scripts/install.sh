#!/usr/bin/env bash
# BlockCode AI 2.0 — установка зависимостей (Linux/macOS).
#
#   scripts/install.sh            backend (venv .venv + зависимости из lock-файлов) и frontend (npm ci)
#   scripts/install.sh --prod     то же + production-сборка frontend (frontend/dist)
#   scripts/install.sh --no-dev   без инструментов разработки backend (pytest, ruff, mypy)
#
# Переменные: PYTHON (интерпретатор, по умолчанию python3), VENV (каталог окружения, по умолчанию .venv).
# Требования: Python 3.12+, Node.js 22+ и npm.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PYTHON="${PYTHON:-python3}"
VENV="${VENV:-$ROOT/.venv}"
PROD=0
DEV=1
for arg in "$@"; do
  case "$arg" in
    --prod) PROD=1 ;;
    --no-dev) DEV=0 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "Неизвестный параметр: $arg" >&2; exit 2 ;;
  esac
done

say() { printf '\n==> %s\n' "$*"; }

say "Проверка Python"
"$PYTHON" - <<'PY'
import sys
if sys.version_info < (3, 12):
    sys.exit(f"Нужен Python 3.12+, найден {sys.version.split()[0]}")
print("Python", sys.version.split()[0])
PY

say "Проверка Node.js"
command -v node >/dev/null || { echo "Node.js не найден: установите Node.js 22+" >&2; exit 1; }
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "Нужен Node.js 22+, найден $(node --version)" >&2; exit 1
fi
echo "Node.js $(node --version), npm $(npm --version)"

say "Виртуальное окружение: $VENV"
[ -x "$VENV/bin/python" ] || "$PYTHON" -m venv "$VENV"
"$VENV/bin/python" -m pip install --upgrade pip >/dev/null
if [ "$DEV" -eq 1 ]; then
  "$VENV/bin/python" -m pip install -r "$ROOT/backend/requirements-dev.lock"
else
  "$VENV/bin/python" -m pip install -r "$ROOT/backend/requirements.lock"
fi
"$VENV/bin/python" -m pip install --no-deps -e "$ROOT/backend"

say "Зависимости frontend (npm ci)"
(cd "$ROOT/frontend" && npm ci)

if [ "$PROD" -eq 1 ]; then
  say "Production-сборка frontend"
  (cd "$ROOT/frontend" && npm run build)
fi

say "Готово"
echo "Запуск для разработки:   scripts/run.sh dev"
echo "Production одной командой: scripts/run.sh prod   (http://127.0.0.1:8765/)"
echo "Проверки:                 scripts/test.sh"
