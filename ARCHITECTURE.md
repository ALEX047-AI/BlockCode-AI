# ARCHITECTURE — архитектура BlockCode AI 2.0 (2.0.0-rc.1)

Документ описывает то, что реализовано в коде ветки `development/blockcode-2.0` (HEAD `6e254f0`).
Подробности по подсистемам — в `docs/OPE/*.md`, решения — в `docs/DECISIONS/ADR-*.md`,
контракт API — в `docs/API/CONTRACT.md`.

## 1. Общая схема

BlockCode AI 2.0 — локальное веб-приложение (ADR-001). Один процесс Python (FastAPI + uvicorn)
обслуживает API и, в production-режиме, собранный frontend. Пользователь работает в браузере
на `http://127.0.0.1:8765`.

```
 Браузер (React 18 SPA)                          Процесс backend (Python 3.12, FastAPI)
┌─────────────────────────────────┐   HTTP/JSON  ┌──────────────────────────────────────────┐
│ Оболочки: Desktop / Tablet /    │   SSE        │ GuardMiddleware (Host, Origin, размер)   │
│ Mobile (responsive)             │ ───────────▶ │ /api/v2/* роутеры (8 групп, 106 операций)│
│ 6 студий + Hub + Onboarding +   │              │ storage · core · blocks · execution ·    │
│ Settings + AI Host              │ ◀─────────── │ ai · workflows · appbuilder              │
│ Zustand · React Query · i18next │              │ SQLite (WAL) в $BLOCKCODE_DATA_DIR       │
└─────────────────────────────────┘              │ Дочерние процессы песочницы (spawn)      │
                                                 └───────────────┬──────────────────────────┘
                                                                 │ HTTPS (только при включённом AI)
                                                                 ▼
                                             OpenRouter / Mistral / OpenAI / OpenAI-совместимый /
                                             Ollama / custom (сетевая политика netpolicy.py)
```

Настольная сборка (`packaging/launcher.py`, PyInstaller) запускает тот же backend и открывает браузер.
Docker-образ (`Dockerfile`) — тот же backend со статикой в `/app/web`.

## 2. Уровни

| Уровень | Где | Ответственность |
|---|---|---|
| Представление | `frontend/src/shell`, `studios/*`, `mobile`, `tablet`, `ds` | Оболочки, студии, дизайн-система (CSS-переменные, ADR-012), раскладка dockview (ADR-011) |
| Состояние клиента | `frontend/src/state`, `studios/*/store.ts`, `upg/selection.ts`, `sync/store.ts` | Zustand-хранилища, шина выбора UPG, синхронизация блоков и кода |
| Клиент API | `frontend/src/api` | `http.ts` (ошибки `{error:{code,message,details}}`), `sse.ts` (POST-SSE), React Query |
| HTTP | `backend/blockcode/api` | `app.py` (фабрика, middleware, статика, совместимые `/api/health`, `/api/analyze`, `/api/execute`), `routes_*.py` |
| Доменные сервисы | `core`, `blocks`, `execution`, `ai`, `workflows`, `appbuilder` | Анализ и UPG, интерпретатор и песочница, Python↔блоки, AI Gateway, агенты, генерация приложений |
| Хранение | `backend/blockcode/storage` | SQLite: одно соединение, `RLock`, `transaction()`/`reading()`, `register_schema()` (ADR-002, ADR-008) |

## 3. Backend: пакеты

