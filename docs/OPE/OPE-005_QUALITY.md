# OPE-005 — качество, зависимости, лицензии, идентичность продукта

Исполнитель: «Качество, зависимости, лицензии, идентичность». Ветка `ope005/quality` (worktree
`/home/user/wt-quality`), база `446c049`. Дата: 2026-12-11. Среда: Linux, Python 3.13.18 (`.venv` из
lock-файлов), Node.js 22.23.5. Все числа ниже — фактические результаты команд в этой среде.

## 1. Итоги «до / после»

| Проверка | До (446c049) | После (ветка) |
|---|---|---|
| `npm audit` frontend | 4 уязвимости (2 moderate, 2 high) | 0 |
| `pip-audit` requirements.lock / requirements-dev.lock | 0 / 0 | 0 / 0 |
| Действия GitHub | `@v4/@v5` по тегу, Node 20 (TD-20) | v7.x на Node 24, закреплены по SHA |
| Аудит зависимостей в CI | нет | задание «Аудит зависимостей» |
| Ссылки в Markdown | не проверялись | `scripts/check_md_links.py`: 58 файлов, 0 битых; задание CI «Документация» |
| ESLint | не использовался | ESLint 9 + typescript-eslint + react-hooks: 23 → 4 (0 ошибок, 4 предупреждения) |
| ruff | E, F, W, I, B, UP — 0 | + C4 — 0 |
| mypy | `check_untyped_defs`, 0 ошибок | `strict = true` (кроме `warn_return_any`), 0 ошибок linux и win32 |
| TypeScript | `strict`, `noUnused*` | + `noImplicitReturns`, `noImplicitOverride` |
| `pytest -W error::ResourceWarning` | 2 failed | 0 failed |
| vulture (≥60 %, backend/blockcode) | 234 срабатывания | 5 кандидатов (остальное — белый список ложных срабатываний) |
| Циклы импортов Python (уровень модуля) | 0 | 0 |
| Циклы TS (madge) | 7 (только `import type` и `lazy(import())`) | 0 во время выполнения |
| deptry | 1 реальная (DEP001 starlette) | 0 реальных |
| gitleaks (история 43 коммитов) | 3 срабатывания (поддельные ключи) | 0 (`.gitleaksignore`) |
| THIRD_PARTY_NOTICES, SBOM, реестр | нет | есть |

## 2. Что сделано

### A. Зависимости и уязвимости

- **react-router-dom 6.30.6 → 7.18.7** (react-router 7.18.7): GHSA-wrjc-x8rr-h8h6, GHSA-337j-9hxr-rhxg,
  GHSA-7m2v-44vx-v55w, GHSA-x8j4-g9rr-8j87. Флаги `future.v7_*` удалены (`App.tsx`, `ai/testing.tsx`,
  тесты Hub и Onboarding): в v7 это поведение по умолчанию. Пакет `react-router-dom` оставлен (в v7 он
  реэкспортирует `react-router`), чтобы не трогать импорты в ~35 файлах.
- **dompurify 3.4.17 → 3.5.1** через `overrides` (`monaco-editor > dompurify ^3.5.1`): monaco-editor 0.58.0 —
  последняя версия; `npm audit fix --force` (откат на 0.53) отвергнут.
- pip-audit 2.10.1: runtime-lock, dev-lock, установленное `.venv`, pyinstaller 6.22.3 — уязвимостей нет.
- **CI** (`.github/workflows/ci.yml`): checkout 7.0.1, setup-python 7.1.0, setup-node 7.2.0,
  upload-artifact 7.0.2 (Node 24, закрывает TD-20), закрепление по SHA с версией в комментарии;
  `permissions: contents: read` на уровне workflow сохранено (задания не требуют других прав).
  Новые задания: «Аудит зависимостей» (`npm audit --omit=dev --audit-level=high` — блокирующий, полный
  `npm audit` — отчёт, `pip-audit -r backend/requirements.lock` — блокирующий) и «Документация» (ссылки).
  Шаг `npm run lint` в задании Frontend.
- **Dockerfile**: базовые образы закреплены по дайджесту (`node:22-bookworm-slim@sha256:bb1b…`,
  `python:3.12-slim@sha256:5b5f…`, дайджесты получены с mirror.gcr.io), в образ копируется
  THIRD_PARTY_NOTICES.md. Non-root (`uid 10001`) и HEALTHCHECK уже были. `docker-compose.yml` не менялся.
- Таблица уязвимостей и процедура: [docs/SECURITY/DEPENDENCY_AUDIT.md](../SECURITY/DEPENDENCY_AUDIT.md).

