# BlockCode AI 2.0 — отчёт QA (OPE-004 и QA)

Дата: 2026-12-10. Ветка `development/blockcode-2.0`, база — коммит `8926c00` плюс незакоммиченные исправления QA
(перечислены в разделе 4). Отчёт продолжает промежуточную работу из коммита `4ad672c`.

Статусы: **PASS** — проверено и прошло; **FAIL** — проверено, есть дефект; **NOT RUN** — не выполнялось в этой
среде; **BLOCKED** — нельзя выполнить без внешнего ресурса (ключ, сервис, ОС). Если проверка частичная, это сказано
в столбце «Доказательство».

## 1. Среда

| Компонент | Версия |
|---|---|
| ОС | Ubuntu 24.04.5 LTS (ядро 6.18), контейнер, x86-64 |
| Python | 3.13.18 (venv `/home/user/venv-bc`); FastAPI 0.166.0, uvicorn 0.56.0, pytest 9.2.0, ruff 0.17.6, mypy 2.4.1 |
| Node.js / npm | 22.23.5 / 10.9.9; TypeScript 7.0, Vite 8.4, Vitest 5.1, React 18.3, dockview 8.11, Blockly 13.5, @xyflow/react 13.0 |
| Браузер | Google Chrome for Testing 158.0.8127.88, headless, через Playwright 1.65.2 |
| AI | только встроенный тестовый провайдер (`BLOCKCODE_ENABLE_TEST_PROVIDER=1`, эхо, без сети) |

Ограничения, о которых нужно знать:
- **Windows вручную не тестировался.** Сборка для Windows (PyInstaller, Inno Setup) настроена только в CI GitHub Actions.
  Последние прогоны CI (`48582769275`, `48582610546`, `48536810047`) **упали на шаге Ruff** из-за замечаний в
  `backend/research/*` (F841, UP031) в закоммиченной версии. Поэтому задания «Пакет» в CI не выполнялись, и сборка
  Windows-пакета пока **не подтверждена**. В рабочем дереве `ruff check backend` проходит (правки `backend/research`
  вносит параллельная работа по исследованию, QA их не трогал); результат появится после следующего push.
- **Реальные платные AI-генерации не выполнялись.** Для OpenRouter один раз выполнена проверка подключения без
  генерации с заведомо неверным ключом: ответ `invalid_key` (401), и ключ не попал ни в логи, ни в ответы API.
- **Ollama в среде нет.** Проверено честное состояние «unreachable» (`e2e/ai.mjs`).
- Мобильная и планшетная версии проверены эмуляцией в Chrome (viewport + touch), на реальных устройствах не проверялись.

## 2. Команды и фактические результаты

| Проверка | Команда | Результат |
|---|---|---|
| Backend: тесты | `cd backend && /home/user/venv-bc/bin/pytest -p no:cacheprovider` | **489 passed, 2 skipped** (пропущены живые тесты `test_ai_live.py`, им нужен `BLOCKCODE_LIVE_TESTS=1` и сеть/ключ) |
| Backend: линтер | `ruff check .` (в `backend/`) и `ruff check backend` (из корня, как в CI) | All checks passed |
| Backend: типы | `mypy blockcode` и `mypy blockcode --platform win32` | Success: no issues found in 66 source files (оба) |
| Frontend: типы | `cd frontend && npx tsc -b` | без ошибок |
| Frontend: модульные тесты | `npx vitest run` | **34 файла, 379 passed** |
| Frontend: токены | `npm run check:tokens` | ок (279 файлов, цветовых литералов нет) |
| Frontend: сборка | `npx vite build` | успешно (~4,5 с) |
| E2E (production-сборка) | для каждого скрипта: чистый `BLOCKCODE_DATA_DIR`, backend `BLOCKCODE_ENABLE_TEST_PROVIDER=1 BLOCKCODE_STATIC_DIR=frontend/dist uvicorn … --port 8781`, затем `BC_URL=http://127.0.0.1:8781 node e2e/<скрипт>.mjs` | все 8 скриптов: код возврата 0, ошибок консоли нет (таблица ниже) |
| E2E (dev-режим Vite) | `e2e/ai.mjs` через `vite --port 5183` с прокси на backend :8773 | 12/12 шагов ok (проверка, что защита Origin не ломает dev-прокси) |

