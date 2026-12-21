# Итоговый отчёт QA — BlockCode AI 2.0.0-rc.2

Дата: 2026-12-21. Ветка `development/blockcode-2.0`. Все результаты получены фактическими прогонами; где
проверка не выполнялась, это указано. Предыдущий отчёт (rc.1) — [docs/QA/QA_REPORT.md](../QA/QA_REPORT.md).

## 1. Сводка

| Вид проверки | Инструмент | Результат | Где |
|---|---|---|---|
| Статический анализ backend | ruff, mypy strict (linux и win32) | без ошибок, 81 файл | локально, CI |
| Unit, integration, API backend | pytest | **1050 passed, 3 skipped** (живые тесты провайдеров) | локально (Linux, Python 3.13), CI ubuntu и windows-latest (Python 3.12) |
| Frontend | tsc, ESLint, vitest, check:tokens, vite build | tsc ок; ESLint 0 ошибок (6 предупреждений, были до итерации); **vitest 44 файла, 513 тестов**; токены ок; сборка ок | локально, CI |
| Сайт | tsc, vitest, проверка ссылок и токенов | 74 страницы, 16 тестов, ссылки ок | локально, CI «Сайт» |
| End-to-end | Playwright, production-сборка, чистый каталог данных на каждый сценарий | **15 из 15 сценариев** (`scripts/test.sh e2e`, EXIT 0) | локально, 2026-12-21 |
| Безопасность | тесты `backend/tests/security/`, внутренний обзор | 17 находок: 8 исправлено, 1 смягчена, 8 приняты или без находки; блокирующих для облака 0 | [SECURITY_REPORT.md](../SECURITY/SECURITY_REPORT.md) |
| Зависимости | npm audit, pip-audit | 0 уязвимостей | CI «Аудит зависимостей», [DEPENDENCY_AUDIT.md](../SECURITY/DEPENDENCY_AUDIT.md) |
| Производительность | `research/perf_suite.py` | GET графа 990 → 487 мс; повторный анализ 4369 → 2080 мс | [PERFORMANCE.md](../QA/PERFORMANCE.md) |
| Визуальные проверки и дизайн | `visual-qa.mjs`, `design-compliance.mjs`, `responsive-matrix.mjs` | 78 артбордов сопоставлены; 165 ячеек адаптивности без переполнения | [DESIGN_COMPLIANCE.md](../QA/DESIGN_COMPLIANCE.md) |
| Экспорт и импорт | pytest `test_project_format.py`, e2e `full-scenario`; 10 демо-проектов экспортированы и импортированы заново через API | все 10 — HTTP 200 | 2026-12-21 |
| Сборки | CI «Пакет windows», «Пакет linux» | exe, установщик, самопроверка, тихая установка в путь с пробелами и кириллицей, повторная установка, удаление | CI (см. §4) |
| Развёртывание | `deploy/smoke.sh` (Docker) | 23/23 | [OPE-005_DEPLOY_DESKTOP.md](../OPE/OPE-005_DEPLOY_DESKTOP.md), CI «Развёртывание (смоук)» |
| Реальные AI-испытания | `research/live_ai_acceptance.py` через Gateway | список моделей, проверка ключа, неверная модель — ок; генерация — **402**, не проверена | `backend/research/results/live_ai_acceptance.json` |
| Ручные испытания Windows | — | **не выполнялись** | RQ-FIN-06 |

## 2. E2E-сценарии (2026-12-21, итоговый код)

`foundation-smoke`, `studios-code-blocks`, `studios-map-exec`, `studios-agents-app`, `ai` (тестовый провайдер-эхо,
без сети), `mobile-tablet`, `full-scenario` (BC-TC-064/110: онбординг → все студии → AI changeset → экспорт и
импорт → отказ backend), `visual-qa`, `cloud-accounts` (облачный режим), `appbuilder-apps`, `aicm-providers`,
`code-audit`, `exec-pause`, `raw-rename` (новый: дефект U1), `defense-demo` (новый: демонстрационная цепочка).
Сообщение `409 Conflict` в журнале `code-audit` — ожидаемое: сценарий проверяет диалог конфликта версий.

## 3. Требования

[REQUIREMENTS_MATRIX.csv](../../REQUIREMENTS_MATRIX.csv), 425 строк: у каждой есть идентификатор, реализация, способ
проверки, результат, доказательство и статус.

| Статус | Количество |
|---|---|
| VERIFIED | 384 |
| PARTIAL | 24 |
| IMPLEMENTED_NOT_VERIFIED | 11 |
| BLOCKED | 5 |
| NOT_IMPLEMENTED | 1 |

BC-TC-001…110: 104 VERIFIED, 6 PARTIAL (BC-TC-030…033, 089, 090 — провайдеры только на имитации HTTP).
BLOCKED: RQ-047-22 и RQ-FIN-07 (реальная AI-генерация), RQ-FIN-06 (ручная Windows), RQ-CLOUD-17 и DEP-07
(публикация). NOT_IMPLEMENTED: RQ-SEC-07 (контейнерная изоляция в облаке, принято как SEC-11).

## 4. CI

| Прогон | Коммит | Итог |
|---|---|---|
| `50875814948` | `789514c` | все задания зелёные, включая «Пакет windows» и «Пакет linux» |
| `50877010905` | `a140571` | зелёный |
| `50878312613` | `620b5c0` | backend, frontend, сайт, аудит, развёртывание — зелёные; «Пакет» упал: имя архива `rc.1` было записано в `ci.yml` вручную — исправлено в следующем коммите |

Итоговый прогон для комплекта указан в [FINAL_ENGINEERING_REPORT.md](FINAL_ENGINEERING_REPORT.md).

## 5. Дефекты, найденные и исправленные в итерации

| № | Дефект | Как найден | Исправление | Проверка |
|---|---|---|---|---|
| CI-1 | Тест отмены Agent Studio нестабилен | CI ubuntu и windows | `044fee1` | 8/8 повторов, CI |
| CI-2 | `OverflowError` Job Object в лаунчере на 64-битной Windows | CI windows | `044fee1` | CI `test_launcher.py` |
| U1 | Переименование переменной в блоках ломало код-блоки | исследование UPG-Sync | `a140571` | vitest, e2e `raw-rename` |
| U1-b | Автосохранение Block Studio очищало стек отмены | при проверке U1 | `a140571` | e2e `raw-rename` |
| C-4 | Устаревшее ограничение App Builder на сайте | сверка документации | `620b5c0` | сборка сайта |
| CI-3 | Имя архива rc.1 в CI после смены версии | CI | следующий коммит | CI |

## 6. Не проверено

Реальная AI-генерация; ручная установка на Windows 10/11 и `scripts/*.ps1`; реальные мобильные устройства;
публикация в интернете. Подробно — [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md).
