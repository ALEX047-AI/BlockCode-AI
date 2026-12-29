# BlockCode AI 2.0

Веб-IDE для визуального и текстового программирования на Python. Разработка Sukharev Engineering Lab.

Автор, ведущий разработчик и куратор — Сухарев Александр Алексеевич. Участники проектной команды —
Можаровский Антон Евгеньевич и Перчиков Михаил Сергеевич.

**Статус: 2.0.0-rc.2 (release candidate).** Это не стабильный выпуск 2.0.0: стабильную версию утверждает
владелец проекта после ручных проверок. Почему — см. раздел [«Статус релиза»](#статус-релиза) и
[docs/FINAL/KNOWN_LIMITATIONS.md](docs/FINAL/KNOWN_LIMITATIONS.md).

## Что это

BlockCode AI объединяет в одной среде шесть студий и общую модель проекта, Unified Project Graph (UPG):

| Студия | Что делает |
|---|---|
| **Block Studio** | Blockly-блоки (15 категорий, 60 типов блоков), генерация Python, обратное преобразование Python → блоки для документированного подмножества, защита ручных правок кода |
| **Code Studio** | Monaco Editor: многофайловые проекты, вкладки, разделённый редактор, поиск и замена, diff, история файла, автосохранение, диагностика |
| **Architecture Map** | граф модулей, классов, функций и вызовов из AST-анализа (React Flow + ELK), 6 режимов, циклы, переход к коду, экспорт |
| **Live Execution** | исполнение программ в ограниченном AST-интерпретаторе в отдельном процессе: живой поток событий (SSE), запись и воспроизведение трасс, переменные, стек, привязка к ревизии кода |
| **AI & Agent Studio** | визуальные workflows из 14 типов узлов с валидацией и реальным исполнителем (LLM — только через AI Gateway, внешние вызовы — только по разрешениям) |
| **App Builder** | UI, Backend, API и Database Designer → генерация настоящего приложения (FastAPI + SQLite + HTML/CSS/JS), изолированный preview, экспорт zip |

Системные компоненты: Project Hub (шаблоны, импорт/экспорт `.bcproj.zip`, восстановление ревизий), Onboarding
(7 шагов), глобальные и проектные настройки, AI Connection Manager (6 типов провайдеров: OpenRouter, Mistral,
OpenAI, OpenAI-compatible, Ollama, Custom), AI Assistant с выбором контекста, ревью AI-изменений через changeset
(частичное принятие, атомарный откат), мобильная (< 768 px) и планшетная (768–1023 px) оболочки,
локальный и облачный режимы (аккаунты, изоляция данных пользователей, квоты), публичный сайт продукта (`/site/`),
PWA, пакет развёртывания [deploy/](deploy/) ([docs/DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md)).

Основные функции работают без AI. AI подключается по желанию; API-ключ при первом запуске не нужен.

## Требования

| Компонент | Версия | Примечание |
|---|---|---|
| Python | 3.12+ | проверено на 3.13.18 (Linux); CI — 3.12 (Ubuntu и Windows) |
| Node.js | 22+ (npm 10+) | проверено на 22.23.5 / npm 10.9.9 |
| ОС | Linux — проверено; Windows — автоматически в CI (`windows-latest`), вручную не проверялась | macOS не проверялась |
| Браузер | современный Chromium/Chrome | e2e-испытания — Chrome for Testing 158 |
| Docker | не обязателен | есть `Dockerfile` и `docker-compose.yml` |

## Быстрый старт — Linux

```bash
git clone https://github.com/ALEX047-AI/BlockCode-AI.git
cd BlockCode-AI
git checkout development/blockcode-2.0      # рабочая ветка; main пока содержит только README

scripts/install.sh --prod     # venv .venv + зависимости из lock-файлов, npm ci, сборка frontend/dist
scripts/run.sh prod           # production одной командой → откройте http://127.0.0.1:8765/
```

Проверка, что сервер работает (во втором терминале):

```bash
curl -s http://127.0.0.1:8765/api/health        # {"status":"ok","service":"blockcode-backend",...}
curl -s http://127.0.0.1:8765/ | head -c 200     # index.html интерфейса
```

То же вручную, без скриптов:

```bash
python3 -m venv .venv
.venv/bin/pip install -r backend/requirements-dev.lock      # или requirements.lock — без pytest/ruff/mypy
.venv/bin/pip install --no-deps -e backend
(cd frontend && npm ci && npm run build)
BLOCKCODE_STATIC_DIR="$PWD/frontend/dist" .venv/bin/python -m uvicorn blockcode.api.app:app --host 127.0.0.1 --port 8765
```

## Быстрый старт — Windows (PowerShell)

> Скрипты `scripts/*.ps1` вручную на Windows не запускались. Backend-тесты, сборка exe и установщика, тихая
> установка и удаление проверяются в CI на `windows-latest`. Для пользователей проще установщик (раздел ниже).

```powershell
git clone https://github.com/ALEX047-AI/BlockCode-AI.git
cd BlockCode-AI
git checkout development/blockcode-2.0
powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Prod
powershell -ExecutionPolicy Bypass -File scripts\run.ps1 prod      # http://127.0.0.1:8765/
```

Вручную: `py -3 -m venv .venv`, `.venv\Scripts\pip install -r backend\requirements-dev.lock`,
`.venv\Scripts\pip install --no-deps -e backend`, `cd frontend; npm ci; npm run build; cd ..`,
`$env:BLOCKCODE_STATIC_DIR="$PWD\frontend\dist"; .venv\Scripts\python -m uvicorn blockcode.api.app:app --host 127.0.0.1 --port 8765`.

## Режимы запуска

| Режим | Команда | Адрес |
|---|---|---|
| Production (backend раздаёт `frontend/dist`) | `scripts/run.sh prod` / `scripts\run.ps1 prod` | http://127.0.0.1:8765/ |
| Разработка (Vite с горячей перезагрузкой + backend) | `scripts/run.sh dev` / `scripts\run.ps1 dev` | http://127.0.0.1:5173/ (прокси `/api` → :8765) |
| Только backend | `scripts/run.sh backend` | http://127.0.0.1:8765/docs (OpenAPI) |
| Docker (необязательно) | `docker compose up --build` | http://127.0.0.1:8765/ (порт только на loopback) |

Production-режим включается одной переменной: если `BLOCKCODE_STATIC_DIR` указывает на каталог с `index.html`,
backend отдаёт интерфейс сам, а неизвестные пути вне `/api` — как `index.html` (SPA).

Конфигурация — переменные `BLOCKCODE_*`, полный список с пояснениями в [.env.example](.env.example). Скрипты
читают `.env` из корня автоматически. Данные (SQLite, проекты, зашифрованные ключи) лежат в `~/.blockcode`
(или `BLOCKCODE_DATA_DIR`), каталог создаётся с правами 0700.

По умолчанию backend слушает только `127.0.0.1` и работает в локальном режиме без входа. Не открывайте локальный
режим в сеть: для сетевого доступа есть облачный режим (`BLOCKCODE_MODE=cloud`, вход, изоляция пользователей)
за HTTPS-прокси — см. [docs/DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md) и [SECURITY.md](SECURITY.md).

## Настольный пакет и установщик Windows

Сборка настроена в CI GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml), задание «Пакет»):
PyInstaller собирает `BlockCode-AI` (onedir) для Linux и Windows, Inno Setup собирает установщик
`BlockCode-AI-2.0.0-rc.2-windows-x64-setup.exe`, а для архивов считаются SHA-256. Артефакты публикуются как
`blockcode-ai-windows` и `blockcode-ai-linux` на странице прогона (Actions → «CI и сборка» → Artifacts).