| E2E-скрипт | Шагов | Итог |
|---|---|---|
| `foundation-smoke.mjs` | 5 | ok |
| `studios-code-blocks.mjs` | 10 | ok |
| `studios-map-exec.mjs` | 9 | ok |
| `studios-agents-app.mjs` | 10 | ok |
| `ai.mjs` | 12 | ok (после исправления селекторов в скрипте, D-6) |
| `mobile-tablet.mjs` | 17 шагов + 38 проверок размеров/переполнения | ok |
| `full-scenario.mjs` (BC-TC-064/110) | 23 | ok, «Ошибок и предупреждений в консоли нет» |
| `visual-qa.mjs` | 96 скриншотов экранов (8 экранов × 6 размеров × 2 темы) + 94 проверки | «Итог: нарушений нет» |

`visual-qa.mjs`, подробно:
- горизонтального переполнения нет ни на одном из 96 экранов; вкладки студий в шапке не обрезаны, в том числе на 1023×768;
- метрики при 1440×900: TopBar 40, Rail 44, заголовок панели дока 32, вкладка редактора 30, StatusBar 22, строка дерева 24 — всё по спецификации;
- слои: при открытом AICM ни одна ручка dockview не оказывается поверх окна (1440×900 — 3 ручки, 1023×768 — 0 видимых).
  Отдельно проверено, что проверка ловит регрессию: если снять `isolation` с `.bc-dock`, поверх окна оказываются 3 ручки;
- BC-TC-071: обход Tab на Hub, Code, Agents и Settings (44–45 элементов в фокусе), у каждого есть видимый индикатор;
- BC-TC-072: все пары «текст/фон» по computed styles проходят. Минимумы: основной текст 4,72:1 (`--accfg` на `--acc`,
  светлая тема), вторичный 4,79:1 (`.bc-cmdk__text`, светлая), неактивный `--fg3` 4,59:1 на `--raised` (тёмная), при пороге 3:1;
- BC-TC-070 (en): сырых ключей i18n нет. Кириллица осталась только в пользовательских данных проекта (описание
  проекта, созданного по шаблону: «Демо-проект: калькулятор…»).

Скриншоты (каталог `frontend/e2e/screens/` в .gitignore): `vqa-<тема>-<Ш>x<В>-<экран>.png` (96 шт.), `vqa-en-*.png`,
`vqa-focus-code.png`, `qa-01…qa-24-*.png` (шаги полного сценария), `vqa-report.json`.

## 3. Матрица BC-TC-001…BC-TC-110

Обозначения доказательств: `B:` — тест backend (`backend/tests/…`), `F:` — vitest (`frontend/src/…`),
`E:` — e2e-скрипт `frontend/e2e/…` (на production-сборке), `R:` — ручная проверка QA через API/браузер в этой сессии.