### B. Лицензии

- `scripts/third_party_notices.py` строит по установленным пакетам **THIRD_PARTY_NOTICES.md** (корень) и
  **docs/LEGAL/DEPENDENCIES.csv**: 77 production-пакетов npm (из них 25 — только Node.js, дерево jsdom,
  которое Blockly требует вне браузера; 7 — только типы) и 20 пакетов PyPI из `requirements.lock`.
  Copyright берётся из текстов лицензий; если строки нет — автор из метаданных с пометкой (saxes, certifi,
  cffi); у `react-compiler-runtime` 1.0.0 нет ни файла лицензии, ни автора — так и указано. Режим `--check`.
- **SBOM CycloneDX 1.6**: `docs/LEGAL/sbom/frontend.cdx.json` (`@cyclonedx/cyclonedx-npm` 7.0.1,
  `--omit dev`, 83 компонента), `docs/LEGAL/sbom/backend.cdx.json` (`cyclonedx-py` 9.0.2 по чистому
  окружению из `requirements.lock` без pip, 20 компонентов).
- **docs/LEGAL/ASSETS.md**: шрифты (IBM Plex Sans, JetBrains Mono — OFL-1.1; Codicon из Monaco), иконки
  (lucide — ISC), `public/blockly-media` (12 файлов, побайтово совпадают с `blockly/media`, Apache-2.0),
  встроенные SVG проекта, знак продукта. `vite.svg`/`react.svg` в репозитории нет.
- Копилефт и распространение: elkjs `EPL-2.0 OR GPL-3.0-or-later` (выбран EPL-2.0, без изменений),
  dompurify `MPL-2.0 OR Apache-2.0` (Apache-2.0), certifi MPL-2.0 (без изменений), шрифты OFL.
  **PyInstaller**: GPL-2.0-or-later с Bootloader Exception (проверено по `COPYING.txt` пакета 6.22.3) —
  распространять собранный exe можно на любых условиях. **Inno Setup**: `license.txt` разрешает
  использование, в том числе коммерческое, с сохранением copyright; на сайте авторы *просят*
  коммерческих пользователей купить лицензию — решение за владельцем. GPL/AGPL-зависимостей в
  поставке нет.
- **Сборки**: `packaging/build.py` кладёт THIRD_PARTY_NOTICES.md в `dist/BlockCode-AI/`
  (проверено: файл есть в каталоге и в zip, `--self-test` — OK); установщик берёт его вместе с каталогом,
  в меню «Пуск» добавлен ярлык «Сведения о стороннем ПО». Лицензия проекта не назначалась.

### C. Engineering Quality Audit

- **ESLint 9** (flat config) — `frontend/tools/lint/` со своим `package-lock.json`: typescript-eslint 8.75
  требует JS API TypeScript ≤ 6.0, а проект собирается TypeScript 7.0.2, у которого JS API нет (общий
  `node_modules` даёт ERESOLVE по peer-зависимости). Набор: `@eslint/js` recommended,
  `typescript-eslint` recommended, `react-hooks/rules-of-hooks: error`, `exhaustive-deps: warn`.
  `npm run lint` (`frontend/scripts/lint.mjs`) при первом запуске выполняет `npm ci` в `tools/lint`.
  Исправлено: выражение-оператор в `toggleFile` (changeset), лишнее экранирование в
  `injectPreviewBridge`, неиспользуемая переменная в `check-tokens.mjs`; управляющие символы в
  регулярных выражениях генератора Python помечены как намеренные; `?? []` в зависимостях хуков
  (AICM, ModelsTab, QuickSwitch, панель файлов) обёрнуты в `useMemo`; намеренно неполные зависимости в
  `ds/`, `shell/`, `upg/` помечены с причиной. Оставлены 4 предупреждения в `studios/` (agents, blocks,
  code, hub) — файлы других исполнителей, все намеренные.
- **ruff**: добавлен C4 (0). SIM оценён: 22 замечания (11 SIM105, 7 SIM102, 2 SIM114, SIM108, SIM117) —
  стилистика, дефектов нет; не включён, чтобы не править 13 файлов других исполнителей в параллельной
  работе (идея для 2.1). **C901**: 47 функций в `backend/blockcode` сложнее 10, 7 — сложнее 25;
  максимум `appbuilder/model.py::validate_app_model` — 86 (линейный список проверок, рефакторинг
  отложен: область App Builder). Также `_read_zip` 31, `_check_module` 31, `validate_logic` 29.
