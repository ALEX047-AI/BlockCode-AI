# Формат проекта `.bcproj.zip` — format_version 2

Источник истины — `backend/blockcode/storage/archive.py` (`FORMAT = "blockcode.project"`, `FORMAT_VERSION = 2`).
Проверки — `backend/tests/test_project_format.py` и `backend/tests/test_import_export.py`.

API: `GET /api/v2/projects/{pid}/export` → `application/zip` (`<pid>.bcproj.zip`);
`POST /api/v2/projects/import` (multipart `file`, `application/zip` или legacy JSON) → `Project` или
422 `invalid_archive` с `details.problems[{code, message, path?}]`.

## 1. Версии формата

| Версия | Где возникала | Импорт |
|---|---|---|
| 1 | legacy JSON `{name, files: {path: content}}`, также `manifest.json` с `format_version: 1` | миграция: исходники, `template = "legacy_v1"`, новая ревизия «Импорт проекта (Миграция формата v1 → v2)»; блоки и граф пересоздаются |
| 2 без `sections` | архивы 2.0.0-rc.1: `manifest.json` с `blocks`, `graph`, `settings` внутри | исходники, блоки, настройки; граф пересчитывается; истории нет; ревизия «Импорт проекта (архив 2.0.0-rc.1)» |
| **2 с `sections`** | текущий экспорт (OPE-005) | полный перенос всех разделов (ниже) |
| прототип Base44 | `{files: [{id, name, path, content}], programs}` | исходники, `programs` → `.blockcode/legacy/base44_programs.json`, `template = "legacy_base44"` |

Другая `format_version` → `format_version`. Отсутствие `format` при наличии `files/` → `manifest_format`.

## 2. Состав архива

```
manifest.json
files/<path>                 исходные файлы проекта (UTF-8), пути как в проекте
data/settings.json           ProjectSettings
data/blocks.json             BlockState[] — Blockly workspace и Source Mapping на файл
data/block_history.json      [{path, workspace_version, state: BlockState, reason, saved_at}] — от новых к старым
data/graph.json              UPGGraph (upg/1.1) или null — все вклады, решения ревью связей
data/ai_policy.json          ProjectAiPolicy или null (без ключей; профили — только идентификаторы)
data/workflows.json          Workflow[] — workflows и конфигурации агентов Agent Studio
data/workflow_memory.json    [{workflow_id, key, value}] — память workflow
data/workflow_runs.json      WorkflowRun[] — завершённые запуски (см. §5)
data/app_model.json          AppModel или null — UI/Backend/API/Database App Builder
data/revisions.json          [{revision, at, source, message, changeset_id, changes}] — журнал ревизий
data/snapshots.json          [{path, revision, content|null, version, size, source, at}] — снимки файлов
data/runs.json               [{label, created_at, result: RunResult}] — история Live Execution (см. §5)
```

Все двенадцать разделов присутствуют в каждом экспорте (пустой раздел — `[]` или `null`). JSON разделов —
UTF-8, ключи отсортированы. Никакие другие записи не допускаются (`unexpected_file`).

## 3. `manifest.json`

```json
{
  "format": "blockcode.project",
  "format_version": 2,
  "exported_at": "2026-12-11T10:00:00.000+00:00",
  "app_version": "2.0.0rc1",
  "project": {"id", "name", "description", "version", "template", "created_at", "updated_at", "revision", "demo"},
  "files": [{"path", "sha256": "<64 hex байтов файла>", "size", "version": "sha256:<16 hex>", "ai_lines": [[a, b]]}],
  "sections": {"<name>": {"path": "data/<name>.json", "sha256": "<64 hex>", "size", "count"}},
  "history": {
    "revisions_from": 1, "revisions_to": 7, "complete": true,
    "runs_included": 3, "runs_omitted": 0,
    "workflow_runs_included": 1, "workflow_runs_omitted": 0, "block_history_omitted": 0,
    "rules": {"snapshot_budget_bytes", "runs_max", "runs_budget_bytes", "workflow_runs_max_per_workflow",
              "workflow_runs_budget_bytes", "block_history_budget_bytes"}
  },
  "excluded": [{"path", "reason": "secret_path|secret_content|excluded_file", "revision"?, "kind"?: "snapshot"}],
  "redactions": [{"section", "pointer", "reason": "secret_field|secret_content"}]
}
```

Хеш есть у каждой записи архива, кроме самого манифеста. Импорт сверяет `sha256` файлов и разделов
(`checksum_mismatch`).

## 4. Секреты

Не экспортируются никогда:
- файлы `.env*`, `*.key`, `*.pem`, `*.p12`, `*.pfx`, `id_rsa*`, каталоги `secret/`, `secrets/` и файлы, содержимое
  которых похоже на ключ (`sk-…`, `api_key|secret_key|access_token = "…"`, `BEGIN … PRIVATE KEY`) — вместе со
  всей их историей (`excluded`, без содержимого);