Задание «Пакет» запускается, только если прошли задания backend на обеих ОС и frontend. На Windows оно
собирает exe и установщик, выполняет самопроверку, тихую установку в каталог с пробелами и кириллицей,
повторную установку с сохранением данных и тихое удаление (последний зелёный прогон — в [STATUS.md](STATUS.md)).
Ручная проверка на реальной Windows 10/11 ещё не проводилась. Локально (Linux) пакет собирается так:

```bash
scripts/install.sh --prod && .venv/bin/pip install pyinstaller
.venv/bin/python packaging/build.py --version 2.0.0-rc.2      # dist/BlockCode-AI/ и dist/BlockCode-AI-2.0.0-rc.2-linux-x64.zip
dist/BlockCode-AI/BlockCode-AI --self-test --port 8799         # самопроверка: /api/health и index.html
```

Запуск пакета: `BlockCode-AI.exe` в Windows поднимает backend на 127.0.0.1 и открывает IDE в собственном окне
программы (WebView2); закрытие окна завершает программу. `--browser` — открыть в браузере, как раньше. В Linux
`BlockCode-AI` открывает браузер.

## Android

Приложение для Android — клиент сервера BlockCode (серверная версия или компьютер в той же сети): сборка
`android/` (`./gradlew assembleRelease`), установка и подключение — [docs/ANDROID.md](docs/ANDROID.md). APK
собирается и проверяется на эмуляторе в CI (артефакт `blockcode-ai-android`).

