# CHANGELOG — BlockCode AI

Формат — по мотивам [Keep a Changelog](https://keepachangelog.com/ru/1.1.0/). Версии — SemVer
(release candidate обозначается `-rc.N`).

## [Не выпущено] — этап RCM/MAINT, 2026-12-10

Изменения в рабочем дереве, ещё не закоммичены.

### Добавлено
- Корневые документы: `CLAUDE.md`, `AGENTS.md`, `PROJECT.md`, `SPECIFICATION.md`, `ARCHITECTURE.md`, `ROADMAP.md`,
  `STATUS.md`, `HANDOFF.md`, `SECURITY.md`, `CONTRIBUTING.md`, этот `CHANGELOG.md`.
- `REQUIREMENTS_MATRIX.csv` (362 строки: требования разделов 9–47 и BC-TC-001…110) и
  `docs/DESIGN/SCREEN_MAP_IMPLEMENTATION.json` (78 артбордов).
- `docs/DECISIONS/` — ADR-001…ADR-015.
- `docs/OPE/EXECUTION_ENGINE.md`, `docs/OPE/AGENTS_AND_APP_BUILDER.md`, `docs/OPE/OPE_LOG.md`.
- `docs/TECHNICAL_DOCUMENTATION.md`, `docs/USER_GUIDE/README.md`, `docs/DEVELOPER_GUIDE/README.md`,
  `docs/API/README.md`, `docs/RELEASE/RELEASE_NOTES_2.0.0-rc.1.md`, `docs/QA/INSTALL_CHECK.md`.
- Скрипты `scripts/install|run|test.sh` и `.ps1`, `.env.example`, `backend/requirements.lock`,
  `backend/requirements-dev.lock`, `Dockerfile`, `docker-compose.yml`, `.dockerignore`.

### Изменено
- `README.md`: требования, быстрый старт для Linux и Windows, режимы запуска, настольный пакет, тесты,
  документация, честный статус релиза, отметка об отсутствии лицензии (закрывает D-O1 / BC-TC-067).

## [2.0.0-rc.1] — 2026-12-10

Первый release candidate BlockCode AI 2.0. Ветка `development/blockcode-2.0`, коммиты `7a9bea4` … `6e254f0`.
Backend написан заново: исходники Backend Increment 03 не были предоставлены, совместимые маршруты
`/api/health`, `/api/analyze`, `/api/execute` сохранены (ADR-009).

### Добавлено
- **Дизайн и контракт** (`7a9bea4`): финальный дизайн Claude Design (`docs/DESIGN/handoff`, 78 артбордов в `docs/DESIGN/artboards`),
  контракт API v2 (`docs/API/CONTRACT.md`).
- **Backend: основа** (`cf0bbc9`): FastAPI, Unified Project Graph (19 типов сущностей, 13 типов связей, версия
  схемы `upg/1.1`, миграции), AST-анализатор.
- **Backend: хранилище** (`cf0b38b`): SQLite (WAL, транзакции, `register_schema`), проекты, ревизии и снимки
  файлов, 7 шаблонов и демо `calc_engine`, импорт/экспорт `.bcproj.zip` (format_version 2, миграция v1 и
  прототипа Base44), changesets.
- **Backend: исполнение** (`750b54e`): ограниченный AST-интерпретатор Python, песочница в отдельном процессе
  (spawn, rlimit на POSIX, тайм-ауты, отмена), запись трасс.
- **Backend: AI** (`8933b82`): AI Gateway, адаптеры OpenRouter, Mistral, OpenAI, OpenAI-compatible, Ollama,
  Custom, профили, назначение моделей 7 функциям, резервные провайдеры (deny/ask/allow), согласие на передачу,
  оценка стоимости, сетевая политика (SSRF), хранение ключей (session, server_secret, browser_encrypted).
- **Backend: workflows и App Builder** (`403d0f1`): 14 типов узлов, валидация, исполнитель с лимитами и
  разрешениями, генераторы приложения (FastAPI + SQLite + HTML/CSS/JS, OpenAPI), preview, export.
- **Backend: блоки** (`fc7be5f`): Python ↔ Blockly, словарь блоков (15 категорий, 60 блоков), согласование
  представлений и Source Mapping.
- **Frontend: основа** (`a3f1836`): дизайн-система на токенах, IDE Shell на dockview, UPG selection bus и
  reveal, Project Hub, Onboarding (7 шагов), настройки.
- **Frontend: студии** (`b48055f`, `6a0e0a5`, `18f097a`, `f70df77`): Code Studio (Monaco), Block Studio
  (Blockly), Architecture Map (React Flow + ELK, 6 режимов), Live Execution (живой поток, запись,
  воспроизведение), AI Connection Manager, AI Assistant, ревью changeset, Agent Studio, App Builder (6 разделов).
- **Frontend: адаптивность** (`2382205`): мобильная и планшетная оболочки.
- **Сборка** (`c8956f8`): настольный пакет PyInstaller, установщик Windows (Inno Setup), CI GitHub Actions для
  Linux и Windows (решение владельца 10.12.2026, ADR-014).
- **QA и исследование** (`4ad672c`, `b37c9e8`, `910ce62`): 8 e2e-сценариев Playwright, эксперименты 1–8,
  `docs/QA/QA_REPORT.md`, `docs/RESEARCH/RESEARCH_REPORT.md`.

### Исправлено
- `a365f4e`: совместимые маршруты `/api/analyze` и `/api/execute`; раздача собранного frontend (`BLOCKCODE_STATIC_DIR`).
- `4ad672c`: AICM смонтирован один раз в корневом layout; ручки dockview не перекрывают модальные окна;
  Run в TopBar срабатывает с первого нажатия; на планшете 1023×768 помещаются 6 вкладок; дефекты
  исследования D1–D4 (лишние блоки-инструкции в `logic_ternary`; разрешение унаследованного `self.method()`
  зависело от порядка файлов; квадратичное время `analyze_project` и `python_to_blocks`).
- `8926c00`: проверка типов песочницы для Windows.
- `b37c9e8`: D5 — пароль в URL подключения (`схема://user:pass@host`) не распознавался детектором секретов AI-контекста.
- `910ce62`: D-1 — локализация шаблонов в en-интерфейсе; D-2 — CSRF: изменяющие запросы с чужим `Origin`
  отклоняются (403 `forbidden_origin`); D-3 — отступы и перевписывание графов React Flow; D-4 — ложное
  «Запусков ещё не было»; D-5 — строка состояния Code Studio на узком экране; D-6 — селекторы e2e `ai.mjs`.
- `6e254f0`: фиктивные секреты набора исследования создаются перед экспериментом и игнорируются Git.

### Известные ограничения
См. [docs/RELEASE/RELEASE_NOTES_2.0.0-rc.1.md](docs/RELEASE/RELEASE_NOTES_2.0.0-rc.1.md).

## [0.1] — прототип Base44 (до 2026-12)

Веб-прототип на платформе Base44, в репозитории его нет. Экспорт сохранён у владельца. BlockCode 2.0
может импортировать его файлы (`template="legacy_base44"`).
