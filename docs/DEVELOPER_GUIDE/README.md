# Руководство разработчика BlockCode AI 2.0 (2.0.0-rc.1)

Для инженеров и ИИ-агентов, которые развивают проект. Правила работы — [CLAUDE.md](../../CLAUDE.md),
[AGENTS.md](../../AGENTS.md), [CONTRIBUTING.md](../../CONTRIBUTING.md). Архитектура —
[ARCHITECTURE.md](../../ARCHITECTURE.md). Контракт API — [docs/API/CONTRACT.md](../API/CONTRACT.md).

## 1. Окружение

| Компонент | Версия |
|---|---|
| Python | 3.12+ (CI: 3.12; локальная разработка велась на 3.13) |
| Node.js | 22 (CI, Dockerfile) |
| ОС | Linux проверен; Windows — только через CI (сейчас красный, TD-1) |

```bash
scripts/install.sh            # .venv + requirements-dev.lock + backend (-e, --no-deps) + npm ci
scripts/install.sh --prod     # то же + сборка frontend/dist
scripts/run.sh dev            # Vite :5173 (прокси /api → :8765) + uvicorn --reload :8765
```

Переменные окружения — [.env.example](../../.env.example); `scripts/run.sh` читает `.env` из корня.

## 2. Структура репозитория

```
backend/
  blockcode/            приложение (пакеты описаны в ARCHITECTURE.md §3)
  tests/                pytest; fixtures/ — датасеты исследования и фикстуры импорта
  research/             эксперименты (python -m research.run_all)
  pyproject.toml        зависимости (диапазоны), настройки ruff, mypy, pytest
  requirements.lock     точные версии runtime; requirements-dev.lock — + инструменты
frontend/
  src/                  React + TypeScript (модули — ARCHITECTURE.md §4)
  e2e/                  сценарии Playwright как node-скрипты (*.mjs)
  scripts/check-tokens.mjs  запрет «сырых» цветов и размеров вне токенов
packaging/              launcher.py, build.py (PyInstaller), windows/installer.iss (Inno Setup)
scripts/                install/run/test (.sh и .ps1)
docs/                   API, DECISIONS, OPE, QA, RESEARCH, DESIGN, USER_GUIDE, DEVELOPER_GUIDE, RELEASE
.github/workflows/ci.yml  CI: Backend (ubuntu, windows), Frontend, Пакет (linux, windows)
```

## 3. Соглашения

- Язык комментариев, docstring, сообщений коммитов, документации — русский.
- JSON на проводе — snake_case (ADR-007); ошибки — `{"error":{"code","message","details"}}`.
- Изменение API: сначала `docs/API/CONTRACT.md`, затем backend, затем `frontend/src/api/types.ts`.
- Новые таблицы — через `register_schema(name, ddl)` в модуле своей подсистемы (ADR-008). Связанные
  изменения — в одном `transaction()`.
- Пользовательский код — только через `core.sandbox.run_isolated` (ADR-013).
- AI-вызовы — только через `ai.gateway`; изменения файлов от AI — только через changeset.
- Frontend: только токены (`npm run check:tokens`), строки интерфейса в `ru` и `en`, доки — dockview.
- Демо-данные помечаются как демо; недоступная интеграция → статус `blocked`, не имитация.

## 4. Как расширять

### 4.1. Новый блок
1. Добавить описание в `backend/blockcode/blocks/vocabulary.py` (функция `_b(type, category, shape, python, …)`).
   Это источник истины.
2. Перегенерировать JSON: `cd backend && ../.venv/bin/python -m blockcode.blocks.vocabulary`, затем
   скопировать `backend/blockcode/blocks/vocabulary.json` в `frontend/src/studios/blocks/vocabulary.json`.
   Совпадение проверяют `test_vocabulary_json_in_sync_with_module` (pytest) и `blockly.test.ts` (vitest;
   там же зафиксированы числа: 60 типов, 15 категорий — обновите их).
3. Python → блоки: `blocks/py2blocks.py`; блоки → Python: `blocks/blocks2py.py` (эталон) и
   `frontend/src/studios/blocks/python/generator.ts` (клиентский генератор с source map).
