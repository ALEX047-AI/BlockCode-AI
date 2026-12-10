# STATUS — BlockCode AI 2.0

**Контрольная точка: 2026-12-10, этап REL выполнен, MAINT подготовлен. Ожидается приёмка владельцем.**
Версия: `2.0.0-rc.1` (`backend/pyproject.toml`: `2.0.0rc1`, `frontend/package.json`: `2.0.0-rc.1`).
Ветка: `development/blockcode-2.0` (в `origin`). `main` = `a6f5c3a` (только README), в `main` ничего не вливалось.

## Где мы в цикле SEL-ES-2026

| Этап | Состояние |
|---|---|
| INIT | выполнен (`7a9bea4`), см. [docs/OPE/OPE_LOG.md](docs/OPE/OPE_LOG.md) |
| OPE-001 … OPE-003 | выполнены (`cf0bbc9` … `c8956f8`) |
| OPE-004 | выполнен (`4ad672c`, `8926c00`) |
| QA | выполнен (`b37c9e8`, `910ce62`, `6e254f0`), [docs/QA/QA_REPORT.md](docs/QA/QA_REPORT.md) |
| RCM (итоговая) | выполнена: [REQUIREMENTS_MATRIX.csv](REQUIREMENTS_MATRIX.csv) |
| MAINT (документация, скрипты) | выполнен (`66e63d7`) |
| REL | выполнен: CI зелёный, exe и установщик собраны, архивы и SHA-256 проверены — [docs/RELEASE/RELEASE_CHECK.md](docs/RELEASE/RELEASE_CHECK.md); отчёт — [docs/RELEASE/ENGINEERING_REPORT.md](docs/RELEASE/ENGINEERING_REPORT.md) |

## Что сделано (проверено)

- Все подсистемы задания реализованы и интегрированы: 6 студий, Project Hub, Onboarding, настройки, UPG,
  AI Gateway с 6 типами провайдеров, AICM, AI Assistant, ревью changeset, мобильная и планшетная оболочки.
- Тесты на Linux (2026-12-10, чистая установка — [docs/QA/INSTALL_CHECK.md](docs/QA/INSTALL_CHECK.md)):
  ruff — ок; mypy — 66 файлов без ошибок (linux и win32); **pytest — 489 passed, 2 skipped**; tsc — ок;
  **vitest — 34 файла, 379 тестов**; check:tokens — ок; vite build — ок; 8 e2e-скриптов — ок (QA_REPORT).
- CI GitHub Actions, прогон `48607696693` (`dd291c6`): все 5 заданий зелёные. На windows-latest pytest —
  488 passed, 3 skipped. «Пакет windows»: `BlockCode-AI.exe --self-test` — OK, установщик Inno Setup собран.
  «Пакет linux»: `--self-test` — OK.
- Релизные архивы FULL/PATCH/Release собраны, `unzip -t` и SHA-256 — OK
  ([docs/RELEASE/RELEASE_CHECK.md](docs/RELEASE/RELEASE_CHECK.md)).
- BC-TC-001…110: **104 VERIFIED, 6 PARTIAL** (провайдеры проверены только на имитации HTTP).
- Исследование: 8 экспериментов, найдено и исправлено 5 дефектов (D1–D5), [docs/RESEARCH/RESEARCH_REPORT.md](docs/RESEARCH/RESEARCH_REPORT.md).

## Сводка RCM (REQUIREMENTS_MATRIX.csv, 362 строки)

| Статус | Всего | Требования разделов 9–47 | BC-TC (раздел 41) |
|---|---|---|---|
| VERIFIED | 325 | 221 | 104 |
| PARTIAL | 24 | 18 | 6 |
| IMPLEMENTED_NOT_VERIFIED | 9 | 9 | 0 |
| NOT_IMPLEMENTED | 2 | 2 | 0 |
| BLOCKED | 2 | 2 | 0 |

NOT_IMPLEMENTED: пауза живого исполнения (RQ-022-02); workflows, модели App Builder, история запусков и
ревизий в `.bcproj.zip` (RQ-033-03).

BLOCKED: Windows-скрипты `.ps1` не запускались, потому что нет PowerShell (RQ-044-05); реальная генерация
AI Assistant — нет ключей (RQ-047-22).

Ключевые PARTIAL: адаптеры провайдеров проверены на имитации HTTP; CALLS recall 0,6222 (RQ-021-02);
уязвимости npm (RQ-035-06); семантическое масштабирование карты (RQ-021-07); функции AI Assistant только через
общий диалог (RQ-025-01); сравнение с артбордами (RQ-042-03, RQ-047-04).

## Почему не 2.0.0

Раздел 47: ✔ 30, ◐ 3, ⛔ 1. Не выполнены полностью: шесть провайдеров подтверждены только контрактными тестами
(19), обязательные живые AI-тесты не выполнены (31), реальный провайдер в AI Assistant (22), систематическое
сравнение с артбордами (4). Подробно — [docs/RELEASE/RELEASE_NOTES_2.0.0-rc.1.md](docs/RELEASE/RELEASE_NOTES_2.0.0-rc.1.md).

## Блокирующие проблемы

Блокирующих дефектов нет. До версии 2.0.0 не хватает внешних проверок: реальный AI-провайдер (нужны ключи и
согласие владельца на расходы), установка на реальной Windows, систематическое сравнение с артбордами.

## Следующий конкретный шаг

Приёмка владельцем: проверить установщик `BlockCode-AI-2.0.0-rc.1-windows-x64-setup.exe` на Windows, решить
вопрос о живой проверке AI-провайдеров и о слиянии `development/blockcode-2.0` в `main` (через PR).
Далее — задачи сопровождения из [HANDOFF.md](HANDOFF.md) §4.