| ID | Сценарий | Статус | Доказательство |
|---|---|---|---|
| BC-TC-001 | создание проекта | PASS | B: test_projects_api::test_create_get_and_project_shape; E: full-scenario «создание проекта из шаблона calc_engine», foundation-smoke |
| BC-TC-002 | сохранение | PASS | B: test_storage::test_write_files_atomic_with_base_versions; E: full-scenario «Code Studio: правка main.py → Ctrl+S» (сверка на сервере) |
| BC-TC-003 | повторное открытие | PASS | E: foundation-smoke «вернуться в Hub и открыть проект»; B: test_projects_api::test_create_get_and_project_shape |
| BC-TC-004 | импорт | PASS | B: test_import_export::test_export_import_round_trip; E: full-scenario «импорт .bcproj.zip… файлы совпадают» (9 файлов, integrity ok) |
| BC-TC-005 | экспорт | PASS | B: test_import_export; E: full-scenario «экспорт проекта .bcproj.zip из Hub» |
| BC-TC-006 | восстановление Blockly workspace | PASS | B: test_storage::test_block_state_optimistic_version, test_blocks_api; F: studios/blocks/blockly.test.ts |
| BC-TC-007 | генерация Python | PASS | B: test_blocks_generate (14); F: blocks/python/generator.test.ts; E: full-scenario, studios-code-blocks |
| BC-TC-008 | вложенные блоки | PASS | B: test_blocks_import, test_blocks_generate; F: blockly.test.ts (BC-TC-008) |
| BC-TC-009 | редактирование кода | PASS | E: full-scenario, studios-code-blocks; F: studios/code/code.test.ts |
| BC-TC-010 | защита ручных изменений | PASS | B: test_blocks_sync; E: studios-code-blocks «ручная правка evaluator.py (✎)» |
| BC-TC-011 | конфликт представлений | PASS | B: test_blocks_sync; E: studios-code-blocks «баннер и диалог расхождения» |
| BC-TC-012 | Source Mapping | PASS | F: sync/sync.test.ts, blockly.test.ts (BC-TC-012); docs/RESEARCH exp2 |
| BC-TC-013 | анализ функций | PASS | B: test_analysis_api::test_stateless_analyze, test_outline; test_research_datasets |
| BC-TC-014 | анализ классов | PASS | B: test_analysis_api, test_research_datasets (эталонные графы) |
| BC-TC-015 | анализ импортов | PASS | B: test_analysis_api, test_research_datasets |
| BC-TC-016 | многофайловые зависимости | PASS | B: test_research_datasets (mm_*); E: full-scenario, граф calc_engine (7 модулей, 10 связей) |
| BC-TC-017 | циклические зависимости | PASS | B: test_research_datasets (набор mm_cycles, сверка `cycles`) |
| BC-TC-018 | синтаксические ошибки | PASS | B: test_legacy_api::test_legacy_analyze_syntax_error, test_interpreter::test_syntax_error, test_blocks_import::test_syntax_error_keeps_whole_file_in_one_raw_block |
| BC-TC-019 | архитектурный граф | PASS | E: full-scenario «Architecture Map: анализ и граф модулей», studios-map-exec; F: graph.test.ts, arch.test.tsx |
| BC-TC-020 | переход к исходному коду | PASS | E: full-scenario «переход к коду (Показать в коде)», studios-map-exec |
| BC-TC-021 | корректность вычислений | PASS | B: test_interpreter (28); docs/RESEARCH exp1_execution.csv |
| BC-TC-022 | события исполнения | PASS | B: test_exec_api::test_live_stream_sse; E: studios-map-exec «live-запуск (SSE)» |
| BC-TC-023 | переменные | PASS | E: full-scenario «шаги таймлайна» (панель vars); F: exec.test.tsx |
| BC-TC-024 | воспроизводимость трассы | PASS | B: test_sandbox::test_recorded_mode_and_reproducible_across_processes; docs/RESEARCH exp6 |
| BC-TC-025 | ограничения исполнения | PASS | B: test_sandbox (таймаут, память, жёсткое завершение, отмена); R: бесконечный цикл → LimitExceeded (200000 шагов), строка 10^10 → LimitExceeded |
| BC-TC-026 | неподдерживаемые конструкции | PASS | B: test_exec_api::test_execute_unsupported; R: open/os/socket/eval/exec/globals/`__subclasses__` → `unsupported` |
| BC-TC-027 | AI Connection Manager | PASS | E: ai.mjs (AICM, вкладки, Ctrl Alt A), full-scenario (AICM из онбординга); F: aicm.test.tsx |
| BC-TC-028 | сохранение AI-профиля | PASS | B: test_ai_api::test_create_profile_kind_and_no_key_in_response; E: ai.mjs |
| BC-TC-029 | изменение модели | PASS | B: test_ai_api::test_update_profile_and_set_delete_key; E: ai.mjs «Модели» |
| BC-TC-030 | OpenRouter | PASS (частично) | B: test_ai_adapters::test_openrouter_* (имитация HTTP); R: реальная проверка подключения без генерации с неверным ключом → `invalid_key`. С настоящим ключом: BLOCKED (ключа нет) |
| BC-TC-031 | Mistral | PASS (частично) | B: test_ai_adapters::test_mistral_models_capabilities_…; живой тест test_live_mistral_models пропущен (нет ключа) |
| BC-TC-032 | OpenAI-compatible API | PASS (частично) | B: test_openai_compatible_* (имитация HTTP) |
| BC-TC-033 | Ollama | PASS (частично) | B: test_ollama_* (имитация HTTP); E: ai.mjs — профиль Ollama без ключа, честное «unreachable». Реальный Ollama: BLOCKED (нет в среде) |
| BC-TC-034 | каталог моделей | PASS | B: test_ai_api::test_models_cache_and_refresh, test_openrouter_models_pricing_normalized_to_per_million |
| BC-TC-035 | неправильный ключ | PASS | B: test_connection_test_invalid_key, test_no_retry_for_invalid_key…; R: OpenRouter 401 → `invalid_key` |
| BC-TC-036 | недоступный провайдер | PASS | B: test_connection_test_unreachable; E: ai.mjs (Ollama: unreachable) |
| BC-TC-037 | переключение профилей | PASS | B: test_switch_duplicate_delete_profiles; E: ai.mjs |
| BC-TC-038 | отсутствие секретов в экспорте | PASS | B: test_export_excludes_secrets; E: full-scenario (поддельный ключ в хранилище сервера не найден в .bcproj.zip) |
| BC-TC-039 | AI-диалог | PASS | E: ai.mjs, full-scenario (тестовый провайдер); F: assistant.test.tsx |
| BC-TC-040 | выбор контекста | PASS | B: test_context_selection_graph_diagnostics, test_context_limit_excludes_large_files |
| BC-TC-041 | предварительный просмотр changeset | PASS | E: ai.mjs, full-scenario (diff в ревью); F: changeset.test.tsx |
| BC-TC-042 | отклонение changeset | PASS | B: test_changesets::test_reject_keeps_hunks; F: changeset.test.tsx |
| BC-TC-043 | подтверждённое применение | PASS | B: test_changesets_api_flow; E: ai.mjs «принять» |
| BC-TC-044 | создание workflow | PASS | B: test_workflows_api; E: studios-agents-app |
| BC-TC-045 | валидация workflow | PASS | B: test_workflows (цикл, недостижимые узлы, типы портов, права) |
| BC-TC-046 | исполнение workflow | PASS | B: test_structured_text_analysis_runs_fully_without_ai; E: full-scenario «Agent Studio: Structured Text Analysis без AI» |
| BC-TC-047 | ошибка узла | PASS | B: test_workflows::test_node_error_stops_run, test_structured_output_schema_violation |
| BC-TC-048 | ограничения workflow | PASS | B: test_max_steps_limit, test_timeout_limit, test_max_llm_calls_limit |
| BC-TC-049 | создание UI-компонента | PASS | B: test_appbuilder::test_ui_components_and_events; E: studios-agents-app |
| BC-TC-050 | генерация UI-кода | PASS | B: test_appbuilder::test_generated_file_set, test_escaping_of_user_text |
| BC-TC-051 | создание API-маршрута | PASS | B: test_appbuilder::test_validation_route_path_and_params; E: studios-agents-app |
| BC-TC-052 | генерация FastAPI | PASS | B: test_appbuilder::test_openapi_from_model, test_appbuilder_export::test_exported_openapi_matches_model |
| BC-TC-053 | модель данных | PASS | B: test_validation_field_types_fk_and_pk, test_schema_sql_constraints |
| BC-TC-054 | preview приложения | PASS | B: test_preview_is_self_contained_and_offline; E: full-scenario, studios-agents-app (iframe sandbox без allow-same-origin) |
| BC-TC-055 | экспорт приложения | PASS | B: test_export_checks_and_zip; E: full-scenario (calc_web.zip, 15 файлов) |
| BC-TC-056 | запуск экспортированного проекта | PASS | B: test_appbuilder_export::test_bc_tc_056_exported_backend_runs_in_separate_process |
| BC-TC-057 | повреждённый проект | PASS | B: test_corrupted_manifest_and_checksum, test_integrity_detects_tampering |
| BC-TC-058 | миграция формата | PASS | B: test_legacy_v1_json_migration, test_base44_prototype_import |
| BC-TC-059 | недоступность backend | PASS | E: full-scenario шаг 9 — запросы /api обрываются, баннер «Backend недоступен.», переходы между студиями без падения, восстановление по «Повторить»; скриншот qa-24-backend-offline.png. Замечание D-O3 |
| BC-TC-060 | работа без AI | PASS | E: full-scenario (чип «AI не подключён», все студии и Structured Text Analysis без AI); B: test_llm_blocked_without_ai |
| BC-TC-061 | изоляция проектов | PASS | B: test_project_isolation, test_cross_project_access_denied, test_graph_isolation; R: `../`, абсолютные пути, `%2F` в pid → отказ |
| BC-TC-062 | безопасный импорт архивов | PASS | B: test_zip_slip_rejected, test_symlink_rejected, test_zip_bomb_rejected, test_too_many_files_rejected; R: zip-slip, абсолютный путь, symlink, бомба 300 МБ → 422, на диск ничего не записано |
| BC-TC-063 | production build | PASS | `vite build`; backend раздаёт `frontend/dist`, все e2e прогнаны на этой сборке. Сборка PyInstaller: на этапе REL — Linux локально и Windows/Linux в CI, `--self-test` OK (см. BC-TC-068) |
| BC-TC-064 | полный браузерный сценарий | PASS | E: full-scenario.mjs, 23 шага, консоль чистая |
| BC-TC-065 | регрессионное тестирование | PASS | раздел 2: pytest 489, vitest 379, 8 e2e-скриптов |
| BC-TC-066 | измерение производительности | NOT RUN | QA не перемерял. Есть данные исследования: docs/RESEARCH/results/exp7_performance.json |
| BC-TC-067 | документация запуска | FAIL | Корневой README.md — 2 строки без инструкций запуска; команды есть только в шапках e2e-скриптов и в frontend/src/README_FOUNDATION.md. Открытый дефект D-O1 |
| BC-TC-068 | релизный архив | PASS (REL) | При QA не выполнялся. На этапе REL: архивы FULL/PATCH/Release собраны, `unzip -t` и SHA-256 — OK, пакеты CI прошли самопроверку — [RELEASE_CHECK.md](../RELEASE/RELEASE_CHECK.md) |
| BC-TC-069 | переключение темы | PASS | E: foundation-smoke; visual-qa (тёмная и светлая, 96 экранов); F: state/theme.test.ts |
| BC-TC-070 | русская и английская локализация | PASS | F: i18n.test.ts (паритет ключей), studios/hub/format.test.ts; E: visual-qa en — сырых ключей нет. Исправлен D-1; остаток — D-O4 |
| BC-TC-071 | клавиатурная навигация | PASS | E: visual-qa (обход Tab, 4 экрана); ai.mjs (Ctrl Alt A, Esc) |
| BC-TC-072 | контраст и доступность | PASS | E: visual-qa, контраст по computed styles и токенам ≥ 4,5:1 (основной и вторичный текст) |
| BC-TC-073 | сохранение компоновки IDE | PASS | F: shell/layout.test.ts (BC-TC-073) |
| BC-TC-074 | UPG selection bus | PASS | F: upg/upg.test.ts (BC-TC-074) |
| BC-TC-075 | переход reveal | PASS | F: upg/upg.test.ts «reveal (BC-TC-075)»; E: full-scenario (карта → код, исполнение → строка ops.py:9) |
| BC-TC-076 | трасса старой ревизии | PASS | F: exec.test.tsx «версии файлов и сопоставление старой ревизии»; B: test_changesets::test_old_base_version_from_history |
| BC-TC-077 | частичное принятие changeset | PASS | B: test_partial_apply_only_selected_hunks_and_ai_lines; E: full-scenario («Принять 1 из 2», статус partially_applied) |
| BC-TC-078 | атомарный откат | PASS | B: test_revert_is_atomic, test_revert_conflict_if_changed_after_apply; E: full-scenario, ai.mjs |
| BC-TC-079 | конфликт ревизии changeset | PASS | B: test_apply_conflict_when_file_changed, test_changesets_api_conflict_409 |
| BC-TC-080 | назначение моделей функциям | PASS | B: test_assignments_inherit_and_override, test_assignment_params_validated_against_model; E: ai.mjs «Назначение» |
| BC-TC-081 | политика резервного провайдера | PASS | B: test_fallback_ask_then_consent, test_fallback_deny, test_fallback_allow_* , test_no_fallback_for_invalid_key |
| BC-TC-082 | согласие на передачу данных | PASS | B: test_external_requires_consent; E: ai.mjs, mobile-tablet «согласие и диалог» |
| BC-TC-083 | оценка стоимости | PASS | B: test_cost_estimate_example_from_spec, test_estimate_endpoint |
| BC-TC-084 | neverSend | PASS | B: test_never_send_patterns, test_never_send_and_secret_detection |
| BC-TC-085 | отмена AI-генерации | PASS | B: test_cancel_generation_in_gateway, test_cancel_chat_route; E: ai.mjs «стоп потокового ответа (Esc)» |
| BC-TC-086 | временное хранение ключа | PASS | B: test_session_key_lost_after_restart (адаптеры и API) |
| BC-TC-087 | удаление AI-профиля | PASS | B: test_delete_profile_removes_server_secret |
| BC-TC-088 | экспорт профилей без ключей | PASS | B: test_ai_api (GET /ai/profiles/export), test_no_key_leaks_anywhere |
| BC-TC-089 | OpenAI API | PASS (частично) | B: test_openai_models_without_prices, test_openai_stream_deltas_and_usage (имитация HTTP). Живой вызов: BLOCKED (нет ключа) |
| BC-TC-090 | Custom Provider | PASS (частично) | B: test_custom_auth_header_and_extra_headers, test_custom_headers_validation (имитация HTTP) |
| BC-TC-091 | мобильное создание проекта | PASS | E: mobile-tablet «Mob-5: создать проект calc_engine из шаблона» |
| BC-TC-092 | мобильное редактирование файлов | PASS | E: mobile-tablet «Mob-2: лист строки и правка строки», «конфликт версий» |
| BC-TC-093 | мобильные блоки | PASS | E: mobile-tablet «Mob-6: BlockListEditor» |
| BC-TC-094 | мобильная архитектурная карта | PASS | E: mobile-tablet «Mob-6: карта — DrillDownList» |
| BC-TC-095 | мобильное исполнение | PASS | E: mobile-tablet «Mob-4/6: запуск с записью, трасса, шаги» |
| BC-TC-096 | мобильный AI-диалог | PASS | E: mobile-tablet «Mob-3/7: AI с тестовым провайдером» |
| BC-TC-097 | мобильное ревью changeset | PASS | E: mobile-tablet «Mob-1/3: входящие и ревью changeset (принять N из M)» |
| BC-TC-098 | мобильный AI Connection Manager | PASS | E: mobile-tablet (лист «Подключения», проверка профиля); F: mobile/ai.test.tsx |
| BC-TC-099 | мобильный workflow | PASS | E: mobile-tablet «Mob-7: workflow списком шагов» |
| BC-TC-100 | мобильное preview | PASS | E: mobile-tablet «Mob-4: preview приложения» |
| BC-TC-101 | планшетный landscape | PASS | E: mobile-tablet (1023×768, 1024×768: все вкладки видны, переход «Приложение»); visual-qa 1023×768 |
| BC-TC-102 | планшетный portrait | PASS | E: mobile-tablet (820×1180, 768×1024); visual-qa 820×1180 |
| BC-TC-103 | адаптивные брейкпоинты | PASS | F: responsive/breakpoints.test.ts; E: visual-qa (6 размеров без переполнения) |
| BC-TC-104 | соответствие дизайн-токенам | PASS | `npm run check:tokens`; F: ds/tokens.test.ts; E: visual-qa (метрики оболочки) |
| BC-TC-105 | согласованность calc_engine | PASS | B: test_calc_engine_matches_demo_data, test_calc_engine_runs_with_zero_division_at_ops_line_9; E: full-scenario (ZeroDivisionError в ops.py:9) |
| BC-TC-106 | восстановление после ошибки | PASS | E: full-scenario шаг 9 (восстановление после потери backend); B: test_history_and_restore_as_new_revision |
| BC-TC-107 | сетевая политика AI Gateway | PASS | B: test_ssrf_blocked, test_metadata_blocked_even_with_private_allowed, test_dns_resolution_checked; R: 169.254.169.254, `::ffff:169.254.169.254`, 10.0.0.0/8, `0x7f000001`, metadata.google.internal, file://, gopher:// → запрет; редиректы выключены |
| BC-TC-108 | нет чувствительных данных в логах | PASS | B: test_chat_proposals_and_log_without_prompt, test_redact_removes_keys, test_provider_error_message_redacts_echoed_key; R: ключ не найден ни в логе uvicorn, ни в ответах API, ни открытым текстом в каталоге данных |
| BC-TC-109 | повторная установка в чистой среде | NOT RUN | Каждый e2e-прогон шёл с чистого каталога данных (первый запуск, онбординг), но переустановка пакета не проверялась |
| BC-TC-110 | от проекта до экспортированного приложения | PASS | E: full-scenario (проект → код → блоки → карта → исполнение → App Builder → export zip → экспорт и импорт проекта); B: BC-TC-056 |

