#!/usr/bin/env bash
# Установка BlockCode AI 2.0 на сервер одной командой (облачный режим, Docker Compose).
# Подробное руководство: docs/DEPLOYMENT_GUIDE.md.
#
#   sudo deploy/install-server.sh --domain code.example.ru --acme admin@example.ru
#   sudo deploy/install-server.sh --domain code.example.ru --certs /etc/ssl/blockcode   # свои fullchain.pem и privkey.pem
#   sudo deploy/install-server.sh --domain blockcode.local --internal                   # без публичного DNS (самоподписанный)
#
# Параметры:
#   --domain ИМЯ          домен сервера (обязательно): сайт https://ИМЯ/, IDE https://ИМЯ/app/, API /api/
#   --acme EMAIL          автоматический сертификат Let's Encrypt (нужны DNS-запись на сервер и открытые порты 80, 443)
#   --certs КАТАЛОГ       свои сертификаты: КАТАЛОГ/fullchain.pem и КАТАЛОГ/privkey.pem
#   --internal            внутренний центр сертификации Caddy (закрытая сеть, проверка, показ)
#   --registration open|closed   самостоятельная регистрация пользователей (по умолчанию closed)
#   --admin-email EMAIL   создать первого пользователя (пароль спрашивается в терминале и нигде не сохраняется)
#   --admin-name ИМЯ      имя первого пользователя (по умолчанию «Администратор»)
#   --http-port N --https-port N   порты на сервере (по умолчанию 80 и 443)
#   --bind АДРЕС          адрес публикации портов (по умолчанию 0.0.0.0)
#   --no-egress           backend без выхода в интернет (AI-провайдеры в интернете будут недоступны)
#   --smoke               после установки выполнить deploy/smoke.sh (только на чистом стенде: смоук
#                         восстанавливает данные из сделанной им копии)
#   --yes                 не спрашивать подтверждение перезаписи существующего deploy/.env
#
# Скрипт не хранит пароли и ключи в журналах. Ключ шифрования секретов AI создаётся в deploy/secrets/secrets.key
# (права 0400, владелец uid 10001) — сохраните его копию отдельно от сервера.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEPLOY="$ROOT/deploy"
ENV_FILE="$DEPLOY/.env"

DOMAIN="" TLS_MODE="" ACME_EMAIL="" CERTS_SRC="" REGISTRATION="closed"
ADMIN_EMAIL="" ADMIN_NAME="Администратор" HTTP_PORT=80 HTTPS_PORT=443 BIND="0.0.0.0"
NO_EGRESS=0 RUN_SMOKE=0 ASSUME_YES=0

die() { echo "Ошибка: $*" >&2; exit 1; }
step() { printf '\n== %s\n' "$*"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --domain) DOMAIN="${2:-}"; shift 2 ;;
    --acme) TLS_MODE=acme; ACME_EMAIL="${2:-}"; shift 2 ;;
    --certs) TLS_MODE=certs; CERTS_SRC="${2:-}"; shift 2 ;;
    --internal) TLS_MODE=internal; shift ;;
    --registration) REGISTRATION="${2:-}"; shift 2 ;;
    --admin-email) ADMIN_EMAIL="${2:-}"; shift 2 ;;
    --admin-name) ADMIN_NAME="${2:-}"; shift 2 ;;
    --http-port) HTTP_PORT="${2:-}"; shift 2 ;;
    --https-port) HTTPS_PORT="${2:-}"; shift 2 ;;
    --bind) BIND="${2:-}"; shift 2 ;;
    --no-egress) NO_EGRESS=1; shift ;;
    --smoke) RUN_SMOKE=1; shift ;;
    --yes|-y) ASSUME_YES=1; shift ;;
    -h|--help) sed -n '2,27p' "$0"; exit 0 ;;
    *) die "неизвестный параметр $1 (см. --help)" ;;
  esac
done

[ -n "$DOMAIN" ] || die "укажите --domain"
[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]] || die "домен содержит недопустимые символы: $DOMAIN"
[ -n "$TLS_MODE" ] || die "выберите сертификат: --acme EMAIL, --certs КАТАЛОГ или --internal"
case "$REGISTRATION" in open|closed) ;; *) die "--registration: open или closed" ;; esac
[[ "$HTTP_PORT" =~ ^[0-9]+$ && "$HTTPS_PORT" =~ ^[0-9]+$ ]] || die "порты должны быть числами"

step "Проверка Docker"
command -v docker >/dev/null || die "Docker не найден: https://docs.docker.com/engine/install/"
docker info >/dev/null 2>&1 || die "Docker Engine не запущен или нет прав (запустите через sudo)"
docker compose version >/dev/null 2>&1 || die "нужен Docker Compose v2 (docker compose version)"
docker compose version

COMPOSE=(docker compose -f "$DEPLOY/compose.yaml")
[ "$NO_EGRESS" = 1 ] && COMPOSE+=(-f "$DEPLOY/compose.no-egress.yaml")
COMPOSE+=(--env-file "$ENV_FILE")

step "Конфигурация deploy/.env"
if [ -f "$ENV_FILE" ] && [ "$ASSUME_YES" != 1 ]; then
  read -r -p "deploy/.env уже есть. Перезаписать (старый сохранится как .env.bak)? [y/N] " ans
  [[ "$ans" =~ ^[YyДд]$ ]] || die "отменено"