- **mypy**: `strict = true`, `warn_return_any = false` — 0 ошибок (66 файлов, linux и win32). С
  `warn_return_any` — 9 `no-any-return`: динамическая диспетчеризация `getattr(self, "_e_" + …)` в
  `blocks/`, `fetchone()` в `storage/projects.py`, `storage/changesets.py`, одно место в интерпретаторе.
- **TypeScript**: добавлены `noImplicitReturns` (0) и `noImplicitOverride` (8 `override` в трёх
  компонентах-классах). Оценка: `noUncheckedIndexedAccess` — 231 ошибка, `exactOptionalPropertyTypes` —
  225, `noPropertyAccessFromIndexSignature` — 317 (не включены).
- **Мёртвый код**: vulture — удалены `UPGGraph.node_map`, `runs.result_to_json`,
  `gateway.active_requests`, `secrets.redact_known` (только определения). Белый список ложных
  срабатываний — `scripts/vulture_whitelist.py`. Оставшиеся кандидаты (области других исполнителей):
  `errors.Forbidden` (вероятно понадобится облачному режиму), `storage/projects.save_graph`,
  `workflows/engine.wait_run`, `workflows/nodes.node_type`, `appbuilder/store.ensure_demo_app`.
  knip: удалён `shell/StudioPlaceholder.tsx` (заглушка не используется, TD-15 — исправлен
  `README_FOUNDATION.md`) и неиспользуемые строки «студия подключается в следующем инкременте»,
  «мобильная студия в разработке» (ru/en). Не используется `src/api/index.ts` (barrel) — оставлен;
  87 неиспользуемых экспортов и 43 типа — публичные barrel-модули, не удалялись.
- **Циклические импорты**: Python — `scripts/check_import_cycles.py`: 0 циклов уровня модуля; 1 цикл через
  импорт внутри функции (`appbuilder.logic ↔ appbuilder.model`, намеренный, с `TYPE_CHECKING`).
  TS — madge 8: 7 циклов, все через `import type` и `lazy(() => import(...))` (студии ↔ StudioWorkspace);
  без них — 0.
- **Обработка ошибок**: `routes_exec` — внутренняя ошибка потокового запуска теперь пишется в журнал
  (`log.exception`), клиент по-прежнему получает обобщённое сообщение. Найдено и не изменено:
  `storage/projects._try_analyze` молча глотает ошибку анализа (`except Exception: pass`, граф помечается
  устаревшим) — стоит добавить журнал (файл другого исполнителя); `core/sandbox` — `except Exception: pass`
  при отправке в закрытый канал дочернего процесса (обосновано).
- **Ресурсы**: `pytest -W error::ResourceWarning -W error::pytest.PytestUnraisableExceptionWarning` —
  2 падения из-за тестов (незакрытое соединение SQLite `:memory:` в `test_appbuilder`, незакрытый stdout
  процесса в `test_appbuilder_export`) → исправлено, 489 passed. Утечек в коде приложения не найдено.
- **Блокирующие вызовы в async**: `ai/chat.chat_events` собирал контекст (файлы и граф из SQLite) в цикле
  событий → `asyncio.to_thread`. Остаются короткие синхронные обращения к SQLite в async-маршрутах AI
  (`profiles.get_profile`, `add_log`) — миллисекунды, под общей блокировкой.
- **Неиспользуемые зависимости**: deptry — `starlette` импортировался напрямую, не будучи объявленной
  зависимостью → `fastapi.concurrency.run_in_threadpool`. `uvicorn`, `pytest`, `ruff`, `mypy` —
  ложные срабатывания (запускаются как программы). knip — неиспользуемых npm-зависимостей нет.
- **Секреты**: gitleaks 8.30.0 по истории (43 коммита) и каталогу: 3 срабатывания, все — заведомо
  поддельные значения (`test_ai_adapters.py` — проверка детектора секретов, `test_import_export.py` —
  исключение секретов из экспорта, датасет `research/datasets/ai_cases/secrets_project`). Внесены в
  `.gitleaksignore` с пояснением. Реальных ключей не найдено.
- **Ссылки**: `scripts/check_md_links.py` (файлы и якоря GitHub) — 0 битых ссылок; добавлен в CI,
  `scripts/test.sh` и `test.ps1`.

### D. Идентичность и гигиена

- `frontend/package.json`: description, author «Александр Сухарев (Sukharev Engineering Lab)», homepage,
  repository. `backend/pyproject.toml`: описание, `authors`, `maintainers`, `project.urls`. Email не указан.
