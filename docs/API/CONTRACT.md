# BlockCode AI 2.0 — контракт API v2 (единый источник для backend и frontend)

Статус: утверждён ведущим инженером 2026-12-09. Изменения контракта фиксируются в `docs/DECISIONS`.

## 0. Общие правила
- Базовый путь: `/api/v2`. Совместимость с Increment 03: `GET /api/health`, `POST /api/analyze {code, filename?}`, `POST /api/execute {code, stdin?}` сохранены.
- Проверки состояния (публичные во всех режимах): `GET /api/health` и `GET /api/v2/health` — живость процесса (`{status: "ok", service, version, api_version, python, data_dir_writable}`, всегда 200, пока процесс отвечает); `GET /api/ready` и `GET /api/v2/ready` — готовность принимать запросы (OPE-005, развёртывание): 200 `{status: "ready", mode, version, checks: {data_dir: "ok", database: "ok", static?: "ok"}}` или 503 `{status: "not_ready", mode, version, checks: {<имя>: "ok" | "failed: <причина>"}}`. `database` — соединение SQLite открывается, схемы подсистем применены, запрос к `schema_meta` выполняется (без полного сканирования базы); `static` — только если задан `BLOCKCODE_STATIC_DIR`/`BLOCKCODE_SITE_DIR`: в каталоге есть `index.html`. Ответ 503 — исключение из формата ошибок: это отчёт о проверках для оркестратора, а не ошибка запроса.
- JSON на проводе — **snake_case** везде (frontend-типы повторяют проводной формат, без маппинга).
- Ошибки: HTTP-статус + `{"error": {"code": str, "message": str (рус.), "details": any, "request_id": str}}`. Класс `blockcode.errors.BCError` и наследники (`NotFound` 404, `Conflict` 409, `ValidationFailed` 422, `Forbidden` 403, `LimitExceeded` 413).
- Идентификаторы: `project_id` — slug `^[a-z0-9][a-z0-9_-]{0,63}$`; `revision` — целое, ревизия проекта, растёт при каждом зафиксированном изменении; `version` файла — `sha256:<16 hex>` (`blockcode.core.upg.file_version`). Операции/запуски — `run_…`, `cs_…`, `wf_…`, `req_…`.
- Хранилище: SQLite `$BLOCKCODE_DATA_DIR/blockcode.db` (по умолчанию `~/.blockcode`), подсистемы регистрируют DDL через `blockcode.storage.db.register_schema(name, ddl)`; транзакции — `with transaction() as conn:`.
- Ни один ответ API не содержит API-ключей. Логи не содержат ключей, промптов и исходного кода.
- Backend по умолчанию слушает только `127.0.0.1:8765`.
- Защита входа (`GuardMiddleware`, `app.py`): заголовок `Host` только из `BLOCKCODE_ALLOWED_HOSTS` (DNS rebinding) → иначе 403 `forbidden_host`; лимит тела (8 МиБ, импорт — 50 МиБ, в том числе chunked) → 413 `limit_exceeded`; изменяющие запросы (POST/PUT/PATCH/DELETE) с заголовком `Origin` принимаются только с того же хоста, из `BLOCKCODE_CORS_ORIGINS` или с локального адреса из `BLOCKCODE_ALLOWED_HOSTS` (любой порт) → иначе 403 `forbidden_origin` (CSRF: «простые» запросы с чужих страниц). Запросы без `Origin` (CLI, тесты) не затрагиваются.
- Статика (не часть API, `api/app.py::_mount_static`): сборка IDE (`BLOCKCODE_STATIC_DIR`) — по префиксу `BLOCKCODE_APP_BASE` (по умолчанию `/`, SPA-фолбэк на `index.html`); публичный сайт (`BLOCKCODE_SITE_DIR`) — по `BLOCKCODE_SITE_BASE` (по умолчанию `/site/`, без SPA-фолбэка, каталог без «/» → 308 на путь со «/»). Префиксы сопоставляются от длинного к короткому; `/api/*` статикой не обслуживается (404 в формате ошибок API).
- Каждый маршрутный модуль `blockcode/api/routes_<area>.py` экспортирует `router = APIRouter()` (префикс `/api/v2` добавляет `app.py`, он же подключает зависимость проверки владельца `accounts.access.enforce_ownership`).
- **Режимы (OPE-005, §9):** `BLOCKCODE_MODE=local` (по умолчанию) — один неявный пользователь `local`, вход не нужен, поведение rc.1. `BLOCKCODE_MODE=cloud` — все `/api/*`, кроме `GET /api/health`, `GET /api/v2/health`, `/api/ready`, `/api/v2/ready`, `GET /api/v2/system` и `/api/v2/auth/*`, требуют сессию: без неё 401 `auth_required` (в том числе legacy `POST /api/analyze`, `POST /api/execute`). Сессия — HttpOnly cookie `bc_session`; изменяющие запросы с сессией несут заголовок `X-CSRF-Token` со значением cookie `bc_csrf` → иначе 403 `csrf_failed`.
- **Изоляция (cloud и local):** проекты, AI-профили, журнал AI, состояние и назначения AI, настройки интерфейса принадлежат пользователю; всё, что принадлежит проекту, доступно только владельцу проекта. Чужой или несуществующий ресурс → 404 (`project_not_found`, `run_not_found`, `profile_not_found`, …), в облаке — до выполнения маршрута. Списки (`/projects`, `/ai/profiles`, `/ai/logs`, `/inbox`, `/settings`) содержат только данные текущего пользователя. Идентификаторы проектов глобально уникальны (slug), поэтому импорт или создание проекта с занятым чужим slug получает другой slug.
- **Квоты (только cloud):** число проектов, суммарный размер файлов проекта (403 `quota_exceeded`, `details.quota`: `projects` | `project_bytes`), размер файла (`BLOCKCODE_QUOTA_FILE_BYTES`, 422 как прежде), частота и одновременность запусков кода (429 `rate_limited`, `details.quota`: `runs_per_minute` | `concurrent_runs`, `details.retry_after`).

