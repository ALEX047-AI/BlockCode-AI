# Итоговый инженерный отчёт BlockCode AI 2.0 (раздел 49 задания)

Дата: 2026-12-10. Версия: **2.0.0-rc.1** (release candidate). Ветка `development/blockcode-2.0`.
В отчёте различаются: **проверено** (есть тест или прогон с результатом), **реализовано, не проверено**,
**запланировано**. Процентов готовности нет. Каждая цифра ниже взята из прогона или отчёта, на который дана ссылка.

## 1. Исходное состояние

- `main` репозитория `ALEX047-AI/blockcode-ai` = `a6f5c3a`: только README.
- Прототип 0.1: экспорт Base44 (React/Vite, демо-данные), он стал ориентиром для UX.
- Исходники Backend Increment 03 и Frontend 0.2/0.3 предоставлены не были. Поэтому backend написан заново по
  известному контракту, а маршруты `/api/health`, `/api/analyze`, `/api/execute` сохранены (ADR-009).
- Финальный дизайн Claude Design: 92 файла, 78 артбордов, 9 файлов handoff. Скопирован в `docs/DESIGN/`.

## 2. Реестр материалов

Мастер-задание (две версии, действует финальная от 09.12), архив дизайна, экспорт Base44. Где что лежит и что
отсутствовало — в [docs/OPE/OPE_LOG.md](../OPE/OPE_LOG.md) (INIT) и в [HANDOFF.md](../../HANDOFF.md) §5.

## 3. Обнаруженные проблемы

- Проблемы исходных материалов: исходников backend 0.3 нет, а документы iNOW и PROJECT_Documentation не переданы.
- Дефекты, найденные при разработке и QA. D-1…D-6 исправлены ([QA_REPORT.md](../QA/QA_REPORT.md) §4).
- Дефекты из исследования. D1…D5 исправлены, в том числе D5: секрет в пароле URL
  ([RESEARCH_REPORT.md](../RESEARCH/RESEARCH_REPORT.md)).
- Дефекты CI:
  - Ruff в исследовательских файлах.
  - mypy на win32.
  - Кодировка cp1252 в тестах на Windows.
  - Эталонный CPython запускался с `-E`, поэтому терялся `PYTHONIOENCODING`.
  - Права `0600` проверялись на Windows.
  - Путь к `.exe` в bash.

  Все исправлены. Последний прогон `48607696693` зелёный.
- Открытые замечания D-O3…D-O7 — в [HANDOFF.md](../../HANDOFF.md) §3. Блокирующих среди них нет.

## 4. Архитектурные решения

ADR-001…ADR-015 лежат в [docs/DECISIONS/](../DECISIONS/). Главные из них:

- веб-приложение с локальным backend;
- SQLite с единым `register_schema`;
- подмножество Python ↔ Blockly;
- серверный AI Gateway, ключи только на сервере;
- snake_case на проводе;
- AST-интерпретатор в отдельном процессе;
- dockview;
- CSS-переменные из токенов;
- обязательная сборка exe (решение владельца от 10.12);
- CSRF-защита по Origin.

## 5. Реализованные подсистемы

Все подсистемы ниже реализованы и покрыты тестами. Ограничения перечислены в §16.

- Project Hub.
- Onboarding (7 шагов).
- Настройки.
- UPG `upg/1.1`.
- Block Studio: 60 типов блоков.
- Code Studio: Monaco.
- Architecture Map: React Flow + ELK.
- Live Execution: recorded и live (SSE).
- AI & Agent Studio: 14 типов узлов.
- App Builder: генерация UI, FastAPI, SQLite и OpenAPI; preview; экспорт.
- AI Gateway: 6 типов провайдеров.
- AI Connection Manager в отдельном окне.
- AI Assistant.
- Changeset Review.
- Мобильная и планшетная оболочки.
- Темы светлая и тёмная; языки ru и en.
- Упаковка: PyInstaller и Inno Setup.