| Пакет | Модули | Назначение |
|---|---|---|
| `blockcode.config` | `config.py` | `Settings` из `BLOCKCODE_*` (каталог данных, хост, порт, CORS, Allowed Hosts, политика AI-сети) |
| `blockcode.errors` | `errors.py` | `ApiError` → `{"error":{"code","message","details"}}`; в ответ добавляется `request_id` |
| `blockcode.api` | `app.py`, `routes_projects/analysis/exec/ai/workflows/app/settings/blocks.py` | Маршруты `/api/v2`; `GuardMiddleware` проверяет Host (DNS rebinding), Origin у изменяющих запросов (ADR-015), размер тела (8 МБ) |
| `blockcode.storage` | `db.py`, `projects.py`, `changesets.py`, `settings.py`, `templates.py`, `archive.py` | Проекты, файлы, снимки, ревизии, блоки, changesets, глобальные настройки, 7 шаблонов, импорт/экспорт `.bcproj.zip` |
| `blockcode.core` | `analyzer.py`, `upg.py`, `interpreter.py`, `sandbox.py` | Статический анализ Python (AST) → UPG; AST-интерпретатор с трассой (ADR-013); изолированный процесс с лимитами |
| `blockcode.blocks` | `py2blocks.py`, `blocks2py.py`, `sync.py`, `store.py`, `vocabulary.json`, `metrics.py` | Подмножество Python ↔ Blockly (ADR-003), проверка расхождения, история состояний блоков |
| `blockcode.execution` | `runs.py` | Запуски проекта: recorded и live (SSE), отмена, хранение `exec_runs`, экспорт трассы |
| `blockcode.ai` | `gateway.py`, `providers/{hosted,ollama,testing}.py`, `profiles.py`, `secrets.py`, `netpolicy.py`, `context.py`, `chat.py` | AI Gateway (ADR-004): профили, ключи (ADR-010), SSRF-политика, сборка контекста, чат проекта (SSE), журнал |
| `blockcode.workflows` | `model.py`, `nodes.py`, `engine.py`, `validate.py`, `tools.py`, `store.py`, `demos.py`, `upg_contrib.py` | Agent Studio: 14 типов узлов, движок с лимитами, одобрение человеком, память |
| `blockcode.appbuilder` | `model.py`, `gen_ui.py`, `gen_backend.py`, `logic.py`, `openapi.py`, `generate.py`, `store.py`, `demo.py`, `upg_contrib.py` | App Builder: модель приложения → 14 файлов, OpenAPI, preview с CSP, экспорт |

### Таблицы SQLite

`schema_meta`; хранилище: `projects`, `project_files`, `file_snapshots`, `project_revisions`, `block_states`,
`block_state_history`, `project_graphs`, `changesets`, `global_settings`; исполнение: `exec_runs`;
AI: `ai_state`, `ai_profiles`, `ai_assignments`, `ai_project_policy`, `ai_model_cache`, `ai_logs`;
агенты: `wf_workflows`, `wf_runs`, `wf_memory`; App Builder: `app_models`.
Механизма ALTER-миграций пока нет: схемы версии 1 (TD-5 в `docs/DEVELOPER_GUIDE/README.md`).

## 4. Frontend: модули

| Каталог | Содержимое |
|---|---|
| `shell/` | `DesktopShell`, `TopBar`, `Rail`, `StatusBar`, `Dock` (dockview), `CommandPalette`, `BackendBanner`, `ErrorBoundary`, горячие клавиши, события `bc:*` (`events.ts`) |
| `responsive/` | `ResponsiveShell` и точки перехода: выбирает Desktop, Tablet или Mobile оболочку |
| `studios/hub` | Project Hub: проекты, шаблоны, импорт, восстановление ревизий, инспектор проекта |
| `studios/onboarding` | Первый запуск: тема, язык, плотность, AI |
| `studios/blocks` | Block Studio: Blockly, словарь блоков, поиск, мини-карта, панель Python, расхождения |
| `studios/code` | Code Studio: Monaco, дерево файлов, переход к определению, операции с файлами |
| `studios/arch` | Architecture Map: граф UPG (React Flow + ELK), режимы, инспектор, фрейм с кодом |
| `studios/exec` | Live Execution: запуск, поток событий, переменные, стек, версии запусков |
| `studios/agents` | AI & Agent Studio: палитра узлов, холст, инспектор, панель запуска |
| `studios/app` | App Builder: UI, API, БД, backend-дизайнеры, код, preview и экспорт |
| `studios/settings` | Глобальные настройки и настройки проекта |
| `ai/` | `AiHost`: Assistant, AI Connection Manager (AICM), ревью changeset, уведомления |
| `upg/` | Клиентская модель UPG, `selection.ts` (шина выбора), `reveal.ts` (показать сущность в студии), `RevealMenu` |
| `sync/` | Синхронизация блоков и кода: хэши, построчный diff, подсказки reveal |
| `graph/` | Общие компоненты графа: узлы, рёбра, легенда, раскладка, экспорт |
| `editor/` | Обвязка Monaco: язык, диагностика, отметки строк, DiffView |
| `ds/` | Дизайн-система: токены (`tokens.json` → `tokens.css`), компоненты, слои |
| `i18n/` | `ru.ts`, `en.ts` (i18next) |
| `mobile/`, `tablet/` | Отдельные оболочки и экраны для узких экранов |