## 1. Проекты и файлы (`routes_projects.py`, пакет `blockcode/storage`)
| Метод и путь | Тело / параметры | Ответ |
|---|---|---|
| GET `/templates` | — | `Template[] {id, name, description, kind, files:int, demo: bool, name_en, description_en, blocks: bool, app_model: str\|null, workflows: str[]}` (id: `empty_python`, `python_calculator`, `algorithm`, `multi_file`, `architecture`, `ai_agent`, `agent_workflow`, `web_app`, `api_service`, `database_app`, `calc_engine`). OPE-005: `demo=true` — комплект демо-проектов (README.md в проекте); `app_model` — контрольная модель App Builder, `workflows` — файлы `.blockcode/workflows/*.json`; при `POST /projects` из такого шаблона модель и workflows загружаются в App Builder и Agent Studio |
| GET `/projects` | `?query=&sort=updated|name|created|opened` | `ProjectSummary[]` |
| POST `/projects` | `{name, template_id?, description?}` | `Project` |
| GET `/projects/{pid}` | — | `Project` |
| PATCH `/projects/{pid}` | `{name?, description?, version?, settings?, base_revision?}` | `Project` (409 при несовпадении `base_revision`) |
| POST `/projects/{pid}/duplicate` | `{name}` | `Project` |
| DELETE `/projects/{pid}` | `?confirm=<pid>` (обязателен) | `{deleted: true}` |
| POST `/projects/{pid}/open` | — | `Project` (отметка «недавние») |
| GET `/projects/{pid}/export` | — | `application/zip` (`<pid>.bcproj.zip`, format_version 2, без секретов; схема — [PROJECT_FORMAT.md](PROJECT_FORMAT.md)) |
| POST `/projects/import` | multipart `file` (`.bcproj.zip` v2/rc.1 или legacy `.json` v1) | `Project` или 422 `invalid_archive` с `details.problems[{code, message, path?}]` (проект не создаётся) |
| GET `/projects/{pid}/integrity` | — | `{ok, problems[], checked_files}` |
| GET `/projects/{pid}/revisions` | — | `Revision[] {revision, at, source, message, changeset_id?, files[]}` |
| POST `/projects/{pid}/restore` | `{revision}` | `Project` (восстановление = новая ревизия) |
| GET `/projects/{pid}/files` | — | `FileMeta[] {path, version, size, language, updated_at, origin}` |
| GET `/projects/{pid}/files/content` | `?path=` | `{path, content, version, language}` |
| PUT `/projects/{pid}/files/content` | `{path, content, base_version?, source?: "code"|"blocks"|"ai"|"app_builder"|"mobile"}` | `FileMeta` (409 `version_conflict`, `details.current_version`) |
| POST `/projects/{pid}/files/rename` | `{path, new_path}` | `FileMeta` |
| DELETE `/projects/{pid}/files` | `?path=` | `{deleted:true}` |
| GET `/projects/{pid}/files/history` | `?path=` | `Snapshot[] {id, path, version, at, source, size}` |
| GET `/projects/{pid}/files/history/{snapshot_id}` | — | `{path, content, version, at, source}` |