Итого: 106 PASS (из них 6 «частично» — проверены только на имитации HTTP, без живого провайдера), 1 FAIL (BC-TC-067), 3 NOT RUN (066, 068, 109).

## 4. Исправленные дефекты

Пункты 1–6 из промежуточного коммита `4ad672c` перепроверены:
1. `<AiHost/>` смонтирован один раз в корневом layout (`App.tsx`). AICM открывается из онбординга (full-scenario, проверка «смонтировано ровно одно окно»). В мобильной оболочке точка входа — собственный лист «Подключения» (mobile-tablet) — **PASS**.
2. Ручки dockview не перекрывают модальные окна (`.bc-dock`: `isolation: isolate`, шкала `Z_LAYERS`). Проверка добавлена в `visual-qa.mjs` (раздел «Слои»); на регрессию она реагирует — **PASS**.
3. Run в TopBar срабатывает с первого нажатия (очередь событий + предзагрузка студии) — full-scenario — **PASS**.
4. Во всех e2e удаление проекта идёт с `?confirm=<pid>` — **PASS**.
5. Планшет 1023×768: все 6 вкладок помещаются (mobile-tablet, visual-qa) — **PASS**.
6. BC-TC-059 и BC-TC-060 — **PASS** (full-scenario).

Новые исправления этой сессии:

| № | Дефект | Исправление | Файлы |
|---|---|---|---|
| D-1 | BC-TC-070: в en-интерфейсе имена и описания шаблонов (Hub, диалог создания, мобильное создание) оставались на русском, их отдаёт backend | словарь `hub.templates.items.<id>` (ru/en) и функция `templateText()`; для неизвестного id показывается текст backend | `frontend/src/studios/hub/format.ts`, `TemplateGrid.tsx`, `dialogs.tsx`, `frontend/src/mobile/screens/Projects.tsx`, `frontend/src/i18n/ru.ts`, `en.ts`; тест `studios/hub/format.test.ts` |
| D-2 | Безопасность (CSRF): изменяющие «простые» запросы с чужой страницы (multipart `/projects/import`, POST без тела: `/ai/disable`, `/changesets/{id}/apply`, `/app/write` и др.) выполнялись: CORS закрывал только чтение ответа | `GuardMiddleware` отклоняет POST/PUT/PATCH/DELETE с чужим `Origin` (403 `forbidden_origin`). Разрешены тот же хост, `BLOCKCODE_CORS_ORIGINS` и локальные адреса на любом порту (dev-сервер Vite); запросы без `Origin` не затрагиваются | `backend/blockcode/api/app.py`, тесты `backend/tests/test_security_guard.py` (+8), `docs/API/CONTRACT.md` §0 |
| D-3 | Карта и холсты React Flow: в @xyflow 13 число в `padding` означает пиксели, поэтому `0.15` давало отступ 0. Граф упирался в края и уходил под мини-карту (calculator.ops закрыт), а при изменении размера холста не перевписывался | отступы заданы в `%`/px с запасом под мини-карту; перевписывание после измерения узлов и при изменении размера холста, пока пользователь сам не двигал вид | `frontend/src/graph/GraphCanvas.tsx`, `studios/agents/index.tsx`, `studios/app/DbDesigner.tsx`, `studios/app/BackendDesigner.tsx` |
| D-4 | Live Execution: при наличии запусков в истории центральная область и нижние вкладки писали «Запусков ещё не было» — это неправда | состояние «Запуск не выбран — откройте запуск из истории…» (ru/en) | `frontend/src/studios/exec/index.tsx`, `panels.tsx`, `parts.tsx` (`useRunList`), `i18n.ts` |
| D-5 | Code Studio: на узком редакторе (планшет 1023×768, открыта правая панель) строка состояния переносилась в 4 строки | одна строка, пояснения сокращаются многоточием, полный текст — в подсказке | `frontend/src/studios/code/code.css`, `index.tsx` |
| D-6 | e2e `ai.mjs` падал: вкладка «Журнал» есть и в AICM, и в нижнем доке (strict mode Playwright) | селекторы вкладок ограничены окном AICM | `frontend/e2e/ai.mjs` |