4. Регистрация в Blockly: `frontend/src/studios/blocks/blockly/defs.ts`, `toolbox.ts`.
5. Тесты: круговое преобразование в `tests/test_blocks_import.py` / `test_blocks_generate.py`,
   `generator.test.ts`. Таблица поддерживаемых конструкций — `docs/BLOCKS_VOCABULARY.md`.

### 4.2. Новый тип узла workflow
1. `backend/blockcode/workflows/nodes.py` — добавить `NodeType` в `NODE_TYPES` (порты, параметры, флаг LLM).
2. `workflows/engine.py` — метод `_n_<тип в нижнем регистре, пробелы → _>`; диспетчер находит его по имени.
   Учитывайте лимиты (`remaining_s`, счётчик LLM) и отмену.
3. `workflows/validate.py` — проверки параметров. `workflows/upg_contrib.py` — вклад в UPG, если нужен.
4. Frontend получает типы с `GET /api/v2/workflows/node-types`; иконку и цвет — в
   `frontend/src/studios/agents/model.ts` / `AgentNode.tsx`, строки — в `studios/agents/i18n.ts`.
5. Тесты — `tests/test_workflows.py`, `agents.test.tsx`.

### 4.3. Новый AI-провайдер
1. Если API совместим с OpenAI chat — подкласс в `ai/providers/hosted.py` (`provider`, `default_base_url`,
   `docs_url`); иначе — подкласс `BaseAdapter` (`ai/providers/base.py`): список моделей, генерация,
   поток, нормализация ошибок.
2. Зарегистрировать в `ADAPTERS` (`ai/providers/__init__.py`) и в `ProviderKind` (`ai/models.py`);
   внешние провайдеры — в `EXTERNAL_PROVIDERS`.
3. Сетевые адреса проверяются `ai/netpolicy.py` — не обходите его.
4. Тесты — офлайн, через `httpx.MockTransport` (`tests/test_ai_adapters.py`). Живые — только с маркером
   `live` и согласия владельца.
5. Frontend: форма AICM берёт список из `GET /ai/providers`; подписи — `frontend/src/ai/i18n.ts`.

### 4.4. Новая студия
1. `StudioId` — `frontend/src/state/types.ts`; метаданные (иконка, горячая клавиша) — `shell/studios.ts`.
2. Ленивая загрузка — `shell/StudioWorkspace.tsx` (`lazy(() => import('../studios/<x>'))`, default-экспорт).
3. Боковые панели — `registerDockPanel` / `registerBottomTab` (`shell/dockRegistry.ts`).
4. Команды и сочетания — `useCommand({ id, title, keybinding, run })`.
5. Выбор и переходы — `upg/selection.ts` и `upg/reveal.ts`.
6. Строки — `ru` и `en`; стили — только токены из `ds/tokens.css`.

### 4.5. Новый маршрут API
Добавьте его в соответствующий `api/routes_*.py` (все подключаются с префиксом `/api/v2` в `api/app.py`),
опишите в `CONTRACT.md`, используйте `ApiError` для ошибок, добавьте тест в `tests/test_*_api.py`.
Изменяющие методы автоматически проходят проверку Origin (ADR-015).

## 5. Тесты

```bash
scripts/test.sh                 # всё, как в CI (≈ 2 мин на Linux)
scripts/test.sh backend         # ruff, mypy (linux и --platform win32), pytest
scripts/test.sh frontend        # tsc, vitest, check:tokens, vite build
```

- pytest: `addopts = -q` в `pyproject.toml` скрывает итоговую строку; используйте `-o addopts=`.
  Результат на 2026-12-10: 489 passed, 2 skipped (пропущены живые AI-тесты).
- vitest: 34 файла, 379 тестов.
- Живые AI-тесты: `BLOCKCODE_LIVE_TESTS=1 pytest tests/test_ai_live.py -m live -s` — только бесплатные
  списки моделей OpenRouter и Mistral, только с ключами и согласия владельца.
- Тестовый AI-провайдер (`BLOCKCODE_ENABLE_TEST_PROVIDER=1`) — эхо-провайдер для автотестов; в UI помечен
  как тестовый. Не используйте его как доказательство работы реального провайдера.

## 6. E2E

