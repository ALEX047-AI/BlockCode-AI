# Проверка документации запуска и установки в чистой среде (BC-TC-067, BC-TC-109)

Дата: 2026-12-10. Исполнитель: инженер документации (внутренняя проверка, не внешний аудит).

## 1. Что проверялось

1. По README.md (раздел «Быстрый старт — Linux») приложение устанавливается и запускается из чистого клона.
   Шаги выполнялись буквально, без ручных правок.
2. Скрипты `scripts/install.sh`, `scripts/test.sh`, `scripts/run.sh` (режимы `prod` и `dev`).
3. Production-режим одной командой: backend раздаёт `frontend/dist` через `BLOCKCODE_STATIC_DIR`.
4. Dockerfile и docker-compose.yml.

## 2. Среда

| Компонент | Версия |
|---|---|
| ОС | Ubuntu 24.04.5 LTS, контейнер, x86-64 |
| Python (системный `python3`) | 3.13.18 |
| Node.js / npm | 22.23.5 / 10.9.9 |
| Браузер для дымового e2e | Chrome for Testing 158 (`/usr/bin/google-chrome`), headless |
| Docker | Engine 29.9.3; демон для проверки запущен вручную (`dockerd`) |

## 3. Порядок проверки

Новые файлы этого этапа (README.md, `scripts/`, `backend/requirements*.lock`, `.env.example`, `Dockerfile`,
`docker-compose.yml`, `.dockerignore`) на момент проверки ещё не закоммичены: коммит в этом этапе запрещён.
Поэтому чистая среда собрана так:

```bash
git clone /home/user/blockcode-ai /tmp/bc-clean      # HEAD 6e254f0, ветка development/blockcode-2.0
cd /tmp/bc-clean && git checkout development/blockcode-2.0
# поверх клона скопированы перечисленные выше незакоммиченные файлы из рабочего дерева — состояние «после коммита»
```

Окружение создавалось с нуля: `.venv` создан заново (`python3 -m venv` внутри `install.sh`),
`node_modules` поставлены заново (`npm ci`), каталог данных пустой (`BLOCKCODE_DATA_DIR=/tmp/bc-clean-data`).
После проверки `/tmp/bc-clean` и каталоги данных удалены.

## 4. Фактические результаты

| № | Шаг README | Команда | Результат |
|---|---|---|---|
| 1 | Установка | `scripts/install.sh --prod` | **ok**, код 0, 32,6 с. Python 3.13.18 и Node 22.23.5 прошли проверку версий; зависимости из `requirements-dev.lock` установились без конфликтов; `pip install --no-deps -e backend` → `blockcode-backend-2.0.0rc1`; `npm ci` → 147 пакетов; `npm run build` (tsc -b + vite build) → `✓ built in 4.96s`. `npm audit` сообщил о 4 уязвимостях (2 moderate, 2 high) — см. SECURITY.md |
| 2 | Тесты | `scripts/test.sh` | **ok**, код 0, 2 мин 8 с. ruff: All checks passed; mypy: no issues in 66 source files; pytest: **489 passed, 2 skipped**; tsc -b: без ошибок; vitest: **34 файла, 379 тестов passed**; check:tokens: ок; vite build: ок |
| 3 | Production-запуск | `scripts/run.sh prod` | **ok**: `Uvicorn running on http://127.0.0.1:8765`, слушает только 127.0.0.1 |
| 4 | Health | `curl -s http://127.0.0.1:8765/api/health` | **HTTP 200** `{"status":"ok","service":"blockcode-backend","version":"2.0.0-rc.1","api_version":"2.0","python":"3.13.18","data_dir_writable":true}` |
| 5 | Интерфейс | `curl -s http://127.0.0.1:8765/` | **HTTP 200**, `text/html`, 531 байт, `<title>BlockCode AI 2.0</title>`; маршрут SPA `/p/x/code` → 200 (index.html); `/docs` → 200; `/api/v2/templates` → 200 |
| 6 | Защита | чужой `Host`; POST с чужим `Origin` | 403 `forbidden_host`; 403 `forbidden_origin` |
| 7 | Браузер (дополнительно) | `BC_URL=http://127.0.0.1:8765 node e2e/foundation-smoke.mjs` на этом же сервере | **ok**: 5 шагов (первый запуск → онбординг, Hub, проект из шаблона calc_engine, повторное открытие, светлая тема), «Ошибок и предупреждений в консоли нет» |
| 8 | Dev-режим | `scripts/run.sh dev` | **ok**: `http://127.0.0.1:5173/` → 200; `/api/health` через прокси Vite → 200; POST `/api/v2/execute` с `Origin: http://127.0.0.1:5173` → 200; после остановки Vite backend завершается (trap) |