`Project = ProjectSummary + {settings: ProjectSettings, files: FileMeta[]}`;
`ProjectSummary = {id, name, description, version, template, created_at, updated_at, opened_at?, revision, file_count, demo: bool}`;
`ProjectSettings = {language: "ru"|"en", generation: {indent: 4, debounce_ms: 300}, analysis: {include: ["**/*.py"], exclude: []}, execution: {timeout_s, max_steps, max_events, max_output_chars, entry: "main.py"}, autosave: {enabled: true, interval_ms: 1500}}`.

Пути: относительные POSIX, без `..`, без абсолютных, ≤ 240 символов, без управляющих символов; размер файла ≤ 2 МБ. Нарушение — 422 `invalid_path`.

### Блоки
| GET `/projects/{pid}/blocks` | `?path=` | `BlockState {path, workspace (Blockly JSON|null), workspace_version:int, code_version?: str, generated_hash?: str, source_map: SourceMapEntry[], last_source: "blocks"|"code"|null}` |
| PUT `/projects/{pid}/blocks` | `BlockState` без path в теле + `?path=` | `BlockState` (409 если `workspace_version` устарел) |
| POST `/blocks/from-python` | `{code, path?}` | `{workspace, source_map, unsupported: [{line, end_line, construct, message}], coverage: {supported_statements, total_statements}}` |
| GET `/blocks/supported` | — | таблица поддерживаемых конструкций |

`SourceMapEntry = {block_id, line, end_line, upg_id?}`.

## 2. Анализ и UPG (`routes_analysis.py`)
| POST `/analyze` | `{files: {path: content}, project_id?}` | `AnalysisResult` (stateless) |
| POST `/projects/{pid}/analyze` | — | `AnalysisResult` + граф сохраняется как UPG проекта |
| GET `/projects/{pid}/graph` | — | `{graph: UPGGraph, stale: {path: "modified"|"deleted"|"not_analyzed"}, analyzed_revision}` |
| GET `/projects/{pid}/graph/outline` | `?path=` | символы файла |
| POST `/projects/{pid}/graph/edges/{edge_id}/review` | `{decision: "confirm"|"reject"}` | `UPGEdge` |
| GET `/projects/{pid}/graph/export` | — | JSON (attachment) |

UPG — `blockcode/core/upg.py` (схема `upg/1.1`). Вклады: `static_analysis` (анализатор), `blocks` (Block → MAPS_TO код), `execution` (EXECUTES/CALLS dynamic), `workflow` (Agent/Tool/Workflow), `app_builder` (UIComponent/APIEndpoint/DataModel + GENERATED_FROM). Поле `attrs.ai_inferred=true` + `confidence=inferred` — вывод AI; `attrs.review="rejected"` — отклонённая связь.
Виды связей на карте: `confirmed` (статический анализ или подтверждено ревью), `inferred` (эвристика анализатора),
`dynamic` (`dynamic=true`, origin `execution`), `ai` (`attrs.ai_inferred`; после ревью `confirm` — confidence
`confirmed`, источник AI сохраняется). Динамические связи хранят `attrs.file_versions` файлов своих концов и
удаляются при повторном анализе, если любой из этих файлов изменился (OPE-005). Нестатические узлы, привязанные
к удалённым файлам (например, блоки), удаляются при анализе.