8 сценариев в `frontend/e2e/`: `foundation-smoke`, `studios-code-blocks`, `studios-map-exec`,
`studios-agents-app`, `ai`, `mobile-tablet`, `full-scenario`, `visual-qa`. Это node-скрипты на
`@playwright/test`/Chrome, а не тесты `playwright test` (`npm run e2e` не настроен — TD-8).

```bash
scripts/test.sh e2e     # каждый сценарий на своём каталоге данных и тестовом AI-провайдере
```

Нужен Chrome: путь в `CHROME` (по умолчанию `/usr/bin/google-chrome`), адрес backend — `BC_URL`.
Скриншоты сохраняются в `frontend/e2e/screens/` (в Git не входят).

## 7. CI

`.github/workflows/ci.yml`, запускается на push в `main` и `development/**`, на теги `v*`, PR и вручную.

| Задание | Что делает |
|---|---|
| Backend (ubuntu, windows) | `pip install -e "backend[dev]"`, ruff, mypy, pytest |
| Frontend (ubuntu) | `npm ci`, tsc, vitest, check:tokens, build |
| Пакет (linux, windows) | после Backend и Frontend: vite build, PyInstaller (`packaging/build.py`), `--self-test`, Inno Setup (Windows), SHA256SUMS, артефакты `blockcode-ai-<target>` |

Состояние на HEAD `6e254f0` (прогон 48595848192): Frontend и Backend ubuntu — зелёные, Backend windows —
красный (TD-1), Пакет не запускался. CI ставит backend из диапазонов `pyproject.toml`, а не из lock-файлов.

## 8. Сборка настольного пакета и обновление зависимостей

```bash
(cd frontend && npm ci && npx vite build)
.venv/bin/python -m pip install pyinstaller
.venv/bin/python packaging/build.py --version 2.0.0-rc.1     # dist/BlockCode-AI/ и архив
dist/BlockCode-AI/BlockCode-AI --self-test                    # ожидается SELF-TEST OK
```

Установщик Windows собирается только в CI (Inno Setup, `packaging/windows/installer.iss`) и называется
`BlockCode-AI-<версия>-windows-x64-setup.exe`.

Обновление зависимостей:
1. Backend: изменить диапазон в `backend/pyproject.toml`, установить в чистый venv, перегенерировать
   `requirements.lock` (`pip freeze` без самого `blockcode`) и `requirements-dev.lock`.
2. Frontend: `npm install <пакет>@<версия>` → обновится `package-lock.json`; затем `npm audit`.
3. Прогнать `scripts/test.sh` и e2e. Зафиксировать причину обновления в CHANGELOG.

## 9. Правила обработки дефектов

1. **Регистрация.** Каждый дефект получает идентификатор: `D-O<n>` — открытые после QA (HANDOFF §3),
   `D<n>` — найденные исследованием, `I-<n>` — проблемы установки. Указываются шаги воспроизведения,
   ожидаемый и фактический результат, окружение, серьёзность.
2. **Серьёзность.** Высокая — потеря данных, нарушение безопасности, невозможность установки или релиза;
   средняя — функция работает неверно, есть обход; низкая — неудобство; инфо — ограничение, требующее
   документации.
3. **Сначала тест.** Исправление начинается с теста, который воспроизводит дефект и падает.
4. **Минимальное исправление** в той подсистеме, где причина. Обходы в другом слое не допускаются без ADR.
5. **Проверка.** Прогнать проверки затронутой части (§5), для UI — соответствующий e2e. Указать фактический
   результат в описании изменения.
6. **Документирование.** Обновить CHANGELOG, HANDOFF (таблица открытых проблем), при необходимости RCM
   (статус требования) и OPE-документ подсистемы.
7. **Безопасность.** Уязвимости обрабатываются по [SECURITY.md](../../SECURITY.md), без публичного описания
   до исправления.
8. **Запрещено** закрывать дефект без проверки, выдавать mock-проверку за проверку реального сервиса,
   ослаблять тест ради зелёного CI.

## 10. Реестр технического долга

