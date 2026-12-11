# AI & Agent Studio и App Builder — устройство

Документ описывает, как устроены две подсистемы этапа OPE-003: визуальные AI-workflows (Agent Studio) и
генератор приложений (App Builder). Источники — код `backend/blockcode/workflows/`, `backend/blockcode/appbuilder/`,
`frontend/src/studios/agents/`, `frontend/src/studios/app/` и контракт [docs/API/CONTRACT.md](../API/CONTRACT.md) §5–6.

# Часть 1. AI & Agent Studio

## 1.1. Модель

`workflows/model.py`:

| Модель | Поля |
|---|---|
| `Workflow` | `id` (`wf_…`), `name`, `description`, `version`, `nodes[]` (до 500), `edges[]` (до 2000), `permissions`, `limits` |
| `WorkflowNode` | `id`, `type`, `title`, `config`, `position` |
| `WorkflowEdge` | `id`, `source`, `source_port`, `target`, `target_port` |
| `Permissions` | `tools[]`, `api_hosts[]`, `allow_llm`, `allow_restricted_code`, `allow_http_localhost` (расширение контракта) |
| `Limits` | `max_steps` (по умолч. 100, до 10 000), `timeout_s` (30, до 600), `max_llm_calls` (5, до 100) |
| `WorkflowRun` | `id` (`wfr_…`), `status` (`running, ok, error, cancelled, awaiting_approval, blocked`), `input`, `output`, `node_states{}`, `log[]`, `steps`, `llm_calls`, `blocked_reason`, `awaiting_node` |

Типы портов: `text`, `json`, `bool`, `any`. Порты совместимы, если типы совпадают или один из них — `any`.

Хранение (SQLite, `register_schema`): `wf_workflows`, `wf_runs`, `wf_memory`.

## 1.2. Узлы (14 типов, `workflows/nodes.py`)