Дополнение к `visual-qa.mjs`: раздел 7 «Слои» (`VQA_ONLY=layers`).

## 5. Внутреннее ревью безопасности (раздел D задания)

| Пункт | Результат |
|---|---|
| Ключи в `frontend/dist` | нет. Поиск шаблонов `sk-…`, `sk-or-v1-…`, `AKIA…`, `ghp_…` нашёл только CSS-переменные Blockly (`sk-background-color…`) |
| Адрес backend по умолчанию | `127.0.0.1:8765` (`config.py`, `packaging/launcher.py`) |
| Заголовок Host (DNS rebinding) | чужой Host → 403 `forbidden_host` |
| CORS | разрешены только `BLOCKCODE_CORS_ORIGINS` (по умолчанию localhost:5173); чужому Origin нет `Access-Control-Allow-Origin`. Изменяющие запросы с чужим Origin блокируются (D-2) |
| Лимиты размера | тело 8 МиБ, импорт 50 МиБ (и для chunked) → 413; файл 2 МиБ; распаковка 200 МБ; zip-бомба по коэффициенту сжатия |
| SSRF-политика AI | см. BC-TC-107; адрес проверяется после DNS-разрешения, редиректы выключены; loopback разрешён только для локальных провайдеров |
| Импорт архивов | zip-slip, абсолютные пути, symlink, бомба → 422 без записи на диск |
| Изоляция проектов | `..`, абсолютные пути, кодированные разделители в pid и путях → отказ; доступ к чужому проекту запрещён (тесты) |
| Логи | ключ не попадает ни в лог, ни в ответы API (в том числе `/ai/profiles`). На диске ключ лежит в `ai_secrets.enc` (0600), каталог данных 0700. Ключ шифрования лежит рядом (`ai_secrets.key`, 0600): это защита от случайного раскрытия, а не от локального злоумышленника (D-O5) |
| Песочница | интерпретатор с белым списком: `open`, `os`, `socket`, `ctypes`, `importlib`, `__import__`, `eval`, `exec`, `compile`, `globals`, `vars`, `getattr`, доступ к `__class__`/`__subclasses__`/`__code__`/`gi_frame`/`tb_frame` → `unsupported` или AttributeError. Отдельный процесс с лимитами (тесты test_sandbox) |