## 3. Исполнение (`routes_exec.py`, `core/interpreter.py`, `core/sandbox.py`)
| POST `/execute` | `{files: {path: content}, entry, stdin?: str[], limits?}` | `RunResult` (stateless) |
| POST `/projects/{pid}/runs` | `{entry?, stdin?, limits?, label?}` | `RunResult` (mode `recorded`, сохраняется) |
| POST `/projects/{pid}/runs/stream` | то же | SSE: `event: start|event|stdout|control|end|error`, `data: JSON`; mode `live`. `control` = `{state: "paused"|"running", steps, file, line, events, paused_ms}` — подтверждение паузы/продолжения от исполнителя |
| POST `/runs/{run_id}/cancel` | — | `{cancelled: bool}` |
| POST `/projects/{pid}/runs/{run_id}/pause` | — | `RunControlState {run_id, state: "running"|"pausing"|"paused"|"resuming"|"finished", paused_ms}`; 409 `run_not_active`. Пауза наступает между шагами интерпретатора в изолированном процессе |
| POST `/projects/{pid}/runs/{run_id}/resume` | — | `RunControlState`; 409 `run_not_active` |
| GET `/projects/{pid}/runs/{run_id}/state` | — | `RunControlState` активного запуска; 409 `run_not_active` |
| GET `/projects/{pid}/runs` | — | `RunSummary[]` |
| GET `/projects/{pid}/runs/{run_id}` | — | `RunResult` |
| GET `/projects/{pid}/runs/{run_id}/export` | — | JSON трассы (attachment) |

`RunResult = {run_id, project_id?, mode: "live"|"recorded", status: "ok"|"error"|"unsupported"|"syntax_error"|"timeout"|"limit"|"cancelled", entry, stdout, error?: {type, message, file, line, traceback: [{file, line, func}]}, events: ExecEvent[], events_truncated: bool, steps, duration_ms, unsupported: [{file, line, construct, message}], file_versions: {path: version}, revision?, calls: [[caller_qualname, callee_qualname, count]], final_vars: {name: repr}, limits, started_at, paused_ms: float, pauses: int}`.
Пауза: время паузы не входит в `timeout_s` и `duration_ms`, но суммарно ограничено `limits.max_pause_s`
(по умолчанию 120 с, максимум для клиента 600 с); превышение → `status: "timeout"`, `error.type: "PauseLimit"`.
`ExecEvent = {seq, kind: "start"|"line"|"call"|"return"|"assign"|"branch"|"loop"|"stdout"|"exception"|"except"|"end", file, line, func, stack: str[], vars: {name: repr}, text?: str, t_ms: float}`.

## 4. AI (`routes_ai.py`, пакет `blockcode/ai`)
Модели данных — по `docs/DESIGN/handoff/AI_CONNECTION_SPEC.md §12`, в snake_case:
`AiProfile {id, name, provider: "openrouter"|"mistral"|"openai"|"openai_compatible"|"ollama"|"custom", kind: "local"|"custom_server"|"external", base_url, key_storage: "session"|"server_secret"|"browser_encrypted", key_ref?: str, has_key: bool, default_model, language: "ui"|"ru"|"en", params: {temperature, top_p, max_tokens, timeout_sec, retries, parallel, stream, context_limit}, custom?: {request_format: "openai_chat", auth_header?, headers?}, status: ConnStatus, last_checked_at?, latency_ms?}`.
`ConnStatus = "unconfigured"|"connecting"|"ok"|"invalid_key"|"unreachable"|"model_unavailable"|"rate_limited"|"network_error"|"timeout"|"provider_error"|"disabled"`.

