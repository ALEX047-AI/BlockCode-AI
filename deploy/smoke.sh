#!/usr/bin/env bash
# Смоук-проверка развёрнутого стека deploy/compose.yaml (OPE-005, docs/DEPLOYMENT_GUIDE.md §6).
#
#   deploy/smoke.sh                 # стек уже запущен: docker compose -f deploy/compose.yaml --env-file deploy/.env up -d
#
# Проверяет через обратный прокси по HTTPS (сертификат проверяется: корневой сертификат внутреннего CA Caddy
# берётся из контейнера proxy при BLOCKCODE_TLS=internal, иначе SMOKE_CACERT или системное хранилище):
#   1. HTTP → HTTPS (308), заголовки безопасности, сайт «/», IDE «/app/», /api/health, /api/ready;
#      закрытость API без сессии (401), закрытость Swagger (/docs FastAPI наружу не публикуется);
#   2. регистрация (BLOCKCODE_REGISTRATION=open) или создание пользователя администратором, вход, сессия;
#   3. создание проекта, запись файла, запуск кода в песочнице (stdout «5»);
#   4. резервная копия (сервис backup, --once) → второй проект → восстановление из копии → второй проект исчез,
#      первый на месте; вход после восстановления.
# Переменные: SMOKE_ENV_FILE (deploy/.env), SMOKE_COMPOSE (команда compose), SMOKE_HOST (адрес подключения, 127.0.0.1),
#             SMOKE_EMAIL, SMOKE_PASSWORD (по умолчанию — случайный пароль на время проверки).
# Пароль генерируется при каждом запуске и нигде не сохраняется.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="${SMOKE_ENV_FILE:-$ROOT/deploy/.env}"
[ -f "$ENV_FILE" ] || { echo "Нет файла $ENV_FILE (cp deploy/.env.example deploy/.env)" >&2; exit 2; }
read -r -a COMPOSE <<<"${SMOKE_COMPOSE:-docker compose -f $ROOT/deploy/compose.yaml --env-file $ENV_FILE}"

env_get() { # значение переменной из env-файла (последнее присваивание)
  sed -n "s/^$1=//p" "$ENV_FILE" | tail -n1
}
LAYOUT="$(env_get BLOCKCODE_LAYOUT)"; LAYOUT="${LAYOUT:-single}"
if [ "$LAYOUT" = "single" ]; then
  SITE="$(env_get BLOCKCODE_DOMAIN)"; APP_HOSTNAME="$SITE"; APP_PATH="/app/"
else
  SITE="$(env_get SITE_HOST)"; APP_HOSTNAME="$(env_get APP_HOST)"; APP_PATH="/"
fi
HTTPS_PORT="$(env_get PROXY_HTTPS_PORT)"; HTTPS_PORT="${HTTPS_PORT:-443}"
HTTP_PORT="$(env_get PROXY_HTTP_PORT)"; HTTP_PORT="${HTTP_PORT:-80}"
CONNECT="${SMOKE_HOST:-127.0.0.1}"
EMAIL="${SMOKE_EMAIL:-smoke-$(date +%s)@blockcode-ai.example}"
PASSWORD="${SMOKE_PASSWORD:-$(head -c 18 /dev/urandom | base64 | tr -d '/+=')Aa1}"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
JAR="$WORK/cookies"
PASS=0
ok() { PASS=$((PASS + 1)); echo "  ok  $*"; }
fail() { echo "  FAIL $*" >&2; exit 1; }

CURL=(curl -sS --noproxy "*" --max-time 60 --resolve "$SITE:$HTTPS_PORT:$CONNECT" --resolve "$SITE:$HTTP_PORT:$CONNECT")
[ "$APP_HOSTNAME" != "$SITE" ] && CURL+=(--resolve "$APP_HOSTNAME:$HTTPS_PORT:$CONNECT")
if [ "$(env_get BLOCKCODE_TLS)" = "internal" ]; then
  "${COMPOSE[@]}" exec -T proxy cat /data/caddy/pki/authorities/local/root.crt >"$WORK/ca.crt"
  CURL+=(--cacert "$WORK/ca.crt")
elif [ -n "${SMOKE_CACERT:-}" ]; then
  CURL+=(--cacert "$SMOKE_CACERT")
fi

hp() { [ "$HTTPS_PORT" = 443 ] && echo "" || echo ":$HTTPS_PORT"; }
SITE_URL="https://$SITE$(hp)"
APP_URL="https://$APP_HOSTNAME$(hp)"
API="$APP_URL/api/v2"

