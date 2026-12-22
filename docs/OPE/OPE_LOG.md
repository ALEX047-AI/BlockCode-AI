# Журнал этапов SEL-ES-2026 — BlockCode AI 2.0

Цикл: INIT → OPE-001 → OPE-002 → OPE-003 → RCM → OPE-004 → QA → REL → MAINT. Журнал составлен по `git log`,
отчётам `docs/QA/QA_REPORT.md`, `docs/RESEARCH/RESEARCH_REPORT.md` и `docs/QA/INSTALL_CHECK.md`. Записывается
только то, что подтверждено коммитами и отчётами.

Репозиторий: `github.com/ALEX047-AI/blockcode-ai`, рабочая ветка `development/blockcode-2.0`. Ветка `main`
содержит только начальный коммит `a6f5c3a` (2026-11-07, README из двух строк).

Коммиты по подсистемам сделаны 2026-12-10 пакетами. Время коммита указывает, когда результаты были
зафиксированы, а не когда велась разработка. Поэтому границы OPE-001…OPE-003 ниже проведены по содержанию
коммитов, а не по времени.

## INIT — восстановление контекста

| Что сделано | Результат |
|---|---|
| Аудит Git | `main` = `a6f5c3a`, только README; истории разработки 0.x в репозитории нет |
| Реестр материалов | **Получены:** экспорт Base44 `6903bd197be0bea568b77c6e(3).zip` (303 записи, 292 в `src/`: прототип BlockCode 0.1 вперемешку с компонентами других проектов, например `components/lesson/*`); финальный дизайн Claude Design `Design-project(1)` (92 файла, sha256 `37eb57db8e64578538f79bb6b5063a57476d4bac230b6ef214170407c4be0682`). **Перечислены владельцем, но не предоставлены:** Backend Increment 03, Frontend 0.2/0.3, PROJECT_Documentation_v1_0, ArchitectureMap_prototype, MVP increment 02/03, GitHub_Transfer, iNOW (docx), Design Discovery-project, Design-project |
| Проверка исходного состояния | Исторические «16 backend-тестов» перепроверить невозможно: исходников Increment 03 нет. Интеграцию Blockly и Monaco из прототипа не считали подтверждённой |
| Ключевое решение | backend написан заново по известному контракту, совместимые маршруты `/api/health`, `/api/analyze`, `/api/execute` сохранены (ADR-009); зависимость от Base44 убрана, прототип Base44 можно импортировать как legacy-формат (`storage/archive.py`) |
| Коммит | `7a9bea4` — финальный дизайн Claude Design (`docs/DESIGN/handoff`, `docs/DESIGN/artboards`) и контракт API v2 (`docs/API/CONTRACT.md`) |

Матрица требований на этапе INIT в Git не фиксировалась. Первая RCM в репозитории — `REQUIREMENTS_MATRIX.csv` этого этапа.

## OPE-001 — Foundation & Integrated MVP

| Коммит | Содержание |
|---|---|
| `cf0bbc9` | каркас FastAPI, Unified Project Graph (`core/upg.py`), AST-анализатор (`core/analyzer.py`) |
| `cf0b38b` | хранилище SQLite (`storage/db.py`, `register_schema`), проекты, шаблоны, импорт/экспорт `.bcproj.zip`, changesets |
| `750b54e` | ограниченный интерпретатор Python, песочница в отдельном процессе, запись трасс |
| `a3f1836` | frontend: дизайн-система (токены из `tokens.json`), IDE Shell на dockview, UPG-шина (selection bus, reveal), Project Hub, Onboarding, настройки |

## OPE-002 — Platform Expansion

| Коммит | Содержание |
|---|---|
| `8933b82` | AI Gateway, адаптеры 6 типов провайдеров (+ тестовый), профили, назначение функций, политика передачи данных, сетевая политика (SSRF), хранение ключей |
| `fc7be5f` | преобразование Python ↔ Blockly, словарь блоков (15 категорий, 60 блоков), согласование представлений (Source Mapping, обнаружение расхождений) |
| `b48055f` | Code Studio на Monaco, Block Studio на Blockly, согласование блоков с кодом во frontend |
| `6a0e0a5` | Architecture Map на React Flow и ELK (6 режимов), Live Execution: живой поток, запись и воспроизведение трасс |
| `18f097a` | AI Connection Manager (5 вкладок), AI Assistant (контекст, потоковый вывод, отмена), ревью changeset (Monaco Diff, частичное принятие) |

## OPE-003 — Agents, Applications & Mobile

| Коммит | Содержание |
|---|---|
| `403d0f1` | исполнитель AI-workflows (14 типов узлов, валидация, лимиты, разрешения) и генераторы App Builder |
| `f70df77` | frontend Agent Studio и App Builder (UI, Backend, API, DB Designer, Preview, Export) |
| `2382205` | мобильная (< 768 px) и планшетная (768–1023 px) оболочки |
| `a365f4e` | исправлены совместимые маршруты `/api/analyze` и `/api/execute`; раздача собранного frontend (`BLOCKCODE_STATIC_DIR`) |
| `c8956f8` | сборка: настольный пакет PyInstaller (`packaging/`), установщик Windows (Inno Setup), CI GitHub Actions для Linux и Windows — по решению владельца от 10.12.2026 (ADR-014) |

Исследовательские испытания начаты в OPE-003 и завершены в `b37c9e8` (см. QA/исследование ниже).

## RCM — промежуточная