| GET `/ai/providers` | — | `ProviderInfo[] {provider, title, default_base_url, kind, key_required, models_endpoint, docs_url}` |
| GET `/ai/status` | — | `{enabled, active_profile_id?, profile?, status}` |
| POST `/ai/enable`, POST `/ai/disable` | — | статус |
| GET/POST `/ai/profiles` | `AiProfileInput` | `AiProfile[]` / `AiProfile` |
| PUT/DELETE `/ai/profiles/{id}` | `AiProfileInput` | `AiProfile` / `{deleted}` (удаляет и секрет) |
| POST `/ai/profiles/{id}/duplicate`, POST `/ai/profiles/{id}/activate` | — | `AiProfile` |
| PUT `/ai/profiles/{id}/key` | `{api_key, storage: "session"|"server_secret"}` | `AiProfile` (ключ не возвращается) |
| DELETE `/ai/profiles/{id}/key` | — | `AiProfile` |
| GET `/ai/profiles/export` | — | JSON профилей без ключей и key_ref |
| GET `/ai/profiles/{id}/models` | `?refresh=1` | `{models: ModelInfo[], state: "ok"|"partial", fetched_at, cached: bool}` |
| POST `/ai/profiles/{id}/test` | `{model?, include_generation: bool}` | `{status, stages: [{id: "reachability"|"auth"|"model"|"generation", status: "ok"|"failed"|"skipped", latency_ms?, detail?}], latency_ms}` |
| GET/PUT `/ai/assignments` | `FeatureAssignment[]` | то же |
| GET `/ai/logs` | — | `ConnectionLogEntry[]` |
| POST `/ai/estimate` | `{profile_id?, model?, input_tokens, max_tokens}` | `{input_tokens, max_tokens, cost_usd?: float, note}` |
| GET/PUT `/projects/{pid}/ai-policy` | `ProjectAiPolicy {profile_id?, fallback_chain: str[], fallback: "deny"|"ask"|"allow", never_send: str[], external_consent_given: bool, require_review: true}` | то же |
| POST `/projects/{pid}/ai/context-preview` | `ChatRequest` | `{profile, model, kind, destination, items: [{type, ref, tokens}], excluded: [{ref, reason}], input_tokens, cost}` |
| POST `/projects/{pid}/ai/chat` | `ChatRequest {feature, messages: [{role, content}], context: {files?: str[], selection?: {path, start_line, end_line}, entity_id?, include_graph?, include_diagnostics?, run_id?}, fallback_consent?: profile_id}` | SSE: `meta {request_id, profile, model, kind}`, `delta {text}`, `fallback_required {...}`, `consent_required {...}`, `done {text, usage?, proposals: [{path, content}]}`, `error {status, message}`. `request_id`, занятый активным запросом, → 409 `request_id_in_use` |
| POST `/ai/requests/{request_id}/cancel` | — | `{cancelled}` |

`ModelInfo {id, name?, context_length?, capabilities: str[], pricing?: {in_per_1m, out_per_1m}, installed?, description?}`.
`FeatureId = assistant_chat|changeset_review|blocks_explain|map_questions|agents_llm|app_generation|project_summaries`; `FeatureAssignment {feature, profile_id, model?, params_override?}`.
Стоимость: `(input_tokens·in_per_1m + max_tokens·out_per_1m)/1e6`; без цены — `cost_usd=null`, `note="оценка недоступна"`; локальное — `note="без оплаты провайдеру"`.
Сетевая политика (SSRF): только http/https, без перенаправлений; loopback разрешён лишь для kind=`local`; частные сети — только при `BLOCKCODE_ALLOW_PRIVATE_AI=1`; link-local/metadata (169.254.0.0/16, fd00:ec2::254) запрещены всегда. В режиме cloud loopback и частные сети запрещены для любых профилей (это сеть облачного сервера, а не компьютер пользователя); `BLOCKCODE_ALLOW_LOOPBACK_AI`, `BLOCKCODE_ALLOW_PRIVATE_AI`, `BLOCKCODE_ENABLE_TEST_PROVIDER` игнорируются (перечислены в `GET /system` → `ignored_settings`).

### Changesets (все AI-изменения)
| POST `/projects/{pid}/changesets` | `{title, explanation?, origin: {kind: "ai"|"user"|"app_builder", model?, profile_id?}, files: [{path, base_version?: str|null, new_content: str|null}]}` | `Changeset` |
| GET `/projects/{pid}/changesets`, GET `/projects/{pid}/changesets/{cid}` | — | `Changeset[]` / `Changeset` |
| POST `/projects/{pid}/changesets/{cid}/apply` | `{hunk_ids?: str[]}` (нет = все) | `Changeset` (атомарно; 409 `revision_conflict` если файл изменился после base_version) |
| POST `/projects/{pid}/changesets/{cid}/reject` | — | `Changeset` |
| POST `/projects/{pid}/changesets/{cid}/revert` | — | `Changeset` (атомарный откат применённого) |
`Changeset {id, title, explanation, origin, status: "pending"|"applied"|"partially_applied"|"rejected"|"reverted"|"conflict", created_at, applied_at?, files: [{path, base_version, old_content, new_content, status: "added"|"modified"|"deleted"}], hunks: [{id, path, old_start, old_lines, new_start, new_lines, header, lines: str[], accepted?: bool}], revision_before?, revision_after?}`.