- `frontend/index.html`: meta description, author, application-name, theme-color (тёмная `#141619`,
  светлая `#f4f5f7` — фон из токенов). Значок вкладки (`favicon.svg`) и манифест PWA делает исполнитель
  «Сайт и PWA»: в его worktree favicon уже построен по знаку из дизайна (`Hub-Main.dc.html`: четыре
  квадрата `--acc`/`--ai`), поэтому здесь `<link rel="icon">` не трогался, чтобы не было конфликта.
- Windows: `packaging/build.py` создаёт VERSIONINFO для PyInstaller (`--version-file`: CompanyName
  «Sukharev Engineering Lab», ProductName «BlockCode AI», FileDescription, FileVersion/ProductVersion
  `2.0.0-rc.1` → (2, 0, 0, 1), LegalCopyright «© Александр Сухарев, Sukharev Engineering Lab»). Файл
  разобран парсером PyInstaller на Linux; встраивание в exe проверяется только в CI Windows.
  `installer.iss`: AppCopyright, VersionInfoCompany/ProductName/Description/TextVersion.
- Production-чанк `settings` содержал весь `package.json` (списки зависимостей) — теперь импортируется
  только `version`.
- **Упоминания**: Base44 — только история разработки и импорт прототипа (`legacy_base44`), оставлены;
  Claude/Anthropic — CLAUDE.md, AGENTS.md, происхождение дизайна (Claude Design), id модели в тесте
  AICM; OpenAI — поддерживаемый провайдер. Ничего не удалялось.
- **Остатки**: `vite.svg`/`react.svg` нет; фиктивных TODO в коде нет (TODO только в учебном шаблоне
  проекта); тестовые помощники (`ai/testing.tsx`, `FAKE_KEY`) в production-сборку не попадают
  (проверено по `dist`). Значок «blocked» узла Agent Studio переведён (`status.blocked`).
- **Английские фрагменты в ru-интерфейсе** (не исправлены — файлы App Builder и мобильной версии других
  исполнителей): `label="Device"` (`studios/app/UiDesigner.tsx:427`, `PreviewExport.tsx:89`),
  `aria-label="status"` (`ApiDesigner.tsx:172`), `aria-label="name"` (`studios/app/index.tsx:255`),
  `aria-label="code"` (`mobile/screens/Code.tsx:249`). Остальные латинские строки словарей — термины
  (UPG, OpenAPI, Human Approval, changeset).

## 3. Регрессия (финальный прогон на ветке)

Прогон 2026-12-11 на коммите `841781b`:

| Проверка | Команда | Результат |
|---|---|---|
| ruff | `.venv/bin/python -m ruff check backend` | All checks passed |
| mypy linux | `cd backend && ../.venv/bin/python -m mypy blockcode` | 66 файлов, 0 ошибок (strict) |
| mypy win32 | `… mypy blockcode --platform win32` | 66 файлов, 0 ошибок |
| pytest | `cd backend && ../.venv/bin/python -m pytest -p no:cacheprovider -o addopts= -q` | 489 passed, 2 skipped (живые AI-тесты), 1 warning (TD-16) |
| pytest + ResourceWarning | то же с `-W error::ResourceWarning -W error::pytest.PytestUnraisableExceptionWarning` | 489 passed, 2 skipped |
| tsc | `cd frontend && npx tsc -b` | без ошибок |
| vitest | `npx vitest run` | 34 файла, 379 тестов — passed |
| check:tokens | `npm run check:tokens` | ок (278 файлов) |
| ESLint | `npm run lint` | 0 ошибок, 4 предупреждения |
| vite build | `npx vite build` | собран |
| npm audit | `npm audit` | 0 |
| e2e на production-сборке | 8 скриптов `frontend/e2e/*.mjs`, свой backend на :8841, чистый каталог данных, тестовый AI-провайдер, Chromium 1243 | 8/8 OK в первом полном прогоне; во втором — 7/8: `mobile-tablet` упал по тайм-ауту клика `m-step-prev` (кнопка ещё недоступна); три повторных запуска `mobile-tablet` — OK. Нестабильность ожидания в сценарии, связь с изменениями ветки не установлена |
| desktop (Linux) | `packaging/build.py --version 2.0.0-rc.1`, `BlockCode-AI --self-test --port 8842` | SELF-TEST OK; THIRD_PARTY_NOTICES.md в каталоге и zip |
| ссылки | `python scripts/check_md_links.py` | 59 файлов, 0 битых |
| лицензии | `python scripts/third_party_notices.py --check` | актуальны |

## 4. Что не проверено

- Встраивание VERSIONINFO в exe, установщик с новыми полями и кодировкой `.iss` (UTF-8 без BOM, как и
  раньше) — только в CI Windows.
