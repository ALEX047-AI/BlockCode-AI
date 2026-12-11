# OPE-005 — Формат проекта и студии

Ветка `ope005/format` (worktree `wt-format`), база `446c049`. Отчёт исполнителя «Формат проекта и студии».
Файлы STATUS.md, HANDOFF.md, REQUIREMENTS_MATRIX.csv, CHANGELOG.md, README.md не менялись — предлагаемые
строки RCM приведены ниже.

## 1. Что сделано

### A. Полный формат `.bcproj.zip` v2

- `backend/blockcode/storage/archive.py` — переписан. Архив: `manifest.json` (format_version 2, sha256 каждого
  файла и раздела), `files/…` (исходники), 12 разделов `data/<имя>.json`: settings, blocks, block_history,
  graph (UPG + подтверждения/отклонения связей), ai_policy (политика AI проекта, без секретов), workflows,
  workflow_memory, workflow_runs, app_model, revisions, snapshots, runs (история исполнения).
- Правила истории (бюджеты): снимки файлов — до 24 МиБ (отсекаются старые ревизии целиком, базовый снимок каждого
  пути сохраняется); запуски — последние 50 и не более 16 МиБ; запуски workflows — только завершённые, до 20 на
  workflow, 8 МиБ; история блоков — 8 МиБ. Отсечения перечисляются в манифесте.
- Секреты: `scrub()` удаляет ключи с именами секретов (`api_key`, `key_ref`, `secret_ref`, `password`, `token`,
  `authorization`, …) и маскирует значения по шаблонам; список удалений — `redactions` в манифесте. Файлы,
  исключённые из экспорта, исключаются вместе со всей историей (`excluded`, причина `excluded_file`).
- Импорт: лимиты (манифест 32 МиБ, JSON-раздел 48 МиБ, глубина 200, число файлов, распакованный размер,
  коэффициент сжатия), запрет абсолютных путей, `..`, symlink, дубликатов записей, неизвестных разделов и
  неожиданных файлов; проверка хешей (`checksum_mismatch`), схем разделов (pydantic, `section_invalid`),
  согласованности истории (`history_inconsistent`); повреждённый архив — явная ошибка. Весь проект создаётся в
  одной `transaction()`; при ошибке не остаётся ничего. UPG строится внутри транзакции заново из исходников,
  подтверждения/отклонения переносятся по (kind, source, target, line), вклады блоков/исполнения/workflows/
  App Builder переносятся с пересчётом id.
- Миграции: архивы rc.1 (format_version 2 без разделов) и v1 (JSON) импортируются.
- `storage/projects.py`: `insert_project(..., initial_revision=True)` — импорт с историей не создаёт лишнюю
  ревизию. Колонки владельца не добавлялись.
- Документация: `docs/API/PROJECT_FORMAT.md` (новый), `docs/API/CONTRACT.md` (ссылки), `docs/OPE/STORAGE.md` §4.

### B. Live Execution: настоящая пауза (RQ-022-02)

- `core/interpreter.py`: `PauseControl`; проверка паузы на каждом шаге интерпретатора (`tick`), на паузе шаги и
  события не порождаются, время паузы не входит в timeout, превышение `max_pause_s` → ошибка `PauseLimit`.
- `core/sandbox.py`: `RunControl` (running/pausing/paused/resuming/finished), второй канал Pipe к дочернему
  процессу (поток-читатель в песочнице), продление дедлайна на время паузы, принудительное завершение при
  превышении `max_pause_s` + запас.
- `execution/runs.py`, `api/routes_exec.py`: `POST /projects/{pid}/runs/{run_id}/pause|resume`,
  `GET .../state`, SSE-событие `control`; 409 `run_not_active`; `RunResult.paused_ms`, `pauses`;
  `Limits.max_pause_s` (по умолчанию 120, максимум для запуска 600). Сначала обновлён CONTRACT.md §3, §8.
- Frontend (`studios/exec/*`, `api/*`): кнопки «Пауза/Продолжить» (ru/en, токены), статус «на паузе», суммарное
  время паузы; в режиме записи (recorded) кнопка неактивна с объяснением.
- Экспорт трассы JSON и связь запуска с ревизией проверены тестом (`test_exec_pause.py`, API-тест).

### C. Block Studio — аудит 60 типов