- снимки истории с такими признаками (`excluded` с `kind: "snapshot"`);
- в JSON-разделах — значения полей `api_key`, `apikey`, `key_ref`, `secret_ref`, `secret`, `client_secret`,
  `password`, `passwd`, `token`, `access_token`, `refresh_token`, `authorization`, `private_key`, `secret_key`
  (поле удаляется) и подстроки, похожие на ключ (`[REDACTED]`); каждое удаление записывается в `redactions`.

AI-профили (адреса, ключи, `key_ref`) в архив не входят: это объекты установки, а не проекта. AI-политика
проекта переносится; при импорте ссылки на профили, которых нет на этой установке, отбрасываются.

## 5. Правило истории (ограничение размера)

| Данные | Правило |
|---|---|
| Ревизии и снимки | Все, если суммарное содержимое снимков ≤ 24 МиБ (`SNAPSHOT_BUDGET`). Иначе отбрасываются старые ревизии: сохраняются ревизии `≥ R_min`, все их снимки и для каждого пути последний снимок до `R_min` (база). Состояние файлов на любой сохранённой ревизии восстанавливается точно. `history.complete=false`, `history.revisions_from=R_min` |
| Запуски Live Execution | Последние 50 (`EXPORT_RUNS_MAX`), не более 16 МиБ JSON (`RUNS_BUDGET`): запуск, не помещающийся целиком, пропускается (не обрезается) |
| Запуски workflow | Только завершённые (`ok`, `error`, `cancelled`, `blocked`); до 20 последних на workflow, не более 8 МиБ. Запуски в состоянии `running`/`awaiting_approval` не переносятся: их нельзя продолжить на другой установке |
| История блоков | Все записи (сервер хранит до 50 на файл), не более 8 МиБ |

Changesets (предложения AI на ревью) в архив не входят: это рабочее состояние ревью на установке. Ревизии
сохраняют `changeset_id` как ссылку.

## 6. Импорт

1. Проверки до записи в БД (любая → 422 `invalid_archive`, ничего не создаётся):

| code | Что |
|---|---|
| `bad_zip`, `bad_entry` | повреждённый или обрезанный архив |
| `too_many_files` | записей больше `max_import_files + 13` или файлов больше `max_import_files` (2000) |
| `symlink` | символическая ссылка |
| `invalid_path` | абсолютный путь, `..`, `\`, буква диска, управляющие символы (zip-slip) |
| `duplicate_entry` | одна запись дважды |
| `encrypted` | зашифрованная запись |
| `file_too_large` | файл > 2 МиБ (по заголовку и по фактически прочитанным байтам) |
| `json_too_large` | `manifest.json` > 32 МиБ, раздел > 48 МиБ |
| `compression_ratio` | коэффициент сжатия > 100 для записи > 1 МиБ (zip-бомба) |
| `unpacked_too_large` | сумма распакованных размеров > 4 × `max_import_bytes` (200 МиБ); сам архив ≤ 50 МиБ (413) |
| `manifest_missing`, `manifest_invalid`, `manifest_format`, `format_version` | манифест |
| `unknown_section`, `section_invalid` | неизвестный раздел, не JSON, вложенность > 200, нарушение схемы, ссылки на отсутствующие файлы/workflow |
| `file_missing`, `checksum_mismatch`, `not_text`, `unexpected_file` | содержимое не соответствует манифесту |
| `history_inconsistent` | повторяющиеся ревизии; файлы проекта не совпадают с состоянием последней ревизии по снимкам |

2. Запись — **одна транзакция** (`storage.db.transaction`): проект (через `storage.projects.insert_project`),
   файлы, журнал ревизий и снимки (как есть, без новой ревизии), блоки и их история, workflows, память,
   запуски, модель App Builder, AI-политика, граф. Любая ошибка — откат, проекта нет.
3. Идентификатор проекта сохраняется, если свободен; иначе выбирается новый (`<id>-2`). Тогда в графе и в
   Source Mapping идентификаторы узлов `kind:<old>:…` заменяются на `kind:<new>:…`, а id рёбер пересчитываются.
   Конфликтующие `run_id` запусков получают новые id.
4. Статический граф пересчитывается анализатором (он детерминирован); переносятся решения ревью связей
   (по виду, концам и строке) и вклады `blocks`, `execution`, `workflow`, `app_builder`, `project`.

## 7. Эквивалентность

Экспорт → импорт → экспорт даёт эквивалентные разделы: совпадают все сущности, кроме идентификаторов
проекта/запусков и отметок времени (`test_full_round_trip_same_id`, `test_full_round_trip_new_id_remaps_graph`).