## 5. Workflows (`routes_workflows.py`, пакет `blockcode/workflows`)
| GET `/workflows/node-types` | — | `NodeType[] {type, title, category, inputs: [{name, type}], outputs: [{name, type}], config_schema, requires: [...]}` |
| GET/POST `/projects/{pid}/workflows` | `Workflow` | `Workflow[]` / `Workflow` |
| GET/PUT/DELETE `/projects/{pid}/workflows/{wid}` | | |
| POST `/projects/{pid}/workflows/{wid}/validate` | — | `{ok, issues: [{level, code, message, node_id?, edge_id?}]}` |
| POST `/projects/{pid}/workflows/{wid}/runs` | `{input: any}` | `WorkflowRun` |
| GET `/projects/{pid}/workflows/{wid}/runs` | — | `WorkflowRun[]` |
| POST `/workflow-runs/{rid}/approve` | `{approved: bool, comment?}` | `WorkflowRun` |
| POST `/workflow-runs/{rid}/cancel` | — | `WorkflowRun` |
| POST `/projects/{pid}/workflows/import` / GET `/projects/{pid}/workflows/{wid}/export` | JSON | |
`Workflow {id, name, description, version, nodes: [{id, type, title?, config: {}, position: {x, y}}], edges: [{id, source, source_port, target, target_port}], permissions: {tools: str[], api_hosts: str[], allow_llm: bool, allow_restricted_code: bool}, limits: {max_steps, timeout_s, max_llm_calls}}`.
`WorkflowRun {id, workflow_id, status: "running"|"ok"|"error"|"cancelled"|"awaiting_approval"|"blocked", input, output?, node_states: {node_id: {status: "pending"|"running"|"ok"|"error"|"skipped"|"waiting"|"blocked", started_ms?, ended_ms?, output?, error?}}, log: [{t_ms, node_id, level, message}], started_at, finished_at?}`.

## 6. App Builder (`routes_app.py`, пакет `blockcode/appbuilder`)
| GET/PUT `/projects/{pid}/app` | `AppModel` | `AppModel` |
| POST `/projects/{pid}/app/validate` | — | `{ok, issues[]}` |
| POST `/projects/{pid}/app/generate` | — | `{files: [{path, content, language}], diagnostics[]}` (не записывает) |
| GET `/projects/{pid}/app/openapi` | — | OpenAPI 3.1 JSON |
| GET `/projects/{pid}/app/preview` | `?page=` | `{html}` — для `<iframe sandbox="allow-scripts" srcdoc>` |
| POST `/projects/{pid}/app/export/check` | — | `{ok, checks: [{id, status, message}]}` |
| POST `/projects/{pid}/app/export` | — | `application/zip` |
| POST `/projects/{pid}/app/write` | — | `Changeset` (origin `app_builder`, генерированные файлы в `app/`) |
LogicSpec — `{steps: [{op, ...}]}`, операции: `validate_non_empty`, `validate_max_length`, `validate_range`, `validate_pattern` (OPE-005), `arith_eval`, `insert`, `list`, `get`, `delete`, `db_health`, `return`, `return_expression` (`appbuilder/logic.py`). Маршрут CRUD `update` с методом PATCH принимает частичное тело `{Entity}Update` (все поля необязательны, `null` для обязательных полей → 422), PUT — полное тело `{Entity}Create`.
`AppModel {version: 1, name, ui: {pages: [{id, name, route, root: UiNode}]}, backend: {services: [{id, name, functions: [{id, name, params: [{name, type}], returns, logic: LogicSpec, description}]}]}, api: {routes: [{id, method, path, summary, params: [{name, location: "path"|"query", type, required}], request_model?, response_model?, errors: [{status, description}], handler: {kind: "crud"|"service", entity?, op?, service_id?, function_id?}}]}, db: {entities: [{id, name, table, fields: [{name, type: "uuid"|"int"|"float"|"text"|"bool"|"datetime", primary_key, nullable, unique, default?, foreign_key?: {entity, field}}]}]}}`.
`UiNode {id, type: Container|Text|Heading|Button|Input|Textarea|Select|Checkbox|Image|Card|Table|Form|Navigation, props: {}, style: {}, events: {on_click?: {action: "call_api"|"navigate"|"set_text", route_id?, target?}}, responsive?: {}, children: UiNode[]}`.