- `backend/tests/block_capabilities.py` (эталонный пример на каждый тип), `test_block_capabilities.py` (122 теста),
  `frontend/src/studios/blocks/capabilities.test.ts` (61 тест: Blockly 13 headless, генератор frontend против
  backend, Source Map, load→save стабилен), фикстура `backend/tests/fixtures/block_capabilities.json`.
- `scripts/blocks_capabilities.py` формирует `docs/OPE/BLOCKLY_CAPABILITIES.md`: 360 проверок пройдено,
  0 не пройдено (60 типов × 6 столбцов).
- Корпусная проверка (204 Python-файла репозитория): py2blocks → blocks2py совпадает по `ast.dump`, потерь
  комментариев 0; на 201 файле генератор frontend (через Blockly load/save) дал тот же код и карту строк, что
  backend. Потерь пользовательского кода в блоках не найдено; рассинхронизация найдена в Code Studio (см. D):
  генерация из блоков заменяла текст модели Monaco целиком со сбросом undo — исправлено (`replaceModelText`).

### D. Code Studio

- Найдено и исправлено: при смене проекта модели Monaco уничтожались вместе с несохранёнными правками;
  при внешнем изменении файла (блоки, changeset) открытая модель не обновлялась или молча расходилась.
- `editor/unsaved.ts`, `editor/unsavedGuard.ts` (новые): учёт несохранённых моделей, предупреждение
  `beforeunload`, согласование моделей с серверной версией (`reconcileModels`): чистая модель обновляется,
  грязная сохраняется с предупреждением, сохранение даёт диалог конфликта 409.
- `editor/models.ts` (`disposeProjectModels(pid, keep)`), `studios/code/index.tsx`, `code/fileOps.ts`,
  `code/i18n.ts` (ru/en), `App.tsx`, `studios/blocks/index.tsx`.
- e2e `frontend/e2e/code-audit.mjs`: большой файл (8000 и 10000 строк), переход Code → Blocks → Code без потери
  правки, поиск/замена (Ctrl+H), undo/redo, Ctrl+S с base_version, внешнее изменение при чистой и грязной
  модели, сравнение с ревизией.

### E. Architecture Map / UPG

- Исправлено: устаревшие динамические связи (CALLS/EXECUTES из исполнения) оставались после изменения файла —
  теперь в `attrs.file_versions` хранятся версии файлов, `merge_static` удаляет несовпадающие; узлы блоков
  удалённых файлов оставались в графе — `drop_orphans`; `merge_contribution` больше не оставляет висячих рёбер.
- Frontend `studios/arch/model.ts`: подтверждённая AI-связь не показывается как предполагаемая.
- `backend/tests/test_upg_stability.py` (7 тестов): стабильность id при повторном анализе, при правке другого
  файла, удаление/переименование файлов и функций без дубликатов и висячих связей, виды связей
  confirmed/inferred/dynamic/ai. Проверено, что без исправлений 2 теста падают.

## 2. Коммиты

| Коммит | Содержание |
|---|---|
| 55fc0b3 | Формат проекта v2 |
| 559ea99 | Live Execution: пауза (RQ-022-02) |
| c7195b2 | UPG: устаревшие связи, узлы удалённых файлов, виды связей |
| 3612304 | Code Studio: несохранённые правки, внешние изменения |
| 863e921 | Block Studio: аудит 60 типов, BLOCKLY_CAPABILITIES.md |
| (этот) | отчёт OPE-005_FORMAT_STUDIOS.md |

## 3. Проверки (фактические результаты, 2026-12-11)