## 6. Открытые дефекты и замечания

| № | Серьёзность | Описание |
|---|---|---|
| D-O1 | средняя | BC-TC-067: нет пользовательской документации запуска (корневой README — 2 строки). Нужны: установка, запуск backend и frontend, production-режим, переменные `BLOCKCODE_*` |
| D-O2 | высокая (релиз) | CI GitHub Actions падает на Ruff в закоммиченном `backend/research/*`, поэтому сборка пакетов Linux и Windows (PyInstaller, Inno Setup) не выполнялась. В рабочем дереве линтер чистый; нужен push и зелёный прогон CI. Работа Windows-сборки не подтверждена |
| D-O3 | низкая | BC-TC-059: баннер «Backend недоступен.» появляется только после серии повторов запросов (в e2e — до ~30 с). Интерфейс всё это время работает и не падает |
| D-O4 | низкая | BC-TC-070: русские тексты остаются в данных проекта — описание проекта, скопированное из шаблона при создании, и описания демо-workflow Agent Studio. Это пользовательское содержимое, его не переводят |
| D-O5 | низкая | Ключ шифрования серверных секретов хранится рядом с ними (оба 0600). Для локального приложения допустимо; при желании — системное хранилище ключей ОС |
| D-O6 | инфо | В песочнице не поддерживаются `str.format` и встроенная `format()` (политика интерпретатора: доступ к атрибутам через format-строки). f-строки поддерживаются. Ограничение стоит упомянуть в документации |
| D-O7 | инфо | BC-TC-030…033, 089, 090 проверены на имитации HTTP; живые тесты (`BLOCKCODE_LIVE_TESTS=1`) не запускались, ключей нет |

