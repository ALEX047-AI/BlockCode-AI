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
```
manifest.json
files/<path>
```
`manifest.json`: `format: "blockcode.project"`, `format_version: 2`, `exported_at`, `app_version`,
`project{id,name,description,version,template,created_at,updated_at,revision,demo}`,
`files[{path, sha256 (полный hex байтов), size, version, ai_lines}]`, `blocks[BlockState]`,
`graph` (UPG или null), `settings`, `excluded[{path, reason}]`.

### Секреты
Не экспортируются: `.env*`, `*.key|*.pem|*.p12|*.pfx`, `id_rsa*`, каталоги `secret/`/`secrets/`, а также
файлы, содержимое которых похоже на ключ (`sk-…`, `api_key|secret_key|access_token = "…"`,
`BEGIN … PRIVATE KEY`). Они перечисляются в `excluded` (без содержимого); манифест дополнительно
проходит редактирование `[REDACTED]`. AI-ключи в проекте не хранятся вообще.

### Безопасность импорта
Всё проверяется до записи в БД; любая проблема → 422 `invalid_archive`, `details.problems[{code,message,path?}]`:
`bad_zip`, `too_many_files`, `symlink`, `invalid_path` (zip-slip), `encrypted`, `file_too_large`
(по заголовку и по фактически прочитанным байтам), `compression_ratio` (> 100 для файлов > 1 МБ),
`unpacked_too_large` (> 4 × `max_import_bytes`), `manifest_missing|manifest_invalid|manifest_format|
format_version`, `file_missing`, `checksum_mismatch`, `not_text`, `unexpected_file`. Размер загрузки
≤ `max_import_bytes` (413). Архив никогда не распаковывается на диск.

После импорта статический граф пересчитывается анализатором; вклады других origin из архива переносятся,
если идентификатор проекта сохранён (иначе их id не совпадают).

### Миграции форматов
* v1 (legacy JSON `{name, files: {path: content}}`, также как `manifest.json` в zip) → v2,
  `template="legacy_v1"`, сообщение ревизии «Миграция формата v1 → v2».
* Прототип Base44 (`{files:[{id,name,path,content}], programs}`) — импортируются исходники;
  `programs` сохраняются как `.blockcode/legacy/base44_programs.json`; `template="legacy_base44"`,
  пометка в описании. Блоки и граф пересоздаются.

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