| Команда | Результат |
|---|---|
| `.venv/bin/python -m ruff check backend` | All checks passed |
| `(cd backend && ../.venv/bin/python -m mypy blockcode)` | no issues found in 66 source files |
| `(cd backend && ../.venv/bin/python -m mypy blockcode --platform win32)` | no issues found in 66 source files |
| `(cd backend && ../.venv/bin/python -m pytest -p no:cacheprovider -o addopts= -q)` | 644 passed, 2 skipped (база: 489 passed, 2 skipped) |
| из них новые: test_project_format / test_exec_pause / test_upg_stability / test_block_capabilities | 20 / 6 / 7 / 122 passed |
| `(cd frontend && npx tsc -b)` | без ошибок |
| `(cd frontend && npx vitest run)` | 36 файлов, 450 тестов passed (capabilities.test.ts — 61) |
| `npm run check:tokens` | ок, 283 файла |
| `npx vite build` | built |
| `.venv/bin/python scripts/blocks_capabilities.py` | 360 пройдено, 0 не пройдено |
| `BC_URL=http://127.0.0.1:8820 node e2e/code-audit.mjs` | 7/7 шагов ok (8000 строк; отдельно 10000 строк — ok); единственная ошибка консоли — ожидаемый 409 |
| `BC_URL=… node e2e/exec-pause.mjs` | 3/3 шага ok |
| `BC_URL=… node e2e/studios-code-blocks.mjs`, `studios-map-exec.mjs` | все шаги ok, ошибок консоли нет |

## 4. Что не проверено и ограничения

- Пауза на Windows не проверялась (только mypy `--platform win32`); механизм — Pipe + поток, без сигналов.
- Пауза срабатывает между шагами интерпретатора; блокирующий вызов внутри шага (например, ожидание сети)
  приостанавливается только после его завершения. В режиме записи (recorded) пауза недоступна — показано явно.
- Changesets (AI-изменения, не применённые) в архив не экспортируются — описано в PROJECT_FORMAT.md.
- Если текущие файлы проекта сами превышают бюджет снимков, история отсекается до текущей ревизии (крайний
  случай, тестом не покрыт).
- Ссылки политики AI на несуществующие на целевой машине профили при импорте отбрасываются (секреты не
  переносятся — профиль с ключом нужно создать заново).
- Code Studio: поиск/замена/undo/redo — штатные механизмы Monaco, проверены e2e на одном сценарии;
  горячие клавиши проверены только Ctrl+S/Ctrl+H/Ctrl+Z/Ctrl+Shift+Z.
- Импорт создаёт проект существующими функциями storage без владельца; привязка к пользователю — задача
  исполнителя многопользовательского режима.

## 5. Предлагаемые строки RCM

| ID | Описание | Статус | Доказательство |
|---|---|---|---|
| RQ-033-02 | Метаданные, исходники, Blockly, UPG, архитектурные данные, настройки в формате | VERIFIED | test_project_format.py (полный round-trip), PROJECT_FORMAT.md |
| RQ-033-03 | Workflows, модели App Builder, история исполнения, ревизии в формате | VERIFIED | storage/archive.py; test_project_format.py (round-trip, history cut, runs limit) |
| RQ-033-05 | Миграции, повреждённые данные | VERIFIED | test_project_format.py (rc.1, v1, checksum, truncated, section_invalid) |
| RQ-033-07 | Пути, размеры, коэффициент сжатия, отсутствие секретов в архиве | VERIFIED | test_project_format.py (секреты после профиля с ключом), test_import_export.py |
| RQ-022-02 | Пауза при наличии механизма | VERIFIED (Linux) | core/sandbox.py RunControl; test_exec_pause.py (6); e2e exec-pause.mjs; exec.test.tsx |
| RQ-015-03 | Стабильные id | VERIFIED | test_upg_stability.py |
| RQ-015-04 | Различие confirmed/inferred/dynamic/ai | VERIFIED | test_upg_stability.py; arch.test.tsx |
| RQ-018-09 | Таблица возможностей блоков | VERIFIED | docs/OPE/BLOCKLY_CAPABILITIES.md (360/0); test_block_capabilities.py; capabilities.test.ts |
| RQ-019-04 | Поиск и замена | VERIFIED (частично: подсветка/мини-карта без автотеста) | e2e code-audit.mjs |
| RQ-019-08 | Сохранение без потери данных при смене студии/проекта и внешних изменениях | VERIFIED | editor/unsaved.test.ts; e2e code-audit.mjs |

## 6. Идеи для 2.1

- Экспорт неприменённых changesets (с явным согласием, без автоприменения при импорте).
- Пауза на точках останова и пошаговое исполнение (step over/into) поверх `PauseControl`.
- Прерываемые блокирующие операции в песочнице на время паузы.
- Потоковый импорт больших архивов без загрузки JSON-разделов целиком в память.
- Тест «текущие файлы больше бюджета снимков»; e2e импорта архива из UI с ошибками каждого вида.