Описание каждой подсистемы — в [TECHNICAL_DOCUMENTATION.md](../TECHNICAL_DOCUMENTATION.md) и [docs/OPE/](../OPE/).

## 6. Соответствие дизайну

- Токены и шрифты взяты из handoff. Литералы цветов запрещены и проверяются `check:tokens`.
- `visual-qa.mjs` проверил 96 экранов: 8 экранов × 6 размеров × 2 темы.
  - Переполнений нет.
  - Метрики совпадают со спецификацией: TopBar 40, Rail 44, панель 32, вкладка 30, StatusBar 22, строка 24.
  - Фокус виден.
  - Минимальный контраст 4,59:1.
- Известные отличия перечислены в [QA_REPORT.md](../QA/QA_REPORT.md) §7.
- Систематического попиксельного сравнения с артбордами нет: RQ-042-03 и RQ-047-04 — PARTIAL.

## 7. Изменённые файлы

Относительно `a6f5c3a`: 25 коммитов, 718 файлов. Полный список — в `CHANGED_FILES.txt` архива PATCH.

| Каталог | Файлов |
|---|---|
| `frontend/src` | 284 |
| `backend/research` | 106 |
| `docs/DESIGN` | 90 |
| `backend/blockcode` | 67 |
| `backend/tests` | 53 |

Остальное — документация, скрипты, упаковка и CI.

## 8–11. Результаты испытаний

| Вид | Результат | Источник |
|---|---|---|
| Unit и API (backend, pytest, Linux) | 489 passed, 2 skipped (живые AI-тесты, запускаются отдельно) | [INSTALL_CHECK.md](../QA/INSTALL_CHECK.md) |
| То же на Windows (CI) | 488 passed, 3 skipped | CI `48607696693` |
| Статические проверки | ruff — ок; mypy (66 файлов, linux и win32) — ок; tsc — ок; check:tokens — ок | CI, INSTALL_CHECK |
| Unit (frontend, vitest) | 34 файла, 379 тестов — ок | INSTALL_CHECK |
| Интеграционные | API-тесты на TestClient; legacy-маршруты (4 теста); экспорт App Builder и запуск сгенерированного приложения (BC-TC-056) | QA_REPORT §3 |
| Браузерные (Playwright, production-сборка) | 8 сценариев, включая `full-scenario.mjs` (23 шага); консоль без ошибок | QA_REPORT §2 |
| Пакеты | Windows `.exe --self-test` — OK; Linux `--self-test` — OK; установщик собран | [RELEASE_CHECK.md](RELEASE_CHECK.md) |
| BC-TC-001…110 | 104 VERIFIED, 6 PARTIAL | [REQUIREMENTS_MATRIX.csv](../../REQUIREMENTS_MATRIX.csv) |

## 12. Мобильные испытания

- BC-TC-091…102 пройдены в `mobile-tablet.mjs`.
- Проверка шла только в эмуляции Chrome, на реальных устройствах не проверялось.

## 13. AI-провайдеры

- Контрактные тесты адаптеров на имитации HTTP есть для всех 6 типов:
  - OpenRouter;
  - Mistral;
  - OpenAI;
  - OpenAI-совместимый;
  - Ollama;
  - свой провайдер.
- Живые проверки 2026-12-10 использовали только бесплатные `GET /models`:
  - OpenRouter: 474 модели, цены и контекст нормализованы;
  - Mistral: 51 модель.
- Чат-запросы к реальным провайдерам не отправлялись: они платные, а согласия на расходы нет.
- Ollama не проверялась, потому что в среде её нет.
- Итог: RQ-047-19 — PARTIAL, RQ-047-22 — BLOCKED.

## 14. Исследовательские эксперименты

