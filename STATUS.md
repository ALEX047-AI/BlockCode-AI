# STATUS — BlockCode AI 2.0

**Контрольная точка: 2026-12-10, после QA, этап RCM (итоговая) + MAINT.**
Версия: `2.0.0-rc.1` (`backend/pyproject.toml`: `2.0.0rc1`, `frontend/package.json`: `2.0.0-rc.1`).
Ветка: `development/blockcode-2.0`, HEAD `6e254f0` (отправлен в `origin`). `main` = `a6f5c3a` (только README).

## Где мы в цикле SEL-ES-2026

| Этап | Состояние |
|---|---|
| INIT | выполнен (`7a9bea4`), см. [docs/OPE/OPE_LOG.md](docs/OPE/OPE_LOG.md) |
| OPE-001 … OPE-003 | выполнены (`cf0bbc9` … `c8956f8`) |
| OPE-004 | выполнен (`4ad672c`, `8926c00`) |
| QA | выполнен (`b37c9e8`, `910ce62`, `6e254f0`), [docs/QA/QA_REPORT.md](docs/QA/QA_REPORT.md) |
| RCM (итоговая) | выполнена в рабочем дереве: [REQUIREMENTS_MATRIX.csv](REQUIREMENTS_MATRIX.csv), [docs/DESIGN/SCREEN_MAP_IMPLEMENTATION.json](docs/DESIGN/SCREEN_MAP_IMPLEMENTATION.json) |
| MAINT (документация, скрипты) | выполнена в рабочем дереве, **не закоммичена** |
| REL | **не выполнен**: нет релизных архивов, `.exe` не собран в CI |

## Что сделано (проверено)

- Все подсистемы задания реализованы и интегрированы: 6 студий, Project Hub, Onboarding, настройки, UPG,
  AI Gateway с 6 типами провайдеров, AICM, AI Assistant, ревью changeset, мобильная и планшетная оболочки.
- Тесты на Linux (2026-12-10, чистая установка — [docs/QA/INSTALL_CHECK.md](docs/QA/INSTALL_CHECK.md)):
  ruff — ок; mypy — 66 файлов без ошибок; **pytest — 489 passed, 2 skipped**; tsc — ок;
  **vitest — 34 файла, 379 тестов**; check:tokens — ок; vite build — ок; 8 e2e-скриптов — ок (QA_REPORT).
- BC-TC-001…110: **103 VERIFIED, 6 PARTIAL** (провайдеры проверены только на имитации HTTP),
  **1 NOT_IMPLEMENTED** (BC-TC-068, релизный архив). BC-TC-067 и BC-TC-109 закрыты проверкой чистой установки.
- Исследование: 8 экспериментов, найдено и исправлено 5 дефектов (D1–D5), [docs/RESEARCH/RESEARCH_REPORT.md](docs/RESEARCH/RESEARCH_REPORT.md).

## Сводка RCM (REQUIREMENTS_MATRIX.csv, 362 строки)

| Статус | Всего | Требования разделов 9–47 | BC-TC (раздел 41) |
|---|---|---|---|
| VERIFIED | 317 | 214 | 103 |
| PARTIAL | 27 | 21 | 6 |
| IMPLEMENTED_NOT_VERIFIED | 9 | 9 | 0 |
| NOT_IMPLEMENTED | 7 | 6 | 1 |
| BLOCKED | 2 | 2 | 0 |

NOT_IMPLEMENTED: пауза живого исполнения (RQ-022-02); workflows, модели App Builder, история запусков и
ревизий в `.bcproj.zip` (RQ-033-03); релизные архивы FULL/PATCH/Release (RQ-046-01, RQ-046-05, BC-TC-068);
итоговый инженерный отчёт (RQ-046-04); «релизные материалы проверены» (RQ-047-34).

BLOCKED: Windows-скрипты и инструкции не проверены, потому что нет Windows (RQ-044-05); реальная генерация
AI Assistant — нет ключей (RQ-047-22).

Ключевые PARTIAL: адаптеры провайдеров проверены на имитации HTTP; сборка exe (RQ-044-08) — задание CI «Пакет»
не запускалось; CALLS recall 0,6222 (RQ-021-02); уязвимости npm (RQ-035-06); семантическое масштабирование
карты (RQ-021-07); функции AI Assistant только через общий диалог (RQ-025-01); сравнение с артбордами
(RQ-042-03).

## Почему не 2.0.0

Раздел 47 задания: стабильная версия допускается только при выполнении всех обязательных критериев.
Не выполнены: CI не зелёный (Windows), `.exe` и установщик не собраны, релизные материалы не подготовлены,
реальные AI-провайдеры не проверены. Подробно — [docs/RELEASE/RELEASE_NOTES_2.0.0-rc.1.md](docs/RELEASE/RELEASE_NOTES_2.0.0-rc.1.md).

## Блокирующие проблемы

1. **CI Windows: pytest не собирается.** Прогон `48595848192` на HEAD `6e254f0`: `UnicodeDecodeError: 'charmap'`
   при сборе `backend/tests/test_blocks_import.py`. Строки 330–331 читают фикстуры `p.read_text()` без
   `encoding="utf-8"`, а на Windows кодировка по умолчанию cp1252. Из-за этого задание «Пакет»
   (PyInstaller + Inno Setup) не запускается. Ubuntu и Frontend в этом прогоне зелёные.
2. Нет ключей AI-провайдеров и Ollama. Реальное подключение не подтверждено (это допускается разделом 47, но
   критерий «AI Assistant использует реального провайдера» остаётся BLOCKED).

## Изменённые файлы этого этапа (не закоммичены)

`README.md` (переписан); новые: `CLAUDE.md`, `AGENTS.md`, `PROJECT.md`, `SPECIFICATION.md`, `ARCHITECTURE.md`,
`ROADMAP.md`, `STATUS.md`, `CHANGELOG.md`, `HANDOFF.md`, `SECURITY.md`, `CONTRIBUTING.md`, `REQUIREMENTS_MATRIX.csv`,
`.env.example`, `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `scripts/*`, `backend/requirements.lock`,
`backend/requirements-dev.lock`, `docs/DECISIONS/*`, `docs/OPE/{EXECUTION_ENGINE,AGENTS_AND_APP_BUILDER,OPE_LOG}.md`,
`docs/QA/INSTALL_CHECK.md`, `docs/DESIGN/SCREEN_MAP_IMPLEMENTATION.json`, `docs/TECHNICAL_DOCUMENTATION.md`,
`docs/USER_GUIDE/README.md`, `docs/DEVELOPER_GUIDE/README.md`, `docs/API/README.md`,
`docs/RELEASE/RELEASE_NOTES_2.0.0-rc.1.md`. Код приложения не менялся.

## Следующий конкретный шаг

Исправить чтение фикстур с `encoding="utf-8"` в `backend/tests/test_blocks_import.py` (и проверить остальные
`read_text()`/`open()` в тестах), закоммитить документацию этого этапа (с разрешения владельца), получить
зелёный CI и артефакты задания «Пакет», проверить `.exe` на Windows. Далее — релизные архивы (HANDOFF.md, шаги 1–6).
