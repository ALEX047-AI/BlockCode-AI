#!/bin/sh
# Резервное копирование BlockCode AI по расписанию (сервис backup в deploy/compose.yaml).
#
#   backup-loop.sh            цикл: копия → проверка → ротация → пауза BACKUP_INTERVAL_SECONDS
#   backup-loop.sh --once     одна копия с проверкой и ротацией (код выхода 0 — успех)
#   backup-loop.sh --check    healthcheck: последняя успешная копия не старше 2 × BACKUP_INTERVAL_SECONDS
#
# Копия — `python -m blockcode.admin backup` (SQLite backup API, консистентна при работающем backend),
# затем `verify-backup` (SHA-256, PRAGMA integrity_check). Неудачная копия удаляется и не участвует в ротации.
# Ротация: хранятся BACKUP_KEEP последних архивов blockcode-<UTC-время>.zip, остальные удаляются.
# Ключ шифрования ai_secrets.key в архив НЕ входит (SECURITY.md): его хранят отдельно (docs/DEPLOYMENT_GUIDE.md).
set -eu

DIR="${BACKUP_DIR:-/backups}"
INTERVAL="${BACKUP_INTERVAL_SECONDS:-86400}"
KEEP="${BACKUP_KEEP:-14}"
STAMP_FILE="$DIR/.last-success"

log() { printf '%s backup: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

is_uint() { case "$1" in ''|*[!0-9]*) return 1 ;; *) return 0 ;; esac; }
if ! is_uint "$INTERVAL" || [ "$INTERVAL" -lt 60 ]; then
  log "BACKUP_INTERVAL_SECONDS должен быть целым числом ≥ 60, получено «$INTERVAL»" >&2; exit 2
fi
if ! is_uint "$KEEP" || [ "$KEEP" -lt 1 ]; then
  log "BACKUP_KEEP должен быть целым числом ≥ 1, получено «$KEEP»" >&2; exit 2
fi

rotate() {
  # Имена содержат время UTC в сортируемом виде: обратная сортировка = от новых к старым
  ls -1 "$DIR" | grep -E '^blockcode-[0-9]{8}T[0-9]{6}Z\.zip$' | sort -r | tail -n "+$((KEEP + 1))" |
    while IFS= read -r name; do
      rm -f -- "$DIR/$name" && log "ротация: удалён $name"
    done
}

run_once() {
  mkdir -p "$DIR"
  out="$DIR/blockcode-$(date -u +%Y%m%dT%H%M%SZ).zip"
  if [ -e "$out" ]; then
    log "архив $out уже существует, пропуск"; return 1
  fi
  if python -m blockcode.admin backup --out "$out" >/tmp/backup.log 2>&1 \
     && python -m blockcode.admin verify-backup "$out" >>/tmp/backup.log 2>&1; then
    date -u +%s >"$STAMP_FILE"
    log "готово: $(basename "$out") ($(wc -c <"$out") байт)"
    rotate
    return 0
  fi
  log "ОШИБКА: копия не создана или не прошла проверку" >&2
  sed 's/^/  /' /tmp/backup.log >&2 || true
  rm -f -- "$out"
  return 1
}

case "${1:-}" in
  --once)
    run_once
    exit $?
    ;;
  --check)
    [ -f "$STAMP_FILE" ] || { echo "успешных копий ещё нет"; exit 1; }
    last="$(cat "$STAMP_FILE")"
    now="$(date -u +%s)"
    age=$((now - last))
    if [ "$age" -le $((INTERVAL * 2)) ]; then echo "последняя копия $age с назад"; exit 0; fi
    echo "последняя успешная копия $age с назад (интервал $INTERVAL с)"; exit 1
    ;;
  "")
    ;;
  *)
    echo "Использование: $0 [--once|--check]" >&2; exit 2
    ;;
esac

trap 'log "остановка"; exit 0' TERM INT
log "запуск: интервал $INTERVAL с, хранить $KEEP копий, каталог $DIR"
while :; do
  run_once || true
  sleep "$INTERVAL" &
  wait $!
done
