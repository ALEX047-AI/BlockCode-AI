# OPE-005 — App Builder, Agent Studio, AICM, демо-проекты

Ветка `ope005/apps` (worktree `/home/user/wt-apps`), база `446c049`. Исполнитель — ИИ-агент финального цикла
OPE-005. Все проверки выполнены локально (Linux, Python 3.13 в `.venv`, Chrome для e2e); реальные AI-провайдеры
не вызывались — всё, что касается AI, проверено на тестовом провайдере и имитации HTTP API.

## 1. Что сделано

### A. App Builder: сквозная приёмка на четырёх приложениях

Контрольные приложения — `backend/blockcode/appbuilder/samples.py` (`SAMPLE_APPS`):

| id | Модель | Что проверяется |
|---|---|---|
| `calculator` | `calc_web` (существующее демо) | вычисление выражения, ошибка деления на ноль |
| `todo` | `todo_app` | создать задачу, отметить выполненной (PATCH), удалить; фильтр `done` |
| `validated_api` | `contacts_api` | валидные данные → 201; пустое имя, неверный e-mail, возраст вне диапазона → 422; повтор e-mail → 409 |
| `library_db` | `library_db` | authors ← books (FK, unique, cascade), данные сохраняются после перезапуска сервера |

Тест `backend/tests/test_appbuilder_apps.py` (10 тестов):
- `test_model_roundtrip_generation_preview[4]` — модель через API (PUT/validate/generate), 14 файлов,
  компиляция сгенерированного Python, совпадение OpenAPI; новое соединение с БД → модель и файлы идентичны;
  preview: CSP (`default-src 'none'`, `connect-src 'none'`, `form-action 'none'`, `base-uri 'none'`),
  отсутствие внешних скриптов, id узлов; export/check без ошибок.
- `test_exported_app_runs_in_clean_venv[4]` (маркер `slow`, выполняется по умолчанию и в CI) — zip через API,
  распаковка вне репозитория, проверка самостоятельности (нет `blockcode` в исходниках, `import blockcode`
  в venv падает), отдельный venv + `pip install -r requirements.txt`, uvicorn на свободном порту
  (`BLOCKCODE_TEST_PORTS`), HTTP-сценарии, перезапуск для проверки сохранности данных.
  `BLOCKCODE_OFFLINE=1` пропускает установку зависимостей (skip с причиной); иначе ошибка pip — провал теста.
- 2 модульных теста: `validate_pattern` в модели, частичная модель PATCH.

UI e2e `frontend/e2e/appbuilder-apps.mjs`: 4 приложения через шаблоны, все 6 разделов (UI/Backend/API/Database
Designer, Preview, Export), модель не меняется от открытия разделов, preview в `sandbox="allow-scripts"` с журналом
запросов, export (проверка + скачивание), распаковка, запуск exported-приложения (порты `APP_PORT_BASE`+i) и
сценарии в его собственном интерфейсе.

Найденные и исправленные дефекты генератора:
1. PATCH-маршрут требовал полную модель `Create` — частичное обновление было невозможно. Теперь генерируется
   `{Name}Update` (все поля необязательны, `extra=forbid`), `model_dump(exclude_unset=True)`, `null` в
   ненулевое поле → 422; OpenAPI ссылается на `{Name}Update` (`gen_backend.py`, `openapi.py`).
2. Сгенерированный `app.js` собирал поля по всей странице: при нескольких формах на странице значения смешивались.
   Теперь область — ближайшая `form`, затем `[data-bc-page]` (`gen_ui.py`).
3. В LogicSpec не было проверки по шаблону (e-mail и т. п.) — добавлена операция `validate_pattern`
   (`re.fullmatch`, шаблон ≤ 200 символов, компилируется при валидации модели) (`logic.py`, контракт §6,
   `frontend/src/studios/app/types.ts`).

### B. Agent Studio: матрица 14 типов узлов

Тест `backend/tests/test_agent_studio_matrix.py` (58 тестов). Результаты по узлам (все — pytest, мок HTTP для
API Request, тестовый провайдер для LLM):

| Узел | Типы портов | Валидный конфиг → исполнение | Неверный конфиг отклонён | Ошибка исполнения останавливает запуск | Примечание |
|---|---|---|---|---|---|
| Trigger | да | да | — (нет конфига) | — | ровно один на граф (`trigger_count`) |
| Input | да | да (json) | да | да (невалидный JSON) | |
| Prompt | да | да | да | — | |
| Tool | да | да (`calc_evaluate`) | да (`shell_exec`) | да | разрешения `tools` |
| Memory | да | да | да (ключ) | — | |
| Condition | да | да (порт `true`) | да | да (не число) | |
| Router | да | да (порт маршрута) | да (пустые маршруты) | — | |
| Transform | да | да | да (`rm_rf`) | да | |
| Structured Output | да | да | да | да (не по схеме) | |
| API Request | да | да | да (`ftp://` → invalid_config/permission_denied) | да (HTTP 500) | netpolicy: частные, metadata и loopback адреса заблокированы; без редиректов |
| Restricted Code | да | да (песочница) | да | да (`1/0`) | нет `open`/сети; бесконечный цикл → «лимит шагов исполнения» |
| Human Approval | да | ожидание → approve | — | — | reject; состояние переживает новое соединение с БД; повторное решение → 409/422 |
| LLM | да | тестовый провайдер: «Эхо: …» | да (`max_tokens: 0`) | — | без AI / AI выключен / rate_limited / unreachable / нет профиля → `blocked` |
| Output | да | да | — | — | обязателен (`no_output`) |

