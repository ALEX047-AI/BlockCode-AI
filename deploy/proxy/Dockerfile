# Обратный прокси BlockCode AI (Caddy): TLS, публичный сайт, сборка IDE, проксирование /api/ на backend.
# Контекст сборки — корень репозитория (deploy/compose.yaml: build.context: ..).
#
# Адреса задаются только аргументами сборки (из deploy/.env) и переменными окружения контейнера —
# доменов в образе нет. Раскладка (single | subdomains) выбирается переменной BLOCKCODE_LAYOUT;
# базовый путь IDE (IDE_BASE) должен ей соответствовать: single → /app/, subdomains → /.
ARG BASE_REGISTRY=docker.io/library

FROM ${BASE_REGISTRY}/node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS ide
ARG IDE_BASE=/app/
ARG IDE_DOCS_URL=/docs/
ARG IDE_DOCS_URL_EN=/en/docs/
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN VITE_BASE="$IDE_BASE" VITE_DOCS_URL="$IDE_DOCS_URL" VITE_DOCS_URL_EN="$IDE_DOCS_URL_EN" npm run build

FROM ${BASE_REGISTRY}/node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS site
ARG SITE_PUBLIC_URL=
ARG SITE_APP_URL=/app/
ARG SITE_API_URL=/api/
ARG SITE_REPO_URL=
ARG SITE_DOWNLOAD_WINDOWS_INSTALLER=
ARG SITE_DOWNLOAD_WINDOWS_PORTABLE=
ARG SITE_DOWNLOAD_LINUX=
WORKDIR /src/website
COPY website/package.json website/package-lock.json ./
RUN npm ci --no-audit --no-fund
# Сайт берёт токены дизайн-системы из frontend/src/ds (единственный источник цвета)
COPY frontend/src/ds/ /src/frontend/src/ds/
COPY website/ ./
# Пустой аргумент = значение по умолчанию генератора (website/content/config.ts: репозиторий, Releases).
RUN npm run build

FROM ${BASE_REGISTRY}/caddy:2.11-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
# Непривилегированный пользователь; порты 8080/8443 внутри контейнера (наружу — 80/443 через ports).
# /data — сертификаты и учётная запись ACME (том), /config — автосохранение конфигурации Caddy.
RUN addgroup -S -g 10002 proxy && adduser -S -D -H -u 10002 -G proxy proxy \
    && mkdir -p /data /config /srv/downloads && chown proxy:proxy /data /config
COPY --from=site /src/website/dist /srv/site
COPY --from=ide /src/frontend/dist /srv/app
COPY deploy/proxy/Caddyfile.single deploy/proxy/Caddyfile.subdomains deploy/proxy/common.caddy /etc/caddy/
USER proxy
EXPOSE 8080 8443
ENV BLOCKCODE_LAYOUT=single
# Конфигурация проверяется при старте (caddy run --adapter caddyfile): ошибка в адресах — контейнер не стартует.
CMD ["sh", "-c", "exec caddy run --config /etc/caddy/Caddyfile.${BLOCKCODE_LAYOUT} --adapter caddyfile"]