## 7. Настройки и прочее (`routes_settings.py`)
Настройки — пользовательские (таблица `user_settings`; данные rc.1 из `global_settings` перенесены пользователю `local`). «Входящие» — только по проектам текущего пользователя.
| GET/PUT `/settings` | `GlobalSettings {theme: "dark"|"light"|"system", language: "ru"|"en", density: "compact"|"standard"|"comfortable", editor: {font_size, tab_size, word_wrap, minimap}, keymap: {}, layout: {}, privacy: {telemetry: false}, onboarding_done: bool}` |
| GET `/inbox` | — | `InboxItem[] {id, kind: "approval"|"run_failed"|"changeset", project_id, title, at, ref}` |

## 8. Внутренние Python-интерфейсы между подсистемами
Владельцы модулей обязаны предоставить эти функции с указанными сигнатурами (остальное — на их усмотрение).

`blockcode.storage.projects` (хранилище):
- `get_project(pid: str) -> dict` (как `Project`, 404 `NotFound`), `project_exists(pid) -> bool`
- `read_all_files(pid: str) -> dict[str, str]` — все текстовые файлы проекта
- `read_file(pid, path) -> tuple[str, str]` — `(content, version)`
- `write_files(pid, changes: list[tuple[path, content|None]], *, source: str, message: str, changeset_id: str|None = None, base_versions: dict[str, str|None] | None = None) -> int` — атомарно, возвращает новую ревизию; 409 `Conflict(code="revision_conflict")` при несовпадении базовых версий
- `current_revision(pid) -> int`, `file_versions(pid) -> dict[str, str]`
- `get_project_settings(pid) -> dict`
- `get_graph(pid) -> UPGGraph | None`, `save_graph(pid, graph: UPGGraph) -> None`, `merge_graph_contribution(pid, contribution: UPGGraph, origin: Origin) -> UPGGraph`

`blockcode.core.sandbox` (исполнение):
- `run_isolated(files: dict[str, str], entry: str, *, stdin: list[str] | None = None, limits: Limits | None = None, on_event: Callable[[dict], None] | None = None, cancel: threading.Event | None = None) -> RunResult` — исполнение в отдельном процессе с лимитами; без сети, без записи на диск.
- `Limits` (pydantic): `timeout_s=5, max_steps=200_000, max_events=5000, max_output_chars=65536, max_depth=64, max_collection=100_000, memory_mb=512, max_pause_s=120`.
- Дополнительно `run_isolated(..., control: RunControl | None = None, on_control: Callable[[dict], None] | None = None)` — пауза/продолжение (`RunControl.pause()`, `.resume()`, `.state`).

`blockcode.ai.gateway` (AI):
- `async def generate(messages: list[dict], *, feature: str, profile_id: str | None = None, model: str | None = None, project_id: str | None = None, max_tokens: int | None = None) -> GenerationResult {text, model, profile_id, usage}` — бросает `AiUnavailable(status: ConnStatus, message)` если AI выключен/не настроен/ошибка; никогда не имитирует ответ.
- `def ai_available(feature: str) -> bool`.

`blockcode.core.analyzer` и `blockcode.core.upg` — уже реализованы (см. модули).