Также: правила графа (`cycle`, `port_type_mismatch`, `unknown_port`, `unknown_type`, `unreachable`), разрешения
для каждой внешней возможности, лимит шагов `max_steps`, отмена и история через API, сохранение/экспорт/импорт
workflow со всеми 14 типами.

Дефект исправлен: узел API Request проверял только список разрешённых хостов, но не сетевую политику — имя из
списка могло разрешаться в частный адрес. Теперь `engine._n_api_request` вызывает `netpolicy.check_url`
(`workflows/engine.py`); `docs/OPE/AGENTS_AND_APP_BUILDER.md` §1.5 обновлён. TD-6 (неверные типы узлов в
демо-workflow) закрыт — workflow демо пересобраны в `templates_demo.py`.

Демо-workflow: `wf_ticket_triage` (без AI, работает полностью), `wf_ticket_reply_ai` и `wf_code_helper`
(с LLM-узлом; без AI — честный `blocked`). Проверяется в `test_demo_projects.py`.

### C. Демо-проекты

10 демо + `empty_python`; существующие id сохранены, добавлены `architecture`, `agent_workflow`,
`database_app`. Описание — `docs/DEMO_PROJECTS.md`. В каждом проекте `README.md` (ru), в метаданных `name_en`,
`description_en`, `demo: true`, `blocks`, `app_model`, `workflows`. При создании проекта workflow загружаются в
Agent Studio, образец модели — в App Builder (`storage/projects.apply_template_extras`). Контрольный stdout
получен фактическим исполнением в песочнице; `calc_engine` намеренно завершается `ZeroDivisionError`
в `calculator/ops.py:9` (дефект демо-сценария DEMO_DATA).

Тест `backend/tests/test_demo_projects.py` (18 тестов): создание, анализ (UPG без ошибок), исполнение
(stdout/статус = контрольные), Blockly для блочных демо без неподдерживаемых конструкций, workflow, модели
App Builder и export/check.

Исследовательские наборы `research/` переведены на замороженные копии исходников RC1
(`backend/research/datasets/templates_rc1/`), чтобы смена демо не меняла эталоны экспериментов.

Frontend: `TemplateId`/`Template` (`api/types.ts`), строки ru/en, чип «Демо» по `tpl.demo`, иконки.

### D. AICM: приёмка 6 типов провайдеров без платных запросов

Тест `backend/tests/test_aicm_acceptance.py` (54 теста, 1 skip — invalid_key неприменим к Ollama без ключа),
имитация HTTP для OpenRouter, Mistral, OpenAI, OpenAI-compatible, Ollama, Custom: жизненный цикл профиля
(создание, правка, дублирование, удаление, переключение, каталог и ручная модель, параметры, назначения функций,
журнал, проверка подключения, оценка стоимости, экспорт без ключей, выключение AI), ошибки (invalid_key,
unreachable, timeout, rate_limited, model_not_found, слишком большой ответ, provider_error), поток и fallback.
UI e2e `frontend/e2e/aicm-providers.mjs` — локальный мок-сервер, отдельное окно AICM (Ctrl+Alt+A), все шесть
типов, шесть состояний ошибок, экспорт без ключа, выключение/включение.

Исправленные дефекты:
1. Не было предела размера ответа провайдера: добавлены `MAX_RESPONSE_BYTES` (16 МиБ) и `MAX_STREAM_BYTES`
   (8 МиБ), чтение с ограничением (`ai/providers/base.py`, `ollama.py`).
2. Профиль со статусом `invalid_key` Gateway отдавал как `unconfigured` — теперь `unusable_status()`
   (`ai/gateway.py`, `ai/chat.py`).
3. Регрессия, найденная e2e: `check_reachability` на ответе-ошибке падал `httpx.ResponseNotRead` (HTTP 500
   вместо `provider_error`) — исправлено, добавлен тест в `test_ai_adapters.py`.

### E. Скрипт живой приёмки для координатора

`backend/research/live_ai_acceptance.py` — шаги через AI Gateway/API BlockCode: список моделей, проверка
авторизации, короткая генерация, поток, отмена потока, несуществующая модель, structured output (адаптер не
поддерживает `response_format` — JSON по инструкции с проверкой схемы, это фиксируется в результате), AI
changeset через ассистента (запрос → changeset → diff → применение → откат), LLM-узел Agent Studio, журнал без
ключей. Жёсткий счётчик запросов (`--max-requests`, по умолчанию 30; запросы сверх лимита и с `max_tokens > 200`
отклоняются до отправки), модель по умолчанию `mistral-small-latest`, результаты —
`backend/research/results/live_ai_acceptance.json`.