- Сборка Docker-образа с закреплёнными дайджестами: Docker daemon в среде недоступен; пакеты ОС в
  образах не сканировались.
- Новые задания CI (аудит, документация, lint) не запускались на GitHub — push не выполнялся.
- Лицензия значков Codicon (Monaco) — по пакету не подтверждена (в пакете нет отдельного файла).

## 5. Конфликты с другими исполнителями (вероятные)

- `frontend/package.json`, `frontend/package-lock.json` — исполнитель «Сайт и PWA» (зависимости PWA):
  после слияния выполнить `npm install` и проверить `npm audit`.
- `packaging/build.py` — «Сайт» добавляет `website/dist`; правки в разных местах файла.
- `frontend/index.html` — «Сайт» меняет `<link rel="icon">`; мои строки вставлены после `<meta charset>`.
- `frontend/src/App.tsx` (удалены `ROUTER_FUTURE` и `future`), `frontend/src/i18n/ru.ts`, `en.ts`
  (удалены 4 ключа), `studios/blocks/index.tsx` не трогался.
- `backend/blockcode/ai/chat.py`, `ai/secrets.py`, `ai/gateway.py` — «Облако» (изоляция пользователей).
- `backend/pyproject.toml` — mypy strict: новый код других веток должен проходить `strict`
  (типизированные функции); при ошибках после слияния — дотипизировать, а не ослаблять.
- `THIRD_PARTY_NOTICES.md`, `docs/LEGAL/*` — после слияния всех веток перегенерировать:
  `python scripts/third_party_notices.py` и SBOM (команды — раздел 2.B).

## 6. Предлагаемые строки RCM

| ID | Описание | Статус | Доказательство |
|---|---|---|---|
| RQ-035-06 | Проверка зависимостей | VERIFIED | `npm audit` 0, `pip-audit` 0; CI «Аудит зависимостей»; docs/SECURITY/DEPENDENCY_AUDIT.md |
| OPE5-Q-01 | THIRD_PARTY_NOTICES и реестр зависимостей с лицензиями и copyright | VERIFIED | THIRD_PARTY_NOTICES.md, docs/LEGAL/DEPENDENCIES.csv, `scripts/third_party_notices.py --check` |
| OPE5-Q-02 | SBOM CycloneDX frontend и backend | VERIFIED | docs/LEGAL/sbom/*.cdx.json |
| OPE5-Q-03 | Перечень шрифтов и графических ресурсов | VERIFIED | docs/LEGAL/ASSETS.md |
| OPE5-Q-04 | Сведения о стороннем ПО в desktop-сборке и Docker | PARTIAL | Linux: файл в `dist/BlockCode-AI/` и zip, `--self-test` OK; Windows-установщик и Docker не собирались |
| OPE5-Q-05 | ESLint в проекте и CI | VERIFIED | `npm run lint`: 0 ошибок, 4 предупреждения; шаг CI |
| OPE5-Q-06 | Проверка относительных ссылок документации в CI | VERIFIED | `scripts/check_md_links.py`: 0 битых |
| OPE5-Q-07 | Метаданные продукта (package.json, pyproject, index.html, VERSIONINFO, installer) | PARTIAL | файлы в ветке; VERSIONINFO в exe — только CI Windows |
| OPE5-Q-08 | Действия CI актуальны и закреплены по SHA | IMPLEMENTED_NOT_VERIFIED | ci.yml; прогон на GitHub не выполнялся |
| OPE5-Q-09 | Аудит качества: mypy strict, ResourceWarning, циклы, мёртвый код, секреты | VERIFIED | этот отчёт, раздел 1 |

## 7. Идеи для 2.1

- Включить ruff SIM (22 замечания) и снизить C901 у `validate_app_model` (86) разбиением на проверки.
- Включить `warn_return_any` (9 мест: `cast` для `fetchone()` и диспетчеризации).
- `noUncheckedIndexedAccess` (231 ошибка) поэтапно по модулям.
- CI ставит backend из диапазонов `pyproject.toml`, а аудит идёт по lock-файлу: ставить в CI из
  `requirements*.lock`, тогда проверяется ровно то, что тестируется; `third_party_notices.py --check` в CI.
- Значок exe (`--icon`, `.ico` из знака продукта), подпись бинарников.
- Dependabot для `github-actions`, npm и pip (настройка репозитория — по согласованию с владельцем).
- Сканирование образа Docker (trivy) в CI.
- `pytest -W error::ResourceWarning` в настройках pytest.
