# CLAUDE.md — правила для Claude Code и других ИИ-агентов в проекте BlockCode AI 2.0

Проект: BlockCode AI 2.0, веб-IDE Sukharev Engineering Lab. Владелец и ведущий разработчик — Александр Сухарев.
Язык интерфейса, документации, комментариев и коммитов — **русский**.

## Восстановление контекста (читать первым)

1. [STATUS.md](STATUS.md) — текущий этап, точная контрольная точка, следующий шаг.
2. [HANDOFF.md](HANDOFF.md) — открытые проблемы и порядок продолжения.
3. [docs/OPE/OPE_LOG.md](docs/OPE/OPE_LOG.md) — история этапов. [REQUIREMENTS_MATRIX.csv](REQUIREMENTS_MATRIX.csv) — статус требований.
4. [docs/API/CONTRACT.md](docs/API/CONTRACT.md) — единый контракт backend ↔ frontend.

При продолжении работы проект не начинается заново. При ограничении контекста перед завершением обновите
STATUS.md и HANDOFF.md: этап, последняя задача, изменённые файлы, команды и результаты, блокирующие проблемы,
следующий шаг.

## Структура

```
backend/blockcode/      FastAPI-приложение (Python 3.12+)
  api/                  маршруты: app.py (Guard, legacy /api/*, статика), routes_*.py (/api/v2)
  core/                 upg.py (UPG), analyzer.py (AST), interpreter.py + sandbox.py (исполнение)
  storage/              SQLite (db.py, register_schema), проекты, архивы, changesets, шаблоны, настройки
  blocks/               Python ↔ Blockly, словарь блоков, согласование
  execution/            запуски проектов, трассы, вклад в UPG
  ai/                   AI Gateway, адаптеры providers/, профили, секреты, сетевая политика, контекст, чат
  workflows/            Agent Studio: модель, узлы, валидация, исполнитель, инструменты
  appbuilder/           App Builder: модель, LogicSpec, генераторы, OpenAPI, preview, export
backend/tests/          pytest (489 тестов); backend/research/ — эксперименты
frontend/src/           React + TS: ds/, shell/, upg/, studios/{hub,onboarding,settings,blocks,code,arch,exec,agents,app},
                        ai/{connection,assistant,changeset}, mobile/, tablet/, responsive/, sync/, graph/, editor/, api/, state/, i18n/
frontend/e2e/           Playwright-сценарии (node e2e/<имя>.mjs)
packaging/              PyInstaller-лаунчер, build.py, Inno Setup
scripts/                install/run/test (.sh и .ps1)
docs/                   API, DECISIONS (ADR), OPE, QA, RESEARCH, DESIGN, USER_GUIDE, DEVELOPER_GUIDE, RELEASE
```

## Команды

```bash
scripts/install.sh [--prod]                  # окружение .venv, lock-файлы, npm ci
scripts/test.sh [backend|frontend|e2e]       # проверки, как в CI
scripts/run.sh dev|prod|backend              # запуск
.venv/bin/python -m ruff check backend       # линтер (из корня, как в CI)
(cd backend && ../.venv/bin/python -m mypy blockcode && ../.venv/bin/python -m mypy blockcode --platform win32)
(cd backend && ../.venv/bin/python -m pytest -p no:cacheprovider -o addopts= -q)
(cd frontend && npx tsc -b && npx vitest run && npm run check:tokens && npx vite build)
```

Перед тем как сообщить о готовности изменения, запустите проверки затронутой части и приведите фактический результат.

## Контракты и инварианты

- JSON на проводе — **snake_case** (ADR-007). Изменение API — сначала `docs/API/CONTRACT.md`.
- Совместимые маршруты `GET /api/health`, `POST /api/analyze`, `POST /api/execute` не ломать (ADR-009).
- Новые таблицы — только через `register_schema` (ADR-008). Связанные изменения — в `transaction()`; внутри неё
  не вызывать `get_conn()`/`reading()`.
- Пользовательский код исполняется только через `core/sandbox.run_isolated`, никогда в основном процессе
  (ADR-013). Не добавлять в интерпретатор `open`, `os`, `sys`, `getattr`, интроспекцию.
- Все AI-вызовы идут только через `ai/gateway.py`. Все AI-изменения файлов — только через changeset, без
  автоприменения. Исходящие адреса проверяются `ai/netpolicy.py`.
- Frontend: только токены дизайн-системы (`npm run check:tokens`), строки интерфейса — в ru и en.
  Один механизм доков — dockview (ADR-011).
- Демо-данные помечаются как демо. Реальное исполнение формирует собственные результаты. Недоступная
  интеграция даёт статус `blocked`, а не имитацию успеха.

## Запреты

- **Секреты:** не коммитить `.env`, ключи, `ai_secrets.*`, каталоги данных. Не вставлять реальные ключи в код,
  тесты, логи, документацию. Не отправлять платные AI-запросы без явного согласия владельца.
- **Git:** не менять `user.name`/`user.email` (Git identity), не переписывать историю (`rebase -i`,
  `commit --amend` опубликованного, `reset --hard` с потерей чужих изменений), **не использовать
  `git push --force`**, не удалять пользовательские изменения. Коммит и push — только с разрешения владельца.
  Если разрешения нет, подготовьте проверенный набор изменений и предлагаемые команды.
- **Репозитории:** не создавать новые репозитории и не менять настройки GitHub без согласования.
- **Лицензия:** не создавать `LICENSE`, пока владелец не выбрал лицензию.
- **Релиз:** не присваивать версию 2.0.0 формально (раздел 47). Не писать проценты готовности. Не называть
  непроверенное проверенным, mock-тест — подтверждением реального провайдера, внутреннюю проверку — внешним аудитом.
- **Факты:** в документации и отчётах — только результаты, подтверждённые кодом, тестами и отчётами.