Ключевые библиотеки (`frontend/package.json`): react 18, react-router-dom 6, zustand 5, @tanstack/react-query 5,
dockview 8, blockly 13, monaco-editor 0.58, @xyflow/react, elkjs, i18next. Tailwind не используется (ADR-012).

## 5. Потоки данных

### 5.1. Сохранение файла → ревизия → анализ → карта
1. Code Studio отправляет `PUT /projects/{pid}/files/content` с `base_version` (оптимистическая блокировка;
   при расхождении — 409 `version_conflict`).
2. `storage.projects.write_files` в одной транзакции обновляет `project_files`, пишет `file_snapshots`
   и запись `project_revisions`, увеличивает `revision` проекта.
3. `POST /projects/{pid}/analyze` → `core.analyzer` строит UPG по каждому файлу, результат сохраняется в
   `project_graphs` вместе с `analyzed_revision`. `GET /graph` возвращает граф и список устаревших файлов.
4. Architecture Map отображает граф; выбор узла публикуется в шину выбора, другие студии подсвечивают
   соответствующий фрагмент.

### 5.2. Блоки ↔ код
`POST /blocks/from-python` и `/blocks/to-python` преобразуют поддерживаемое подмножество Python; неподдерживаемые
конструкции сохраняются как блоки «сырой Python». `blocks/check` сравнивает состояние блоков с текстом файла;
`PUT /blocks` защищён `workspace_version` (409 `workspace_conflict`). Подробно — `docs/OPE/BLOCK_CODE_SYNC.md`.

### 5.3. Запуск → песочница → SSE → трасса
1. Live Execution вызывает `POST /projects/{pid}/runs/stream` (live) или `/runs` (recorded).
2. `execution.runs` запускает `core.sandbox.run_isolated` в отдельном процессе (`spawn`, `PYTHONHASHSEED=0`,
   на POSIX — `rlimit`). Внутри работает `core.interpreter` — AST-интерпретатор с лимитами по времени,
   шагам, событиям, выводу, глубине, размеру коллекций и памяти.
3. События (`line`, `call`, `return`, `stdout`, `error` и др.) идут клиенту по SSE; итог сохраняется
   в `exec_runs`. Отмена — `POST /runs/{run_id}/cancel`.
4. Фактические вызовы добавляются в UPG как рёбра `CALLS` с происхождением `execution` и признаком dynamic.
Подробно — `docs/OPE/EXECUTION_ENGINE.md`.

### 5.4. AI-чат → Gateway → changeset → ревью
1. Assistant вызывает `POST /projects/{pid}/ai/context-preview` (что уйдёт модели) и `/ai/chat` (SSE).
2. `ai.gateway` выбирает профиль по назначению функции (`ai_assignments`), проверяет политику проекта
   (`ai_project_policy`) и сетевую политику (`netpolicy.py`), достаёт ключ (session / server_secret /
   browser_encrypted, ADR-010), вызывает адаптер провайдера и пишет журнал `ai_logs` (без ключей).
3. Предложенные изменения кода оформляются как changeset (`POST /changesets`). Пользователь
   просматривает diff и применяет все или выбранные ханки (`/apply`), отклоняет или откатывает.
   Применение создаёт новую ревизию проекта; строки, внесённые AI, отмечаются в `ai_lines`.
AI выключен по умолчанию; без включения сетевых запросов к провайдерам нет. Подробно — `docs/OPE/AI_GATEWAY.md`.