| Эксперимент | Результат |
|---|---|
| 1. Круговое преобразование AST | 84 из 84 |
| 2. Сопоставление блок ↔ оператор | precision 0,9994, recall 0,9911 |
| 3. Восстановление вызовов (CALLS) | recall 0,6222 |
| 6. Воспроизводимость | 34 из 34 |
| 7. Производительность | анализ 520 файлов за 4,0 с; интерпретатор в 84–2161 раз медленнее CPython |

Качество AI не измерялось. Подробности — в [RESEARCH_REPORT.md](../RESEARCH/RESEARCH_REPORT.md).

## 15. Матрица требований

[REQUIREMENTS_MATRIX.csv](../../REQUIREMENTS_MATRIX.csv), 362 строки:

| Статус | Строк |
|---|---|
| VERIFIED | 325 |
| PARTIAL | 24 |
| IMPLEMENTED_NOT_VERIFIED | 9 |
| NOT_IMPLEMENTED | 2 |
| BLOCKED | 2 |

Критерии раздела 47: ✔ 30, ◐ 3, ⛔ 1. Разбор по каждому критерию — в
[RELEASE_NOTES_2.0.0-rc.1.md](RELEASE_NOTES_2.0.0-rc.1.md) §3.

## 16. Оставшиеся ограничения

- Не реализовано:
  - пауза Live Execution (RQ-022-02);
  - workflows, модели App Builder и история в `.bcproj.zip` (RQ-033-03).
- Не проверено:
  - реальные чат-запросы к AI;
  - установка `setup.exe` на реальной Windows и запуск `.ps1`;
  - реальные мобильные устройства.
- Песочница:
  - поддерживает подмножество Python, `str.format` недоступен;
  - на Windows нет `rlimit`.
- `npm audit`: 4 уязвимости в зависимостях.
- `.exe` не подписан.
- Полный список — в [RELEASE_NOTES_2.0.0-rc.1.md](RELEASE_NOTES_2.0.0-rc.1.md) §5.

## 17. Инструкция запуска

[README.md](../../README.md) и [USER_GUIDE](../USER_GUIDE/README.md). Коротко:

- исходники: `scripts/install.sh --prod`, затем `scripts/run.sh prod`, адрес `http://127.0.0.1:8765/`;
- Windows: установщик `BlockCode-AI-2.0.0-rc.1-windows-x64-setup.exe` или zip с `BlockCode-AI.exe`.

## 18. Состав релизных материалов

- `BlockCode_AI_2_0_FULL.zip`.
- `BlockCode_AI_2_0_PATCH.zip`.
- `BlockCode_AI_2_0_Release.zip`, в нём `binaries/`:
  - zip для Windows;
  - `setup.exe`;
  - zip для Linux.
- `SHA256SUMS.txt`.

Проверка материалов — в [RELEASE_CHECK.md](RELEASE_CHECK.md).

## 19–20. Состояние Git и коммиты

- Работа отправлена в ветку `development/blockcode-2.0` по разрешению владельца от 10.12.
- `main` не изменялся.
- Force push, переписывание истории и смена Git identity не выполнялись.
- Список коммитов — в `CHANGELOG.md` и `git log a6f5c3a..development/blockcode-2.0`.
- Предлагаемый следующий шаг: PR `development/blockcode-2.0` → `main`, после решения владельца.

## 21. Фактический статус релиза

**2.0.0-rc.1.** Стабильная 2.0.0 не присваивается по трём причинам:

- реальные AI-провайдеры подтверждены только каталогами моделей, а не чатом;
- установка на Windows не проверена вручную;
- нет систематического сравнения с артбордами.

## 22. Дальнейшие задачи сопровождения

Список — в [HANDOFF.md](../../HANDOFF.md) §4:

- ручная проверка на Windows;
- живые AI-проверки с согласием владельца;
- сравнение с артбордами;
- D-O3 и D-O5;
- пауза Live Execution;
- расширение `.bcproj.zip`;
- `npm audit`;
- recall CALLS.