fi
[ -f "$ENV_FILE" ] && cp -p "$ENV_FILE" "$ENV_FILE.bak"
cp "$DEPLOY/.env.example" "$ENV_FILE"
chmod 600 "$ENV_FILE"

set_env() { # заменить значение переменной в deploy/.env (значение без перевода строки)
  local key="$1" val="$2"
  val="${val//\\/\\\\}"; val="${val//|/\\|}"; val="${val//&/\\&}"
  sed -i "s|^$key=.*|$key=$val|" "$ENV_FILE"
}
set_env BLOCKCODE_LAYOUT single
set_env BLOCKCODE_DOMAIN "$DOMAIN"
set_env BLOCKCODE_PUBLIC_HOSTS "$DOMAIN"
PORT_SUFFIX=""; [ "$HTTPS_PORT" != 443 ] && PORT_SUFFIX=":$HTTPS_PORT"
set_env BLOCKCODE_PUBLIC_URL "https://$DOMAIN$PORT_SUFFIX/app"
set_env SITE_PUBLIC_URL "https://$DOMAIN$PORT_SUFFIX"
set_env PROXY_BIND "$BIND"
set_env PROXY_HTTP_PORT "$HTTP_PORT"
set_env PROXY_HTTPS_PORT "$HTTPS_PORT"
set_env BLOCKCODE_REGISTRATION "$REGISTRATION"
[ "$NO_EGRESS" = 1 ] && echo "BLOCKCODE_NO_EGRESS=1" >> "$ENV_FILE"

mkdir -p "$DEPLOY/certs" "$DEPLOY/secrets" "$DEPLOY/downloads"
case "$TLS_MODE" in
  acme)
    [[ "$ACME_EMAIL" == *@* ]] || die "--acme: укажите адрес электронной почты для Let's Encrypt"
    set_env BLOCKCODE_TLS "$ACME_EMAIL" ;;
  internal)
    set_env BLOCKCODE_TLS internal ;;
  certs)
    [ -f "$CERTS_SRC/fullchain.pem" ] && [ -f "$CERTS_SRC/privkey.pem" ] \
      || die "--certs: в $CERTS_SRC нет fullchain.pem и privkey.pem"
    cp "$CERTS_SRC/fullchain.pem" "$CERTS_SRC/privkey.pem" "$DEPLOY/certs/"
    set_env BLOCKCODE_TLS "/certs/fullchain.pem /certs/privkey.pem" ;;
esac
echo "домен: $DOMAIN · сертификат: $TLS_MODE · регистрация: $REGISTRATION · порты: $BIND:$HTTP_PORT/$HTTPS_PORT"

step "Ключ шифрования секретов AI"
KEY="$DEPLOY/secrets/secrets.key"
if [ -s "$KEY" ]; then
  echo "используется существующий $KEY"
else
  ( umask 077; head -c 32 /dev/urandom | base64 | tr '+/' '-_' > "$KEY" )
  echo "создан $KEY — сохраните копию вне сервера"
fi
if [ "$(id -u)" = 0 ]; then
  chown 10001:10001 "$KEY"; chmod 0400 "$KEY"
  if [ "$TLS_MODE" = certs ]; then chown 10002:10002 "$DEPLOY"/certs/*.pem; chmod 0400 "$DEPLOY/certs/privkey.pem"; fi
else
  # Без root владельца не сменить: контейнерам (uid 10001/10002) нужен доступ на чтение
  chmod 0644 "$KEY"
  [ "$TLS_MODE" = certs ] && chmod 0644 "$DEPLOY"/certs/*.pem
  echo "внимание: запуск не от root — ключ и сертификаты доступны для чтения всем пользователям сервера"
fi

step "Сборка и запуск (первая сборка занимает 5–15 минут)"
"${COMPOSE[@]}" config -q
"${COMPOSE[@]}" up -d --build --wait --wait-timeout 600
"${COMPOSE[@]}" ps

if [ -n "$ADMIN_EMAIL" ]; then
  step "Первый пользователь $ADMIN_EMAIL"
  read -r -s -p "Пароль (не меньше 10 символов): " PW; echo
  read -r -s -p "Повторите пароль: " PW2; echo
  [ "$PW" = "$PW2" ] || die "пароли не совпадают"
  printf '%s\n' "$PW" | "${COMPOSE[@]}" exec -T backend \
    python -m blockcode.admin create-user --email "$ADMIN_EMAIL" --name "$ADMIN_NAME" --password-stdin
  unset PW PW2
fi

if [ "$RUN_SMOKE" = 1 ]; then
  step "Смоук-проверка"
  SMOKE_ENV_FILE="$ENV_FILE" SMOKE_COMPOSE="${COMPOSE[*]}" "$DEPLOY/smoke.sh"
fi

cat <<EOF

Готово.
  Сайт:  https://$DOMAIN$PORT_SUFFIX/
  IDE:   https://$DOMAIN$PORT_SUFFIX/app/
  API:   https://$DOMAIN$PORT_SUFFIX/api/health
Журналы:     docker compose -f deploy/compose.yaml --env-file deploy/.env logs -f backend
Остановка:   docker compose -f deploy/compose.yaml --env-file deploy/.env down
Обновление:  deploy/update-server.sh
EOF
[ "$TLS_MODE" = internal ] && echo "Сертификат самоподписанный: корневой — \`docker compose … exec proxy cat /data/caddy/pki/authorities/local/root.crt\`"
exit 0
