# Хранилище BlockCode AI 2.0

Пакет `backend/blockcode/storage`. Владелец — Backend (хранение, проекты, changesets, анализ).

## 1. База данных
SQLite: `$BLOCKCODE_DATA_DIR/blockcode.db` (по умолчанию `~/.blockcode`, права каталога 0700), WAL,
`foreign_keys=ON`. Одно соединение на процесс, общий `RLock`:
* `transaction()` — `BEGIN IMMEDIATE … COMMIT/ROLLBACK`, все связанные изменения атомарны;
* `reading()` — чтение под той же блокировкой (не видит незафиксированных данных другого потока);
* `table_names()`, `table_columns()` — интроспекция (inbox, удаление проекта).

Правило: внутри `transaction()` не вызывать `get_conn()`/`reading()` (регистрация новой схемы выполняет
`executescript`, который фиксирует открытую транзакцию). Внутренние функции принимают `conn`.

### Схемы (`register_schema`)
| Схема | Таблицы |
|---|---|
| `projects` | `projects` (метаданные, `revision`, `settings` JSON, `opened_at`, `demo`), `project_files` (PK `project_id, path`; `content`, `version`, `size`, `language`, `origin`, `ai_lines` JSON), `file_snapshots` (каждая запись/удаление файла; `content` NULL = удаление; `revision`), `project_revisions` (журнал: `source`, `message`, `changeset_id`, `changes` JSON), `block_states` (BlockState на файл), `project_graphs` (UPG JSON + `analyzed_revision`) |
| `changesets` | `changesets` (`files`, `hunks` JSON, `status`, `revision_before/after`, `revert_info`) |
| `global_settings` | одна строка `id=1` с JSON `GlobalSettings` |

Все таблицы проекта ссылаются на `projects(id) ON DELETE CASCADE`. `delete_project` дополнительно удаляет
строки с `project_id` из таблиц других подсистем (несколько проходов на случай FK между ними).

### Миграции схемы
`schema_meta(name, version)`: DDL схемы применяется один раз (`CREATE … IF NOT EXISTS`). Сейчас все схемы
хранилища версии 1, механизма ALTER-миграций ещё нет. Порядок для будущих изменений —
новая версия в `schema_meta` и идемпотентный `ALTER TABLE` при открытии; столбцы только добавляются.

## 2. Модель версий
* `version` файла = `sha256:<16 hex>` (`core.upg.file_version`), проверяется `integrity`.
* `revision` проекта растёт при каждом зафиксированном изменении (файлы, свойства проекта, restore, changeset).
  Запись без фактических изменений ревизию не увеличивает.
* Оптимистическая блокировка: `base_versions={path: version|None}` (None — файла быть не должно) →
  `Conflict` 409 (`revision_conflict` в `write_files`/changesets, `version_conflict` в PUT файла,
  `details.current_version`); `PATCH` проекта — `base_revision`; блоки — `workspace_version`
  (`workspace_conflict`).
* Восстановление ревизии R: состояние файлов = последний снимок каждого пути с `revision ≤ R`;
  записывается как новая ревизия (`source="restore"`).
* `ai_lines` — диапазоны строк `[[start, end]]`, внесённые принятыми AI-ханками. При каждом изменении
  файла диапазоны переносятся по `SequenceMatcher` (изменённые строки выпадают).

## 3. Пути и лимиты
Относительный POSIX-путь, без `..`, `.`, пустых сегментов, без ведущего `/` и `X:`, без `\`, без
управляющих символов, ≤ 240 символов → иначе 422 `invalid_path`. Файл ≤ `max_file_bytes` (2 МБ) →
422 `file_too_large`. Файлов в проекте ≤ `max_import_files` (2000). Каждый SQL-запрос содержит
`project_id`; снимки и changesets ищутся по паре (`project_id`, id).

## 4. Формат проекта `.bcproj.zip` (format_version 2)
Полная схема, правило истории, секреты, коды ошибок импорта и миграции — [docs/API/PROJECT_FORMAT.md](../API/PROJECT_FORMAT.md).
Кратко: `manifest.json` (хеши всех записей) + `files/<path>` + 12 разделов `data/*.json` (настройки, блоки и
их история, UPG, AI-политика, workflows, память и запуски workflow, модель App Builder, ревизии, снимки,
запуски Live Execution). Импорт — все проверки до записи, затем одна транзакция; архивы rc.1 и legacy v1
мигрируются.

## 5. Changesets
Ханки — не совпадающие участки `SequenceMatcher` (независимы, id `h1..hN`), с 3 строками контекста.
Частичное принятие строит содержимое из исходного файла + выбранных ханков; применение — одна
транзакция (`apply_changes` с `base_versions` файлов) → при расхождении 409 `revision_conflict`,
статус `conflict`, файлы не меняются. Откат — одна транзакция, требует, чтобы файлы не менялись после
применения. Отклонённые ханки сохраняются (`accepted: false`).

## 6. Целостность (`GET /projects/{pid}/integrity`)
Ошибки: версия ≠ хеш, размер ≠ содержимое, недопустимый путь, текущая ревизия отсутствует в журнале,
повреждённый граф, висячие рёбра. Предупреждения: граф ссылается на отсутствующие файлы, блоки без файла.

## 7. Ограничения
* Снимки хранятся без ограничения срока (очистка истории — будущая задача).
* Ид. узлов UPG содержат `project_id`, поэтому при дублировании/импорте под новым id граф пересчитывается.
* Импорт `multipart/form-data` разбирается встроенным минимальным парсером (зависимость
  `python-multipart` не установлена); допускается и «сырое» тело (`application/zip`/JSON).