## Тесты

```bash
scripts/test.sh             # ruff, mypy, pytest; tsc, vitest, проверка токенов, vite build (как в CI)
scripts/test.sh backend     # только backend
scripts/test.sh frontend    # только frontend
scripts/test.sh e2e         # 15 e2e-сценариев Playwright на production-сборке (нужен Chrome: CHROME=/путь)
```

Результаты последнего прогона (Linux, 2026-12-21): pytest — 1050 passed, 3 skipped; vitest — 44 файла,
513 тестов; e2e-сценарии без ошибок. Подробно — [docs/FINAL/FINAL_QA_REPORT.md](docs/FINAL/FINAL_QA_REPORT.md).

## Документация

| Документ | Содержание |
|---|---|
| [docs/TECHNICAL_DOCUMENTATION.md](docs/TECHNICAL_DOCUMENTATION.md) | основная техническая документация |
| [docs/USER_GUIDE/README.md](docs/USER_GUIDE/README.md) | руководство пользователя |
| [docs/DEVELOPER_GUIDE/README.md](docs/DEVELOPER_GUIDE/README.md) | руководство разработчика |
| [docs/API/README.md](docs/API/README.md), [docs/API/CONTRACT.md](docs/API/CONTRACT.md) | API v2 и OpenAPI |
| [ARCHITECTURE.md](ARCHITECTURE.md), [SPECIFICATION.md](SPECIFICATION.md), [PROJECT.md](PROJECT.md) | архитектура, спецификация, паспорт |
| [STATUS.md](STATUS.md), [ROADMAP.md](ROADMAP.md), [CHANGELOG.md](CHANGELOG.md), [HANDOFF.md](HANDOFF.md) | состояние, планы, история, передача работ |
| [REQUIREMENTS_MATRIX.csv](REQUIREMENTS_MATRIX.csv) | матрица выполнения требований (RCM) |
| [docs/DECISIONS/](docs/DECISIONS/) | архитектурные решения (ADR) |
| [docs/OPE/](docs/OPE/) | устройство подсистем и журнал этапов |
| [docs/QA/](docs/QA/), [docs/RESEARCH/](docs/RESEARCH/) | отчёт QA, проверка установки, исследование |
| [docs/DESIGN/](docs/DESIGN/) | финальный дизайн Claude Design (handoff) и сопоставление артбордов |
| [SECURITY.md](SECURITY.md), [CONTRIBUTING.md](CONTRIBUTING.md), [CLAUDE.md](CLAUDE.md), [AGENTS.md](AGENTS.md) | безопасность, правила участия, правила для ИИ-агентов |

## Статус релиза

Версия **2.0.0-rc.2** (release candidate). Реализованы все подсистемы задания; матрица требований —
[REQUIREMENTS_MATRIX.csv](REQUIREMENTS_MATRIX.csv), итоговая проверка — [docs/FINAL/FINAL_QA_REPORT.md](docs/FINAL/FINAL_QA_REPORT.md).
CI зелёный на Linux и Windows, включая сборку и тихую установку exe. Стабильной версией 2.0.0 выпуск не назван, потому что:

- реальная AI-генерация не выполнялась: адаптеры 6 типов провайдеров проверены на имитации HTTP, у доступного
  ключа Mistral нет оплаченного бюджета (ответ 402), реальный Ollama не проверялся;
- ручная проверка установщика на реальной Windows 10/11 и проверка на реальных мобильных устройствах не проводились;
- сайт и облачный режим не опубликованы в интернете (нужны домен, сервер, TLS и решение владельца);
- стабильный выпуск утверждает владелец проекта.

Полный список — [docs/FINAL/KNOWN_LIMITATIONS.md](docs/FINAL/KNOWN_LIMITATIONS.md).

## Лицензия

Лицензия не выбрана, файла `LICENSE` нет. Пока владелец проекта не выберет лицензию, все права на код
принадлежат авторам. Использование, копирование и распространение возможны только с их согласия.