Запуск координатором (ключ подставляет прокси):
```bash
cd backend && SSL_CERT_FILE=~/.ccr/ca-bundle.crt ../.venv/bin/python -m research.live_ai_acceptance --live
```
**Против реального API не запускался.** Логика проверена только в режиме `--mock` (имитация HTTP API Mistral):
11 шагов ok, 11 запросов; с `--max-requests 4` — 4 запроса, 7 шагов skipped. Тест
`backend/tests/test_live_ai_acceptance_script.py` (3 теста).

## 2. Команды и фактические результаты (2026-12-11)

| Проверка | Результат |
|---|---|
| `.venv/bin/python -m ruff check backend` | All checks passed |
| `mypy blockcode` / `--platform win32` | no issues, 68 файлов / no issues, 68 файлов |
| `BLOCKCODE_TEST_PORTS=8850-8859 pytest -p no:cacheprovider -o addopts= -q` | 636 passed, 3 skipped, 168 с |
| `npx tsc -b` | без ошибок |
| `npx vitest run` | 34 файла, 379 passed |
| `npm run check:tokens` | ок (279 файлов) |
| `npx vite build` | успешно |
| e2e (по одному backend на каждый скрипт, временный каталог данных) | см. ниже |

Все 10 e2e-сценариев из `scripts/test.sh e2e` прошли (exit 0), backend на порту 8851, по одному временному
каталогу данных на сценарий: foundation-smoke, studios-code-blocks, studios-map-exec, studios-agents-app, ai,
mobile-tablet, full-scenario, visual-qa, appbuilder-apps (exported-приложения на 8852–8855), aicm-providers
(мок-сервер на 8858, «мёртвый» порт 8859).

Новые тесты в составе pytest: `test_appbuilder_apps.py` 10, `test_agent_studio_matrix.py` 58,
`test_aicm_acceptance.py` 54, `test_demo_projects.py` 18, `test_live_ai_acceptance_script.py` 3.
Пропуски (3): invalid_key для Ollama (неприменимо) и два пропуска в других файлах тестов (не связаны с этим отчётом).

## 3. Не проверено

- Реальные AI-провайдеры (ни один запрос к платным API не отправлялся); mock-тесты не подтверждают работу
  реального провайдера. Живая приёмка — за координатором (`live_ai_acceptance.py --live`).
- Запуск exported-приложений в чистом venv на Windows (`run.ps1`) — проверен только Linux.
- Состояние `timeout` в UI e2e AICM не воспроизводится (проверено в pytest).
- Тест `test_exported_app_runs_in_clean_venv` требует доступа к PyPI (или зеркалу) для `pip install`.

## 4. Остающиеся ограничения

- JSON mode / `response_format` в адаптерах не реализован: structured output — по инструкции + проверка схемы.
- Демо `web_app`/`api_service`: FastAPI-код проекта анализируется, но в песочнице исполняется только
  чистая логика (`main.py`); сервер запускается вне BlockCode вручную.
- В Blockly преобразуются только `python_calculator` и `algorithm` (list comprehension не поддерживается).

## 5. Предлагаемые строки RCM

| ID | Описание | Статус | Доказательство |
|---|---|---|---|
| OPE5-APP-01 | App Builder: 4 контрольных приложения — генерация, повторное открытие, preview+CSP, export, запуск в чистом venv | проверено (Linux) | `tests/test_appbuilder_apps.py`, `e2e/appbuilder-apps.mjs` |
| OPE5-APP-02 | PATCH частичное обновление, `validate_pattern`, поля из ближайшей формы | исправлено | `gen_backend.py`, `logic.py`, `gen_ui.py`, тесты |
| OPE5-AGT-01 | Матрица 14 типов узлов Agent Studio | проверено | `tests/test_agent_studio_matrix.py` |
| OPE5-AGT-02 | API Request проверяет netpolicy | исправлено | `workflows/engine.py`, матрица |
| OPE5-DEMO-01 | 10 демо-проектов с README, контрольными данными, workflow и моделями App Builder | проверено | `tests/test_demo_projects.py`, `docs/DEMO_PROJECTS.md` |
| OPE5-AICM-01 | AICM: 6 типов провайдеров, ошибки, fallback, экспорт без ключей (имитация HTTP) | проверено на имитации | `tests/test_aicm_acceptance.py`, `e2e/aicm-providers.mjs` |
| OPE5-AICM-02 | Предел размера ответа, статус invalid_key, reachability на ответе-ошибке | исправлено | `providers/base.py`, `gateway.py`, тесты |
| OPE5-LIVE-01 | Скрипт живой приёмки Mistral с бюджетом запросов | подготовлен, live не запускался | `research/live_ai_acceptance.py`, `tests/test_live_ai_acceptance_script.py` |

## 6. Идеи для 2.1

- JSON mode (`response_format`) в адаптерах OpenAI-совместимых провайдеров.
- Экспорт App Builder: Dockerfile и тест запуска exported-приложения в CI на Windows.
- Преобразование list comprehension в блоки Blockly.
- Шаблон «демо-тур» в Hub, проходящий по сценариям демо-проектов.
- Узел Agent Studio для сгенерированного App Builder API (вызов собственного приложения проекта).