## 7. Отличия от дизайна

- Планшет, ландшафт 768–1023 (артборд Tab-Land): в шапке нет вкладки Hub (её роль у логотипа), а кнопка Run подписана коротко — «Запуск» (полное имя файла в подсказке). Иначе 6 вкладок не помещаются без обрезки.
- Планшет: строка состояния Code Studio выше 22–24 px (≈41 px), потому что кнопка «Анализировать проект» в touch-режиме имеет высоту 40 px (цель касания).
- Карта: «Вписать» оставляет снизу место под мини-карту (176 px), поэтому на низких холстах граф мельче, чем на артборде.
- Мобильная оболочка: AI-подключения открываются собственным листом «Подключения», а не окном AICM (по RESPONSIVE_SPEC).

## Дополнение этапа REL (2026-12-10)

- D-O2 закрыт. Причины красного CI на Windows: чтение фикстур без `encoding` (cp1252), эталонный CPython в
  исследовательском тесте запускался с `-E`, из-за чего игнорировался `PYTHONIOENCODING` и обрывался вывод
  кириллицы; проверка прав `0600` файла ключа не применима к Windows; путь к `.exe` с обратными слэшами в bash.
  Исправлено в `7cd546a`, `dd291c6`. Прогон `48607696693`: все 5 заданий зелёные, на windows-latest
  pytest — 488 passed, 3 skipped.
- BC-TC-068 — PASS, BC-TC-063 дополнен сборкой PyInstaller. Подробно — [RELEASE_CHECK.md](../RELEASE/RELEASE_CHECK.md).
- Не проверено: установка `setup.exe` на реальной Windows, `scripts/*.ps1`.