### Docker

| Проверка | Результат |
|---|---|
| `docker compose config` | **ok**: синтаксис валиден, порт `127.0.0.1:8765→8765`, том `blockcode-data:/data` |
| `docker build .` в этой среде как есть | **не прошёл из-за среды, а не из-за Dockerfile**: Docker Hub ответил 429 (лимит запросов); базовые образы взяты из `mirror.gcr.io` и помечены локально как `python:3.12-slim` и `node:22-bookworm-slim`. Затем `pip install` внутри сборки упал на TLS: исходящий трафик среды идёт через прокси с собственным корневым сертификатом |
| Сборка с временным слоем доверия к CA прокси | **ok**. Использовался производный файл `/tmp/Dockerfile.verify`: после каждого `FROM` добавлены `COPY --from=ca ca-bundle.crt` и `NODE_EXTRA_CA_CERTS`/`PIP_CERT`, остальное совпадает с `Dockerfile`. Образ 258 МБ |
| Запуск образа `docker run -p 127.0.0.1:8766:8765` | **ok**: `/api/health` → 200 (python 3.12.16); `/` → 200; `POST /api/execute` (`x = 6*7; print(x)`) → `ok`, stdout `42` (песочница работает в контейнере); чужой `Host` → 403; HEALTHCHECK → `healthy`; процесс работает от `uid=10001(blockcode)` |
| `docker compose up --build` | **не проверено** в этой среде (та же проблема TLS прокси при сборке) |

### Настольный пакет (дополнительно)

В рабочем каталоге лежит локальная Linux-сборка PyInstaller `dist/BlockCode-AI/` от 2026-12-10 11:33 (в Git не входит).
Она собрана из кода до исправлений QA. Её самопроверка
`BLOCKCODE_DATA_DIR=$(mktemp -d) dist/BlockCode-AI/BlockCode-AI --self-test --port 8799` выдала `SELF-TEST OK`.
Релизным артефактом эта сборка не является. Сборки Windows (`.exe`, установщик Inno Setup) в этой среде нет,
а в CI задание «Пакет» не запускалось (см. STATUS.md).

## 5. Найденные проблемы и исправления

| № | Проблема | Исправление |
|---|---|---|
| I-1 | BC-TC-067 (D-O1 в QA_REPORT): корневой README из 2 строк без инструкций | README.md переписан: требования, быстрый старт Linux/Windows, режимы, Docker, пакет, тесты, документация, статус |
| I-2 | Не было скриптов установки, запуска и тестов, `.env.example` и lock-файла backend | добавлены `scripts/{install,run,test}.{sh,ps1}`, `.env.example`, `backend/requirements.lock`, `backend/requirements-dev.lock` |
| I-3 | По умолчанию pytest запускается с `-q` из `pyproject.toml`; вместе с `-q` в командной строке итоговая строка «N passed» скрыта | в `scripts/test.sh` и `test.ps1` используется `-o addopts= -q` |

Шаги README, выполненные буквально, сработали с первого раза. После проверки README не менялся.

## 6. Итог

| Сценарий | Статус | Комментарий |
|---|---|---|
| BC-TC-067 — документация запуска | **PASS (Linux)** | шаги README выполнены буквально в чистом клоне |
| BC-TC-109 — повторная установка в чистой среде | **PASS (Linux)** | новый venv, `npm ci`, пустой каталог данных; тесты, production-запуск, health, index.html и дымовой e2e прошли |
| Windows (`scripts/*.ps1`, раздел README для Windows) | **NOT RUN** | в среде нет Windows и PowerShell; скрипты не запускались даже на синтаксический разбор |
| Docker | **PASS с оговоркой** | образ собран и работает с временным слоем доверия к CA прокси среды; `docker compose up` не запускался |