### 5.5. Агенты и App Builder
Workflow хранится в `wf_workflows`, запуск — `wf_runs` с лимитами 100 шагов, 30 с и 5 LLM-вызовов; узел
одобрения приостанавливает запуск до `POST /workflow-runs/{rid}/approve`. App Builder хранит модель в
`app_models`, генерирует 14 файлов, OpenAPI и preview (CSP), экспортирует архив или пишет файлы в проект
(`/app/write`). Обе подсистемы добавляют свои узлы в UPG (`upg_contrib.py`). Подробно —
`docs/OPE/AGENTS_AND_APP_BUILDER.md`.

## 6. Unified Project Graph (UPG)

Единая модель проекта, общая для всех студий (`backend/blockcode/core/upg.py`, `frontend/src/upg`).

- Схема `upg/1.1`; читаются также `upg/0.1` и `upg/1.0` (миграция при загрузке).
- **19 типов узлов:** Project, File, Module, Package, Class, Function, Method, Variable, Parameter, Block,
  Import, Expression, ExecutionEvent, APIEndpoint, DataModel, Agent, Tool, Workflow, UIComponent.
- **13 типов рёбер:** CONTAINS, IMPORTS, CALLS, DEPENDS_ON, INHERITS, IMPLEMENTS, READS, WRITES,
  GENERATED_FROM, MAPS_TO, EXECUTES, USES, CONNECTS_TO.
- **Происхождение (origin):** static_analysis, blocks, execution, workflow, app_builder, project.
  Отдельного origin для AI нет: связи, предложенные эвристикой, имеют `confidence=inferred` и
  отображаются стилем `aiInferred`.
- **Достоверность:** confirmed / inferred. Связь можно подтвердить или отклонить:
  `POST /graph/edges/{edge_id}/review`.
- Узлы несут `SourceRange` (файл, строки, столбцы) — это основа сопоставления «узел ↔ код ↔ блок».
- **Шина выбора** (`upg/selection.ts`): одно текущее значение `{entityId, source, at}`; студии публикуют
  выбор и подписываются на него. **Reveal** (`upg/reveal.ts`, `RevealMenu`) открывает сущность в нужной
  студии (код, блоки, карта, исполнение).
- Экспорт графа: `GET /graph/export` (JSON).

## 7. Безопасность (кратко)

- Сервер слушает `127.0.0.1` по умолчанию; Docker публикует порт только на `127.0.0.1`.
- `GuardMiddleware`: проверка Host (Allowed Hosts), Origin для изменяющих методов (ADR-015), лимит тела.
- Пользовательский код исполняется только AST-интерпретатором в отдельном процессе; `import` ограничен
  модулями math, random, statistics, string (ADR-013).
- AI: выключен по умолчанию, ключи не возвращаются API, исходящие адреса проверяются `netpolicy.py`.
- Preview App Builder отдаётся с CSP.
Полностью — `SECURITY.md`.

## 8. Развёртывание

| Вариант | Как | Проверено |
|---|---|---|
| Исходники, Linux | `scripts/install.sh --prod && scripts/run.sh prod` | да, `docs/QA/INSTALL_CHECK.md` |
| Исходники, Windows | `scripts/install.ps1`, `scripts/run.ps1` | нет (нет Windows в среде) |
| Docker | `docker compose up` | образ собран и запущен с оговоркой о TLS-прокси; `compose up` не проверялся |
| Настольная сборка | `packaging/build.py` (PyInstaller), Inno Setup в CI | Linux-сборка: `--self-test` OK; `.exe` не собран (CI Windows красный) |

## 9. Известные архитектурные ограничения

- Нет ALTER-миграций SQLite; снимки файлов хранятся без ограничения количества (TD-5).
- Повторный анализ проекта выполняется целиком, инкрементального обновления UPG нет (TD-9).
- Пауза живого исполнения не реализована (TD-11).
- На Windows песочница ограничена отдельным процессом и тайм-аутом, без `rlimit` (TD-10).
- `.bcproj.zip` не содержит workflows, модели App Builder, историю запусков и ревизий (TD-4).
Реестр техдолга — `docs/DEVELOPER_GUIDE/README.md`, §10.