Отдельный артефакт RCM между OPE-003 и OPE-004 в Git не фиксировался. Работы OPE-004 опирались на результаты
e2e-прогонов (коммит `4ad672c`). Полная матрица (`REQUIREMENTS_MATRIX.csv`) и сопоставление артбордов
(`docs/DESIGN/SCREEN_MAP_IMPLEMENTATION.json`) составлены на этапе RCM/MAINT после QA (см. ниже).

## OPE-004 — Completion & Stabilization

| Коммит | Содержание |
|---|---|
| `4ad672c` | промежуточно: исправления интеграции (`<AiHost/>` в корневом layout, слои dockview под модальными окнами, Run в TopBar с первого нажатия, удаление проекта с `confirm`, 6 вкладок на планшете 1023×768), e2e-сценарии `frontend/e2e/*.mjs`, эксперименты исследования; исправлены дефекты исследования D1–D4 |
| `8926c00` | CI: проверка типов песочницы для Windows (`mypy --platform win32`, без модуля `resource`) |

## QA — Quality Assurance

| Коммит | Содержание |
|---|---|
| `b37c9e8` | исследование: эксперименты 1–8, `docs/RESEARCH/RESEARCH_REPORT.md`, `results/*`; исправлен дефект D5 (пароль в URL подключения не распознавался детектором секретов AI-контекста) |
| `910ce62` | QA: защита от CSRF по Origin (D-2), исправления карты (D-3), локализации шаблонов (D-1), Live Execution (D-4), строки состояния Code Studio (D-5), e2e `ai.mjs` (D-6); `docs/QA/QA_REPORT.md` |
| `6e254f0` | исследование: фиктивные секреты набора данных (игнорируются Git) создаются перед экспериментом |

Итог QA (QA_REPORT, Linux): pytest 489 passed / 2 skipped; vitest 34 файла / 379 тестов; 8 e2e-скриптов без ошибок;
BC-TC: 106 PASS (из них 6 только на имитации HTTP), 1 FAIL (BC-TC-067), 3 NOT RUN (066, 068, 109).

Состояние CI GitHub Actions на HEAD `6e254f0` (прогон 48595848192, проверено через `gh run view`): Frontend — успех;
Backend (ubuntu-latest) — успех; Backend (windows-latest) — **ошибка**: `UnicodeDecodeError: 'charmap'` при сборе
`tests/test_blocks_import.py`, тест читает фикстуры `read_text()` без `encoding`. Задание «Пакет» поэтому не
запускалось. В предыдущем прогоне (48595706594, `910ce62`) на Ubuntu падал
`test_research_datasets::test_secrets_dataset_matches_expectations_file`; коммит `6e254f0` это исправил.

## RCM — итоговая и MAINT (текущий этап, 2026-12-10)

Работы этого этапа не закоммичены: коммит на этом этапе не разрешён.

| Что сделано | Файлы |
|---|---|
| Матрица требований (разделы 9–47 задания) | `REQUIREMENTS_MATRIX.csv` |
| Сопоставление 78 артбордов SCREEN_MAP.json с реализацией | `docs/DESIGN/SCREEN_MAP_IMPLEMENTATION.json` |
| Журнал решений ADR-001…ADR-015 | `docs/DECISIONS/` |
| Недостающие документы OPE | `docs/OPE/EXECUTION_ENGINE.md`, `docs/OPE/AGENTS_AND_APP_BUILDER.md`, этот журнал |
| Корневые документы | `README.md`, `CLAUDE.md`, `AGENTS.md`, `PROJECT.md`, `SPECIFICATION.md`, `ARCHITECTURE.md`, `ROADMAP.md`, `STATUS.md`, `CHANGELOG.md`, `HANDOFF.md`, `SECURITY.md`, `CONTRIBUTING.md` |
| Руководства и техдокументация | `docs/TECHNICAL_DOCUMENTATION.md`, `docs/USER_GUIDE/README.md`, `docs/DEVELOPER_GUIDE/README.md`, `docs/API/README.md`, `docs/RELEASE/RELEASE_NOTES_2.0.0-rc.1.md` |
| Скрипты и конфигурация | `scripts/{install,run,test}.{sh,ps1}`, `.env.example`, `backend/requirements.lock`, `backend/requirements-dev.lock`, `Dockerfile`, `docker-compose.yml`, `.dockerignore` |
| Проверка установки в чистой среде | `docs/QA/INSTALL_CHECK.md`: BC-TC-067 и BC-TC-109 — PASS на Linux; Windows не проверялся |

## REL — не выполнен

Релизные архивы `BlockCode_AI_2_0_FULL.zip`, `_PATCH.zip`, `_Release.zip` и SHA-256 не подготовлены. Сборка `.exe`
и установщика в CI не выполнялась (см. выше). Следующий шаг — в [HANDOFF.md](../../HANDOFF.md).

## Переработка интерфейса — 2026-12-22…23

Задание владельца: блоки для многих языков, блочная система для ИИ и агентов, перегонка код ⇄ блоки как
главная возможность, удобная студия, больше пространства, свои блоки с автоузнаванием, весь проект блоками.
План из 11 этапов (0–10), коммиты `92e5cd5` … `d209dbe` и последующие (таблица — [STATUS.md](../../STATUS.md)).
Коммиты локальные: push отвечает 403, копия — git bundle в файлах проекта. Проверки —
[docs/QA/REDESIGN_QA.md](../QA/REDESIGN_QA.md). Версия не менялась (`2.0.0-rc.2`).