code() { "${CURL[@]}" -o "$WORK/body" -w '%{http_code}' "$@"; }
api() { # api МЕТОД ПУТЬ [JSON] — запрос к API с cookie сессии, CSRF и Origin
  local method="$1" path="$2" data="${3:-}" csrf
  csrf="$(awk '$6=="bc_csrf"{print $7}' "$JAR" 2>/dev/null | tail -n1)"
  local args=(-X "$method" -b "$JAR" -c "$JAR" -H "Origin: $APP_URL" -H "Content-Type: application/json")
  [ -n "$csrf" ] && args+=(-H "X-CSRF-Token: $csrf")
  [ -n "$data" ] && args+=(--data "$data")
  code "${args[@]}" "$API$path"
}
json() { python3 -c "import json,sys; d=json.load(open('$WORK/body')); print($1)"; }
wait_ready() {
  for _ in $(seq 1 90); do
    [ "$(code "$APP_URL/api/ready" || true)" = 200 ] && return 0
    sleep 2
  done
  fail "/api/ready не ответил 200 за 180 с"
}

echo "Смоук: раскладка $LAYOUT, сайт $SITE_URL, IDE $APP_URL$APP_PATH"
echo "1. Прокси, TLS, статика, проверки состояния"
wait_ready
c="$("${CURL[@]}" -o /dev/null -w '%{http_code} %{redirect_url}' "http://$SITE:$HTTP_PORT/x?y=1")"
[[ "$c" == "308 https://$SITE/x?y=1" ]] || fail "HTTP → HTTPS: $c"; ok "HTTP → HTTPS 308"
"${CURL[@]}" -D "$WORK/h" -o "$WORK/body" "$SITE_URL/" >/dev/null
grep -qi '^strict-transport-security:' "$WORK/h" || fail "нет HSTS"
grep -qi '^x-content-type-options: nosniff' "$WORK/h" || fail "нет nosniff"
grep -qi '<html' "$WORK/body" || fail "сайт: нет HTML"; ok "сайт / (HSTS, nosniff)"
[ "$(code "$APP_URL$APP_PATH")" = 200 ] && grep -q 'id="root"' "$WORK/body" || fail "IDE $APP_PATH"
ok "IDE $APP_PATH"
[ "$(code "$APP_URL${APP_PATH}projects/deep/link")" = 200 ] && grep -q 'id="root"' "$WORK/body" \
  || fail "IDE: SPA-маршрут"; ok "IDE: SPA-маршрут → index.html"
[ "$(code "$APP_URL/api/health")" = 200 ] && [ "$(json 'd["status"]')" = ok ] || fail "/api/health"
ok "/api/health"
[ "$(code "$APP_URL/api/ready")" = 200 ] && [ "$(json 'd["mode"]')" = cloud ] || fail "/api/ready"
ok "/api/ready (mode=cloud)"
[ "$(code "$API/projects")" = 401 ] || fail "API без сессии не закрыто"; ok "API без сессии → 401"
c="$(code "$APP_URL/openapi.json")"; grep -q '"openapi"' "$WORK/body" && fail "openapi.json доступен снаружи"
ok "Swagger/OpenAPI backend наружу не публикуется ($c)"

echo "2. Учётная запись"
if [ "$(env_get BLOCKCODE_REGISTRATION)" = "open" ]; then
  c="$(api POST /auth/register "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\",\"name\":\"Smoke\"}")"
  [ "$c" = 201 ] || fail "регистрация: $c $(cat "$WORK/body")"; ok "регистрация (201)"
  rm -f "$JAR"
else
  printf '%s\n' "$PASSWORD" | "${COMPOSE[@]}" exec -T backend \
    python -m blockcode.admin create-user --email "$EMAIL" --name Smoke --password-stdin >/dev/null
  ok "пользователь создан администратором (регистрация закрыта)"
fi
c="$(api POST /auth/login "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}")"
[ "$c" = 200 ] || fail "вход: $c $(cat "$WORK/body")"
grep -q 'bc_session' "$JAR" || fail "нет cookie сессии"
grep -E '#HttpOnly_[^[:space:]]+[[:space:]]+[A-Z]+[[:space:]]+/[^[:space:]]*[[:space:]]+TRUE[[:space:]].*bc_session' "$JAR" >/dev/null \
  || fail "cookie bc_session без HttpOnly/Secure"