`blockcode.accounts` (пользователи, OPE-005):
- `current_user_id() -> str` — пользователь текущей операции (local — `"local"`; cloud без контекста — `NoUserContext`). Хранилища фильтруют по нему пользовательские данные.
- `acting_as(user_id)` — контекстный менеджер (CLI, тесты); `context.spawn_context(fn)` — обёртка для `threading.Thread`, чтобы поток работал от имени пользователя запроса.
- `access.check_access(path_params)` / `access.RESOLVERS` — проверка владельца по параметрам пути; новый параметр пути маршрута должен быть добавлен в таблицу (иначе падает `test_every_route_param_is_covered`).
- `quotas.run_slot()` — слот запуска кода (частота и одновременность; в local не ограничивает).

## 9. Режим, вход и учётные записи (`routes_auth.py`, пакет `blockcode/accounts`)
| Метод и путь | Тело / параметры | Ответ |
|---|---|---|
| GET `/system` | — (публичный) | `SystemInfo {mode: "local"|"cloud", version, auth_required, user: AccountUser|null, features: {accounts, registration, password_reset_email, password_reset_admin, email_verification: false, test_provider, ai_loopback, ai_private_networks}, quotas: {projects, project_bytes, file_bytes, runs_per_minute, concurrent_runs}|null, ignored_settings: str[]}` |
| GET `/auth/session` | — (публичный) | `{mode, authenticated, user: AccountUser|null, session_id|null}` (local: `authenticated=true`, `user=null`) |
| POST `/auth/register` | `{email, password, name}` | 201 `{user}` + cookie `bc_session`, `bc_csrf`. Ошибки: 403 `cloud_only` / `registration_closed`, 409 `email_taken`, 422 `invalid_email` / `weak_password` / `invalid_name`, 429 `rate_limited` |
| POST `/auth/login` | `{email, password}` | `{user}` + новые cookie (всегда новая сессия; сессия из прежней cookie отзывается). 401 `invalid_credentials` (одинаково для неизвестного email и неверного пароля), 429 `rate_limited` (`details.retry_after`) |
| POST `/auth/logout` | — (с сессией нужен `X-CSRF-Token`) | `{logged_out: true}`, сессия отозвана, cookie очищены |
| POST `/auth/password-reset/request` | `{email}` | `{requested: true}` (одинаково для любого email; письмо отправляется в фоне, ошибка доставки только журналируется) — только при настроенном SMTP; без него 503 `email_unavailable`; 429 `rate_limited` |
| POST `/auth/password-reset/confirm` | `{token, new_password}` | `{reset: true}`; все сессии пользователя отзываются. 422 `invalid_reset_token` / `weak_password` |
| GET `/account` | — | `AccountUser` |
| PATCH `/account` | `{name}` | `AccountUser` |
| POST `/account/password` | `{current_password, new_password}` | `{changed: true, revoked_sessions: int}` (прочие сессии отзываются). 403 `invalid_password`, 429 `rate_limited` (неверный текущий пароль — не более `BLOCKCODE_LOGIN_MAX_PER_ACCOUNT` за окно) |
| GET `/account/sessions` | — | `AccountSession[] {id, created_at, last_seen_at, expires_at, user_agent, ip, current}` |
| DELETE `/account/sessions/{session_id}` | — | `{revoked: true, current: bool}`; чужая/неизвестная — 404 `session_not_found` |
| GET `/account/export` | — | `application/zip`: `account.json`, `settings.json`, `ai_profiles.json` (без ключей и `key_ref`), `projects/<pid>.bcproj.zip` |
| POST `/account/delete` | `{password}` | `{deleted: true}` — пользователь и все его данные удаляются в одной транзакции; 403 `invalid_password`, 429 `rate_limited` (тот же лимит проверок пароля) |

`AccountUser = {id, email, name, created_at, password_changed_at}`. Маршруты `/account*`, `/auth/register|login|password-reset/*` в режиме local → 403 `cloud_only`.
Сессия: срок бездействия `BLOCKCODE_SESSION_IDLE_HOURS` (168) со скользящим продлением, абсолютный срок `BLOCKCODE_SESSION_ABSOLUTE_DAYS` (30). Cookie: `HttpOnly` (`bc_session`), `SameSite=Lax`, `Path=/`, `Secure` — по `BLOCKCODE_COOKIE_SECURE` (`auto` — при https).
Администрирование без HTTP: `python -m blockcode.admin create-user | reset-password | list-users | assign-local-data | backup | verify-backup | restore` (см. SECURITY.md).
