#!/usr/bin/env bash
# Обновление BlockCode AI 2.0 на сервере: резервная копия → новая версия кода → пересборка → проверка готовности.
# Подробно: docs/DEPLOYMENT_GUIDE.md, раздел 9.
#
#   sudo deploy/update-server.sh                 # взять последние изменения текущей ветки (git pull --ff-only)
#   sudo deploy/update-server.sh --ref v2.0.0    # перейти на метку или ветку
#   sudo deploy/update-server.sh --no-pull       # код уже обновлён вручную (например, из архива): только копия и пересборка
#
# Откат: вернуть прежнюю ветку/метку (git checkout <прежняя>) и запустить скрипт с --no-pull; если схема базы
# изменилась — восстановить копию, сделанную этим скриптом (раздел 8 руководства).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="$ROOT/deploy/.env"
REF="" PULL=1
while [ $# -gt 0 ]; do
  case "$1" in
    --ref) REF="${2:-}"; shift 2 ;;
    --no-pull) PULL=0; shift ;;
    -h|--help) sed -n '2,11p' "$0"; exit 0 ;;
    *) echo "Неизвестный параметр $1" >&2; exit 1 ;;
  esac
done
[ -f "$ENV_FILE" ] || { echo "Нет deploy/.env — сначала deploy/install-server.sh" >&2; exit 1; }

COMPOSE=(docker compose -f "$ROOT/deploy/compose.yaml")
# install-server.sh --no-egress записывает BLOCKCODE_NO_EGRESS=1 в deploy/.env
if grep -q '^BLOCKCODE_NO_EGRESS=1' "$ENV_FILE"; then COMPOSE+=(-f "$ROOT/deploy/compose.no-egress.yaml"); fi
COMPOSE+=(--env-file "$ENV_FILE")

echo "== Резервная копия перед обновлением"
"${COMPOSE[@]}" exec -T backup sh /opt/blockcode/backup-loop.sh --once
"${COMPOSE[@]}" exec -T backup sh -c 'ls -1t /backups | head -n 1'

if [ "$PULL" = 1 ]; then
  echo "== Новая версия кода"
  cd "$ROOT"
  git fetch --tags origin
  if [ -n "$REF" ]; then git checkout "$REF"; else git pull --ff-only; fi
  git log --oneline -1
fi

# Тег образа — из версии в коде, чтобы прежние образы остались для отката
VER="$(sed -n 's/^__version__ = "\(.*\)"/\1/p' "$ROOT/backend/blockcode/__init__.py")"
if [ -n "$VER" ]; then sed -i "s|^BLOCKCODE_IMAGE_TAG=.*|BLOCKCODE_IMAGE_TAG=$VER|" "$ENV_FILE"; fi
echo "== Сборка и перезапуск (версия ${VER:-?})"
"${COMPOSE[@]}" up -d --build --wait --wait-timeout 600
"${COMPOSE[@]}" ps

echo "== Проверка готовности"
"${COMPOSE[@]}" exec -T backend python -c "import json,urllib.request; print(json.load(urllib.request.urlopen('http://127.0.0.1:8765/api/ready', timeout=5)))"
echo "Обновление завершено. Проверьте вход в IDE в браузере."