| Тип | Входы → выходы | Что делает | Требует разрешения |
|---|---|---|---|
| Trigger | — → out | точка входа, передаёт вход запуска | — |
| Input | in → out | именованная переменная с приведением типа, `required`, `default` | — |
| Prompt | in → out:text | шаблон `{{input}}`, `{{переменная}}` | — |
| LLM | in:text → out:text | генерация через AI Gateway (функция `agents_llm`) | `allow_llm` |
| Tool | in → out | инструмент из белого списка: `python_analyze`, `text_stats`, `json_extract`, `regex_find`, `calc_evaluate` | `permissions.tools` |
| Memory | in → out | key-value: `get/set/append`; область `run` или `workflow` (персистентно) | — |
| Condition | in → true/false | `equals, not_equals, contains, gt, lt, gte, lte, truthy, is_empty, matches` | — |
| Router | in → порт-ключ / default | маршрутизация по значению; порты создаются по `routes` | — |
| Transform | in → out | цепочка `upper, lower, trim, json_parse, json_stringify, template, split, join, length` | — |
| Structured Output | in → out:json | разбор JSON (в том числе из блока ```json) и проверка схемы | — |
| API Request | in → out:json | HTTPS к хостам из `api_hosts`; ответ до 256 КБ, тайм-аут до 30 с, без редиректов | `api_hosts` |
| Restricted Code | in → out | Python в песочнице Execution Engine: вход в `INPUT`, результат — последняя строка stdout | `allow_restricted_code` |
| Human Approval | in → approved/rejected | пауза до решения пользователя | — |
| Output | in → — | результат запуска | — |

## 1.3. Валидация (`workflows/validate.py`)

Проверки выполняются и на лету (`POST /api/v2/workflows/validate` — без сохранения), и для сохранённого
workflow. Коды проблем: `duplicate_id`, `unknown_type`, `dangling_edge`, `unknown_port`, `port_type_mismatch`,
`trigger_count` (нужен ровно один Trigger), `no_output`, `cycle` (поиск циклов `find_cycles`),
`trigger_has_input`, `unreachable` (узел недостижим из Trigger), `missing_config`, `invalid_config`
(проверка по `config_schema` узла), `permission_denied`, `dynamic_host` (предупреждение: хост в URL зависит от
данных). Если есть ошибки, запуск невозможен.

URL узла API Request (`check_api_url`): только `https`; `http` — только для `localhost/127.0.0.1/::1` при
`allow_http_localhost`; учётные данные в URL запрещены; хост должен быть в `permissions.api_hosts`.

## 1.4. Исполнитель (`workflows/engine.py`)

- Порядок — топологический, **параллелизм 1**. Узел выполняется, если активно хотя бы одно входящее ребро.
  Иначе узел получает статус `skipped`: так работают неактивные ветки Condition, Router и Human Approval.
- Лимиты: `max_steps` — число выполненных узлов; `timeout_s` — активное время без ожидания подтверждения;
  `max_llm_calls`. При превышении запуск получает `error` с указанием лимита (тесты `test_max_steps_limit`,
  `test_timeout_limit`, `test_max_llm_calls_limit`).
- Отмена (`POST /workflow-runs/{id}/cancel`) проверяется между узлами и внутри песочницы (`threading.Event`).
- Состояние запуска и контекст (значения портов, переменные, run-память) сохраняются в SQLite. Поэтому
  ожидание Human Approval переживает перезапуск backend. Решение — `POST /workflow-runs/{id}/approve`.
- **Никаких имитаций.** Если AI не подключён или выключен для `agents_llm`, узел LLM и весь запуск получают статус
  `blocked` с причиной (`test_llm_blocked_without_ai`). То же при недоступной песочнице. Ошибка узла
  останавливает запуск (`test_node_error_stops_run`).
- Запуск идёт в фоновом потоке. Клиент опрашивает `GET /workflow-runs/{id}`: состояния узлов, журнал,
  входы и выходы.

## 1.5. Разрешения и безопасность

- Внешние действия возможны только через узлы, явно разрешённые в `permissions`: LLM, Tool из списка,
  API Request к перечисленным хостам, Restricted Code. Системных команд и файловой системы нет.
- LLM идёт только через AI Gateway: применяются профиль, назначение `agents_llm`, политика проекта,
  согласие на внешнюю передачу и резервные провайдеры.
- Restricted Code исполняется в отдельном процессе с лимитами (см. [EXECUTION_ENGINE.md](EXECUTION_ENGINE.md)).
- Узел API Request, кроме списка `api_hosts`, проходит сетевую политику AI Gateway (`ai/netpolicy.check_url`,
  OPE-005): имя хоста разрешается через DNS, каждый IP проверяется — частные сети (без
  `BLOCKCODE_ALLOW_PRIVATE_AI=1`), link-local и метаданные облака запрещены, loopback — только при
  `allow_http_localhost`. Остаётся общее ограничение netpolicy: подмена DNS между проверкой и соединением.
- Общего лимита на число одновременных запусков разных workflows нет (внутри запуска параллелизм равен 1).

## 1.6. Демонстрационные workflows (`workflows/demos.py`, `POST /projects/{pid}/workflows/demos`)

Code Explanation Agent, Structured Text Analysis (полностью работает без AI: e2e full-scenario), Code Review
Workflow, Test Case Generator и `calc_assistant` (14 узлов — по одному каждого типа, по DEMO_DATA).

## 1.7. Frontend (`frontend/src/studios/agents/`)

Палитра (`Palette.tsx`), холст React Flow с узлами (`AgentNode.tsx`), инспектор с формой конфигурации и выбором
модели (`Inspector.tsx`), панель запуска с журналом, входами и выходами, повтором и отменой (`RunPanel.tsx`).
Также: подсветка некорректных связей, история запусков, импорт и экспорт JSON
(`/workflows/import`, `/workflows/{id}/export`), вклад в UPG (`workflows/upg_contrib.py`: Agent, Tool,
Workflow). В мобильной оболочке workflow редактируется списком шагов (`mobile/screens/Workflows.tsx`).

## 1.8. Проверено

`backend/tests/test_workflows.py`, `test_workflows_api.py`; `frontend/src/studios/agents/agents.test.tsx`;
e2e `studios-agents-app.mjs`, `full-scenario.mjs`; BC-TC-044…048, 099 — PASS (QA_REPORT).

## 1.9. Известные несоответствия

- Исправлено в OPE-005 (TD-6): файл `.blockcode/workflows/code_helper.json` шаблона «AI Code Assistant» приведён к
  типам `NODE_TYPES` (`wf_code_helper`), а workflows из `.blockcode/workflows/*.json` шаблона загружаются в
  Agent Studio при создании проекта (`storage/projects.apply_template_extras`). Проверка —
  `tests/test_demo_projects.py`.

# Часть 2. App Builder

## 2.1. Модель приложения (`appbuilder/model.py`)

`AppModel { version, name, ui, backend, api, db }`:

| Раздел | Содержимое |
|---|---|
| `ui.pages[]` | `Page {id, name, route, root: UiNode}`; `UiNode {id, type, props, style, events, responsive, children}`. Типы: Container, Text, Heading, Button, Input, Textarea, Select, Checkbox, Image, Card, Table, Form, Navigation. События: `call_api`, `navigate`, `set_text` |
| `backend.services[]` | `Service {functions[]}`; `ServiceFunction` — параметры, тип результата, логика `LogicSpec` |
| `api.routes[]` | `Route` — метод (`GET, POST, PUT, PATCH, DELETE`), путь `/api/...` с `{параметрами}`, параметры path/query, тело, модель ответа, обработчик (`crud` над сущностью или вызов функции сервиса), коды ошибок |
| `db.entities[]` | `Entity` — поля (`uuid, int, float, text, bool, datetime`), первичный ключ, `required`, `unique`, значения по умолчанию, внешние ключи |

Поля с перечислимыми значениями хранятся строками. Поэтому модель с ошибкой можно сохранить и получить
понятный список проблем от `validate_app_model` (имена-идентификаторы, зарезервированные слова, пути и
параметры маршрутов, типы, PK и FK, ссылки событий на маршруты). Генерация выполняется только для модели без
ошибок. Хранение — таблица `app_models` (SQLite).

## 2.2. LogicSpec (`appbuilder/logic.py`)

Логика функций сервисов — ограниченный язык шагов, а не произвольный Python: `validate_non_empty`,
`validate_max_length`, `validate_range`, `arith_eval` (безопасное вычисление арифметики разбором AST),
`insert`, `list`, `get`, `delete`, `db_health`, `return`, `return_expression` (выражение из белого списка узлов AST
и функций `len str int float round abs min max bool`).

## 2.3. Генераторы

`generate_files()` выдаёт 14 файлов:

| Файл | Генератор |
|---|---|
| `frontend/index.html`, `frontend/styles.css`, `frontend/app.js` | `gen_ui.py` — статический HTML/CSS/JS без фреймворка; пользовательский текст экранируется (`test_escaping_of_user_text`); стили — по белому списку CSS-свойств |
| `backend/schema.sql`, `backend/database.py` | `gen_backend.py` — SQLite: таблицы в порядке зависимостей FK, ограничения |
| `backend/models.py`, `backend/services.py`, `backend/main.py` | Pydantic-модели запросов и ответов, функции сервисов из LogicSpec, маршруты FastAPI, обработчики ошибок |
| `openapi.json` | `openapi.py` — OpenAPI из модели (совпадение с OpenAPI работающего приложения проверено тестом `test_exported_openapi_matches_model`) |
| `README.md`, `LIMITATIONS.md`, `requirements.txt`, `run.sh`, `run.bat` | инструкции запуска и честные ограничения |

## 2.4. Preview

`GET /projects/{pid}/app/preview` возвращает самодостаточный HTML для `<iframe sandbox="allow-scripts" srcdoc>`
**без `allow-same-origin`**: preview не получает доступа к странице IDE, её хранилищу и cookies. CSP
`connect-src 'none'; form-action 'none'` запрещает сеть: вызовы API не уходят наружу, а записываются в журнал
запросов preview. Backend сгенерированного приложения в preview не запускается, и интерфейс прямо об этом
сообщает. Размеры экрана — переключатель на 3 размера (desktop, tablet, mobile).

## 2.5. Export

- `POST /projects/{pid}/app/export/check` выполняет проверки: модель валидна, генерация прошла, секретов нет
  (шаблоны ключей `sk-…`, `AKIA…`, `ghp_…`, приватные ключи, `api_key = "…"`), все `.py` компилируются
  (`py_compile`).
- `POST /projects/{pid}/app/export` возвращает zip `<name>/…` с детерминированными датами и
  `app_model.json`. Если проверки не пройдены — 422 `export_checks_failed`.
- `POST /projects/{pid}/app/write` предлагает файлы в каталог `app/` проекта через **changeset**
  (`origin = app_builder`). Изменения проходят обычное ревью: принять, частично принять, отклонить.
- Секреты AI-подключений в экспорт не попадают: модель приложения их не содержит, а проверка `no_secrets`
  блокирует экспорт при совпадении с шаблонами.

Запуск экспортированного приложения проверяет тест `test_appbuilder_export::test_bc_tc_056_exported_backend_runs_in_separate_process`:
распаковка, запуск backend в отдельном процессе, запросы к API (BC-TC-056).

## 2.6. UPG

`appbuilder/upg_contrib.py` (origin `app_builder`) добавляет узлы UIComponent, APIEndpoint, DataModel и рёбра
UIComponent —CONNECTS_TO→ APIEndpoint, APIEndpoint —USES→ DataModel, DataModel —DEPENDS_ON→ DataModel (FK),
а также GENERATED_FROM от сгенерированного кода к элементам модели — после записи приложения в проект и анализа.

## 2.7. Frontend (`frontend/src/studios/app/`)

Шесть подразделов: `UiDesigner.tsx` (палитра 13 компонентов, рабочая область, дерево элементов, свойства, стили,
события, адаптивность), `BackendDesigner.tsx` (сервисы и функции на холсте React Flow), `ApiDesigner.tsx`
(маршруты, методы, параметры, модели, ошибки), `DbDesigner.tsx` (сущности, поля, PK/FK, диаграмма),
`PreviewExport.tsx` (preview на трёх размерах и экспорт с результатами проверок), `CodeView.tsx` (просмотр
сгенерированных файлов). Демо-модель — `calc_web` (`POST /projects/{pid}/app/demo`).

## 2.8. Проверено

`backend/tests/test_appbuilder.py`, `test_appbuilder_export.py`; `frontend/src/studios/app/app.test.tsx`;
e2e `studios-agents-app.mjs`, `full-scenario.mjs` (calc_web → preview → export zip, 15 файлов);
BC-TC-049…056, 100 — PASS (QA_REPORT).

## 2.9. Ограничения

Взяты из `LIMITATIONS.md`, который генерируется вместе с приложением:
- backend сгенерированного приложения — FastAPI и один файл SQLite, без горизонтального масштабирования;
- аутентификации и авторизации нет: в интернет без доработки не публиковать;
- логика ограничена операциями LogicSpec, произвольный Python не поддерживается;
- миграций схемы нет (`CREATE TABLE IF NOT EXISTS`);
- события UI — только `on_click` (`call_api`, `navigate`, `set_text`);
- повторная генерация перезаписывает файлы.
