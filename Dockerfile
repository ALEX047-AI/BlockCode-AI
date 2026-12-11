# BlockCode AI 2.0 — образ production-режима (backend раздаёт собранный frontend).
# Docker не обязателен: локальная разработка и запуск — scripts/install.sh и scripts/run.sh.
#
#   docker compose up --build        → http://127.0.0.1:8765/
#
# Этап 1: сборка frontend (Node 22). Этап 2: Python 3.12 с backend и frontend/dist.
#
# Базовые образы закреплены по дайджесту (тег оставлен для читаемости). Обновление: получить дайджест
# нового образа (`docker buildx imagetools inspect python:3.12-slim`) и заменить его здесь.

FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS web
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016 AS app
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PYTHONPATH=/app/backend \
    BLOCKCODE_DATA_DIR=/data \
    BLOCKCODE_STATIC_DIR=/app/web \
    BLOCKCODE_PORT=8765
WORKDIR /app
COPY backend/requirements.lock backend/requirements.lock
RUN pip install -r backend/requirements.lock
# Исходники backend (включая blocks/vocabulary.json) — без установки пакета, через PYTHONPATH
COPY backend/blockcode backend/blockcode
COPY --from=web /src/frontend/dist /app/web
# Сведения о стороннем ПО (лицензии зависимостей) — в составе образа.
COPY THIRD_PARTY_NOTICES.md /app/THIRD_PARTY_NOTICES.md
RUN useradd --system --uid 10001 --home-dir /data blockcode \
    && mkdir -p /data && chown blockcode /data && chmod 700 /data
USER blockcode
VOLUME ["/data"]
EXPOSE 8765
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8765/api/health', timeout=4).status == 200 else 1)"
# Внутри контейнера backend слушает 0.0.0.0, наружу порт публикуется только на 127.0.0.1 (docker-compose.yml).
# Проверка заголовка Host остаётся включённой: BLOCKCODE_ALLOWED_HOSTS задаётся явно.
ENV BLOCKCODE_HOST=0.0.0.0 \
    BLOCKCODE_ALLOWED_HOSTS=127.0.0.1,localhost,::1
CMD ["python", "-m", "uvicorn", "blockcode.api.app:app", "--host", "0.0.0.0", "--port", "8765"]