| ID | Область | Описание | Последствие | Источник |
|---|---|---|---|---|
| TD-1 | CI / тесты | `read_text()` без `encoding` в `tests/test_blocks_import.py:330–331`, `test_blocks_generate.py:45–46,56–57,148,155`, `test_appbuilder_export.py:57` | CI Windows красный, «Пакет» не запускается, exe нет | прогон 48595848192 |
| TD-2 | AI | Реальные провайдеры и Ollama не проверены; адаптеры проверены только на имитации HTTP | Критерий RQ-047-22 BLOCKED, BC-TC-030…033, 089, 090 PARTIAL | QA_REPORT, D-O7 |
| TD-3 | Зависимости | `npm audit`: 4 уязвимости (2 moderate, 2 high): dompurify ≤3.4.18 через monaco-editor ≥0.54, react-router 6.x; `pip-audit` в CI нет | RQ-035-06 PARTIAL | INSTALL_CHECK |
| TD-4 | Хранение | `.bcproj.zip` не содержит workflows, модели App Builder, историю запусков и журнал ревизий | RQ-033-03 NOT_IMPLEMENTED | `storage/archive.py` |
| TD-5 | Хранение | Нет ALTER-миграций (все схемы версии 1); снимки файлов без ограничения количества | Рост БД, сложность изменения схемы | `docs/OPE/STORAGE.md` |
| TD-6 | Шаблоны | `ai_agent` содержит `.blockcode/workflows/code_helper.json` с типами узлов в нижнем регистре → `validate_workflow` даёт `unknown_type` | Файл шаблона не импортируется как workflow | проверка кода |
| TD-7 | Безопасность | Узел API Request проверяет хост по списку, но не проверяет IP после DNS | Возможен обход через DNS на внутренний адрес | `workflows/validate.py`, `engine.py` (`_n_api_request`) |
| TD-8 | Тесты | `npm run e2e` (`playwright test`) без конфигурации; e2e — node-скрипты с жёстким путём Chrome по умолчанию | Неочевидный запуск e2e | `package.json` |
| TD-9 | Анализ | Recall рёбер CALLS 0,6222; повторный анализ проекта целиком, без инкрементального обновления | Карта неполна; время анализа больших проектов | RESEARCH_REPORT |
| TD-10 | Исполнение | Подмножество Python (нет `str.format`/`format()`, ограниченные импорты); на Windows нет `rlimit` | Часть программ не запускается; на Windows только тайм-аут и отдельный процесс | EXECUTION_ENGINE, D-O6 |
| TD-11 | Исполнение | Пауза Live Execution не реализована (кнопка отключена с пояснением) | RQ-022-02 NOT_IMPLEMENTED | `studios/exec` |
| TD-12 | Безопасность | Ключ Fernet хранится рядом с `ai_secrets.enc` (оба 0600) | Защита ключей держится на правах ФС | D-O5 |
| TD-13 | UI | Баннер «Backend недоступен» появляется после серии повторов (до ~30 с) | Позднее оповещение | D-O3 |
| TD-14 | Производительность | Чанк monaco ≈ 4,1 МБ | Долгая первая загрузка | vite build |
| TD-15 | Документация | `frontend/src/README_FOUNDATION.md` упоминает `StudioPlaceholder` как действующую заглушку | Путаница для нового разработчика | проверка кода |
| TD-16 | Тесты | Предупреждения об устаревании Starlette TestClient | Поломка при обновлении Starlette | вывод pytest |
| TD-17 | Релиз | Нет архивов FULL/PATCH/Release и итогового инженерного отчёта | RQ-046-01/04/05, BC-TC-068 NOT_IMPLEMENTED | раздел 46 задания |
| TD-18 | Платформы | Windows (exe, `.ps1`, песочница) и реальные мобильные устройства не проверены | RQ-044-05 BLOCKED; мобильная версия проверена эмуляцией | INSTALL_CHECK, QA_REPORT |
| TD-19 | Тесты | Часть функций проверена только e2e или вручную, без модульных тестов | Регрессии ловятся поздно | RCM (IMPLEMENTED_NOT_VERIFIED, 9 строк) |
| TD-20 | CI | Предупреждения об устаревании Node 20 в `actions/*@v4/@v5` | Поломка CI после отключения Node 20 | лог CI |

Приоритет закрытия для релиза 2.0.0: TD-1 → TD-17 → TD-18 → TD-2 → TD-3. Остальное — ROADMAP.md.