ok "вход: cookie bc_session HttpOnly + Secure"
[ "$(api GET /auth/session)" = 200 ] && [ "$(json 'd["authenticated"]')" = True ] || fail "сессия"
ok "сессия активна"
c="$("${CURL[@]}" -o /dev/null -w '%{http_code}' -X POST -b "$JAR" -H "Content-Type: application/json" \
  -H "Origin: $APP_URL" --data '{"name":"x"}' "$API/projects")"
[ "$c" = 403 ] || fail "изменяющий запрос без CSRF: $c"; ok "без X-CSRF-Token → 403"

echo "3. Проект и запуск кода"
[ "$(api POST /projects '{"name":"Смоук до копии","template_id":"empty_python"}')" = 200 ] || fail "проект: $(cat "$WORK/body")"
PID1="$(json 'd["id"]')"; ok "проект $PID1"
c="$(api PUT "/projects/$PID1/files/content" '{"path":"main.py","content":"a = 2\nb = 3\nprint(a + b)\n"}')"
[ "$c" = 200 ] || fail "запись файла: $c $(cat "$WORK/body")"; ok "файл main.py"
c="$(api POST "/projects/$PID1/runs" '{"entry":"main.py"}')"
[ "$c" = 200 ] || fail "запуск: $c $(cat "$WORK/body")"
[ "$(json 'd["status"]')" = ok ] && [ "$(json 'd["stdout"].strip()')" = 5 ] || fail "результат запуска: $(cat "$WORK/body")"
ok "запуск в песочнице: status=ok, stdout=5"
api PUT "/projects/$PID1/files/content" '{"path":"loop.py","content":"while True:\n    pass\n"}' >/dev/null
c="$(api POST "/projects/$PID1/runs" '{"entry":"loop.py","limits":{"timeout_s":2}}')"
[ "$c" = 200 ] && [[ "$(json 'd["status"]')" =~ ^(timeout|limit)$ ]] || fail "бесконечный цикл: $c $(cat "$WORK/body")"
ok "бесконечный цикл остановлен ($(json 'd["status"]')), сервер отвечает"

echo "4. Резервная копия и восстановление"
"${COMPOSE[@]}" exec -T backup sh /opt/blockcode/backup-loop.sh --once >"$WORK/backup.log" 2>&1 \
  || { cat "$WORK/backup.log" >&2; fail "резервная копия"; }
ARCHIVE="$("${COMPOSE[@]}" exec -T backup sh -c 'ls -1 /backups | grep -E "^blockcode-.*\.zip$" | sort | tail -n1')"
[ -n "$ARCHIVE" ] || fail "архив не найден"; ok "копия /backups/$ARCHIVE"
"${COMPOSE[@]}" exec -T backup sh /opt/blockcode/backup-loop.sh --check >/dev/null || fail "healthcheck backup"
ok "healthcheck сервиса backup"
[ "$(api POST /projects '{"name":"Смоук после копии","template_id":"empty_python"}')" = 200 ] || fail "проект 2"
PID2="$(json 'd["id"]')"; ok "проект $PID2 создан после копии"
"${COMPOSE[@]}" stop backend backup >/dev/null 2>&1
"${COMPOSE[@]}" run --rm --no-deps -T backup python -m blockcode.admin restore --from "/backups/$ARCHIVE" --force \
  >"$WORK/restore.log" 2>&1 || { cat "$WORK/restore.log" >&2; fail "восстановление"; }
ok "restore --force (прежние файлы сохранены в pre-restore-*)"
"${COMPOSE[@]}" up -d backend backup >/dev/null 2>&1
wait_ready; ok "backend снова готов"
rm -f "$JAR"
[ "$(api POST /auth/login "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}")" = 200 ] || fail "вход после восстановления"
[ "$(api GET /projects)" = 200 ] || fail "список проектов"
ids="$(json '" ".join(p["id"] for p in (d if isinstance(d, list) else d.get("projects", [])))')"
[[ " $ids " == *" $PID1 "* ]] || fail "проект $PID1 потерян после восстановления ($ids)"
[[ " $ids " == *" $PID2 "* ]] && fail "проект $PID2 остался после восстановления"
ok "после восстановления: $PID1 есть, $PID2 нет"
c="$(api POST "/projects/$PID1/runs" '{"entry":"main.py"}')"
[ "$c" = 200 ] && [ "$(json 'd["stdout"].strip()')" = 5 ] || fail "запуск после восстановления"
ok "запуск после восстановления"

echo "Смоук пройден: $PASS проверок"
