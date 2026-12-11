# BlockCode AI 2.0 — образы backend.
# Docker не обязателен: локальная разработка и запуск — scripts/install.sh и scripts/run.sh.
#
#   docker compose up --build        → http://127.0.0.1:8765/   (цель по умолчанию «app»: backend + IDE)
#   deploy/compose.yaml              → цель «backend» (только API; сайт и IDE раздаёт обратный прокси)
#
# Этапы: web — сборка frontend (Node 22); backend — Python 3.12 с backend без статики; app — backend + frontend/dist.
#
# Базовые образы закреплены по дайджесту (тег оставлен для читаемости). Обновление: получить дайджест
# нового образа (`docker buildx imagetools inspect python:3.12-slim`) и заменить его здесь.
# BASE_REGISTRY — источник базовых образов (по умолчанию Docker Hub). Если Docker Hub ограничивает число
# загрузок (ответ 429), используйте зеркало с теми же дайджестами: --build-arg BASE_REGISTRY=mirror.gcr.io/library
ARG BASE_REGISTRY=docker.io/library

FROM ${BASE_REGISTRY}/node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS web
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM ${BASE_REGISTRY}/python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016 AS backend
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PYTHONPATH=/app/backend \
    BLOCKCODE_DATA_DIR=/data \
    BLOCKCODE_PORT=8765
WORKDIR /app
COPY backend/requirements.lock backend/requirements.lock
RUN pip install -r backend/requirements.lock
# Исходники backend (включая blocks/vocabulary.json) — без установки пакета, через PYTHONPATH
COPY backend/blockcode backend/blockcode
# Сведения о стороннем ПО (лицензии зависимостей) — в составе образа.
COPY THIRD_PARTY_NOTICES.md /app/THIRD_PARTY_NOTICES.md
# /data — каталог данных (SQLite, секреты AI); /backups — резервные копии (сервис backup в deploy/compose.yaml).
# Каталоги создаются в образе с владельцем blockcode: именованный том при первом подключении наследует права.
RUN useradd --system --uid 10001 --home-dir /data blockcode \
    && mkdir -p /data /backups && chown blockcode /data /backups && chmod 700 /data /backups
USER blockcode
VOLUME ["/data"]
EXPOSE 8765
# Готовность: каталог данных доступен, база открывается (GET /api/ready, docs/API/CONTRACT.md §0).
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8765/api/ready', timeout=4).status == 200 else 1)"
# Внутри контейнера backend слушает 0.0.0.0, наружу порт публикуется только на 127.0.0.1 (docker-compose.yml)
# или не публикуется вовсе (deploy/compose.yaml: доступ только через обратный прокси).
# Проверка заголовка Host остаётся включённой: BLOCKCODE_ALLOWED_HOSTS задаётся явно.
ENV BLOCKCODE_HOST=0.0.0.0 \
    BLOCKCODE_ALLOWED_HOSTS=127.0.0.1,localhost,::1
CMD ["python", "-m", "uvicorn", "blockcode.api.app:app", "--host", "0.0.0.0", "--port", "8765"]

FROM backend AS app
COPY --from=web /src/frontend/dist /app/web
ENV BLOCKCODE_STATIC_DIR=/app/web
