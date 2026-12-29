# CHANGELOG — BlockCode AI

Формат — по мотивам [Keep a Changelog](https://keepachangelog.com/ru/1.1.0/). Версии — SemVer
(release candidate обозначается `-rc.N`).

## [Не выпущено] — после 2.0.0-rc.3 (2026-12-29)

### Добавлено
- Windows: программа открывается в собственном окне (WebView2 через pywebview) вместо консоли и браузера;
  закрытие окна завершает сервер и песочницу. Ключ `--browser` возвращает прежний режим; без WebView2 программа
  сама открывает браузер. Журнал при запуске без консоли — `blockcode.log` в каталоге данных.
- Android: приложение-клиент сервера BlockCode (`android/`, [docs/ANDROID.md](docs/ANDROID.md)) — экран
  подключения с проверкой `/api/health`, мобильный интерфейс сервера, загрузки, выбор файлов. Сборка, lint и
  проверка на эмуляторе — в CI.
- Телефон: экран блоков на универсальном редакторе (все 10 языков, свои блоки и набор «ИИ и агенты»), панель
  действий для выбранного блока, палитра. Прежние блоки Blockly на телефоне удалены (R-01).

## [2.0.0-rc.3] — 2026-12-24

### Поставка
- Установка на сервер одной командой `deploy/install-server.sh` и обновление `deploy/update-server.sh`
  (docs/DEPLOYMENT_GUIDE.md); CI проверяет установку этим скриптом со смоуком.
- Сайт обновлён под новый редактор блоков, новые снимки экрана; состав команды.

### Переработка интерфейса (2026-12-22…23)
- Block Studio на собственном редакторе блоков вместо Blockly: один блок на инструкцию, код — единственный
  источник, перегонка код ⇄ блоки без потерь через tree-sitter (ADR-018). Языки: Python, JavaScript,
  TypeScript, C, C++, Java, C#, Go, Rust. Виды «Блоки», «Блоки и код», «Холст».
- Свои блоки: «Сделать блоком…» из выделенного кода, шаблоны с полями `{{имя}}`, автоузнавание в любом файле,
  обмен наборами `.bcblocks.json`.
- Набор «ИИ и агенты» (28 блоков Python: данные, модели, обучение, оценка, языковые модели, схема агента);
  кнопка «Собрать схему агента» переносит схему в Agent Studio.
- Весь проект блоками: поиск по проекту (Ctrl+Shift+F), переход к определению (Ctrl+щелчок), переименование
  во всём файле; ускорен редактор больших файлов.
- Оболочка: больше места (без левой полосы, панели по требованию), четыре основных раздела и меню «Ещё»,
  карта и запуск упрощены, первый запуск из трёх шагов, новый стартовый экран, крупнее шрифты.
- Проверки: [docs/QA/REDESIGN_QA.md](docs/QA/REDESIGN_QA.md).

### Исправлено
- Лаунчер: `--self-test --strict-port` на занятом порту теперь завершается с кодом 2, как обычный запуск
  (раньше самопроверка игнорировала ключ и выбирала свободный порт). Найдено автоматизированной проверкой
  установщика rc.2 на Windows 11 Pro; добавлен тест `test_self_test_strict_port_busy`.

## [2.0.0-rc.2] — 2026-12-21

Второй release candidate. Ветка `development/blockcode-2.0`, коммиты `446c049` … (OPE-005 и финальная итерация).
Стабильный выпуск 2.0.0 не объявлен: см. [docs/FINAL/KNOWN_LIMITATIONS.md](docs/FINAL/KNOWN_LIMITATIONS.md).

### Добавлено (OPE-005)
- Облачный режим `BLOCKCODE_MODE=cloud`: аккаунты (Argon2id), сессии и CSRF, изоляция данных по владельцу,
  квоты, административная CLI и резервное копирование (`docs/OPE/OPE-005_CLOUD.md`).
- Формат проекта `.bcproj.zip` v2: 12 разделов (workflows, модель App Builder, история запусков и ревизий),
  хеши, защита импорта, миграция v1 (`docs/API/PROJECT_FORMAT.md`).
- Live Execution: настоящая пауза и продолжение в изолированном процессе (RQ-022-02).
- Публичный сайт продукта и Developer Center (`website/`, `/site/`), PWA.
- Пакет развёртывания `deploy/` (Caddy, backend, резервные копии), `/api/ready`, смоук 23 проверки.
- Лаунчер: `--data-dir`, `--strict-port`, `--persist-check`, завершение дочерних процессов (Job Object на Windows);
  CI: тихая установка в каталог с пробелами и кириллицей, повторная установка, удаление.
- ESLint, mypy strict, THIRD_PARTY_NOTICES, SBOM CycloneDX, аудит зависимостей в CI.
- 10 демо-проектов, контрольные приложения App Builder с автономным запуском экспорта.
- Исследование UPG-Sync: протокол до измерений, 92 программы, 3 цикла, 552 правки, отчёт и данные
  (`docs/RESEARCH/UPG_SYNC_PROTOCOL.md`, `UPG_SYNC_REPORT.md`).
- E2E: `raw-rename`, `defense-demo` (демонстрационная цепочка блоки → код → правка → блоки → карта → запуск).

### Исправлено
- Безопасность: SSRF через DNS rebinding (закреплённое соединение), заголовки безопасности, лимиты попыток входа
  и другие — 8 находок исправлено, 1 смягчена (`docs/SECURITY/SECURITY_REPORT.md`).
- Block Studio: переименование переменной меняет текст код-блоков (дефект U1 исследования); автосохранение
  больше не сбрасывает стек отмены.
- Мобильный редактор строк: гонка выделения, из-за которой ввод попадал в середину строки.
- Лаунчер на 64-битной Windows: `OverflowError` при назначении Job Object.
- Нестабильный тест отмены Agent Studio (узел упирался в лимит шагов раньше отмены).
- Производительность: GET графа 990 → 487 мс, повторный анализ 4369 → 2080 мс; полнота CALLS 0,6222 → 0,763.

### Изменено
- Версия `2.0.0-rc.2`; матрица требований — 425 строк (`REQUIREMENTS_MATRIX.csv`).

## [2.0.0-rc.1] — 2026-12-10

Первый release candidate BlockCode AI 2.0. Ветка `development/blockcode-2.0`, коммиты `7a9bea4` … `dd291c6`.
Backend написан заново: исходники Backend Increment 03 не были предоставлены, совместимые маршруты
`/api/health`, `/api/analyze`, `/api/execute` сохранены (ADR-009).

### Этапы RCM, MAINT и REL (2026-12-10)
- Документация (`66e63d7`): `CLAUDE.md`, `AGENTS.md`, `PROJECT.md`, `SPECIFICATION.md`, `ARCHITECTURE.md`,
  `ROADMAP.md`, `STATUS.md`, `HANDOFF.md`, `SECURITY.md`, `CONTRIBUTING.md`, `REQUIREMENTS_MATRIX.csv`
  (362 строки), `docs/DECISIONS/` (ADR-001…015), руководства, `docs/QA/INSTALL_CHECK.md`, заметки о выпуске.
- Скрипты `scripts/install|run|test.sh` и `.ps1`, lock-файлы backend, `.env.example`, Docker.
- CI на Windows (`7cd546a`, `dd291c6`): эталонный CPython в исследовательском тесте с `-X utf8`, проверка прав
  файла ключа только на POSIX, путь к `.exe` в самопроверке. Все задания CI зелёные, exe и установщик собраны.
- `docs/RELEASE/RELEASE_CHECK.md`, `docs/RELEASE/ENGINEERING_REPORT.md`; архивы FULL/PATCH/Release с SHA-256.

### Добавлено
- **Дизайн и контракт** (`7a9bea4`): финальный дизайн Claude Design (`docs/DESIGN/handoff`, 78 артбордов в `docs/DESIGN/artboards`),
  контракт API v2 (`docs/API/CONTRACT.md`).
- **Backend: основа** (`cf0bbc9`): FastAPI, Unified Project Graph (19 типов сущностей, 13 типов связей, версия
  схемы `upg/1.1`, миграции), AST-анализатор.
- **Backend: хранилище** (`cf0b38b`): SQLite (WAL, транзакции, `register_schema`), проекты, ревизии и снимки
  файлов, 7 шаблонов и демо `calc_engine`, импорт/экспорт `.bcproj.zip` (format_version 2, миграция v1 и
  прототипа Base44), changesets.
- **Backend: исполнение** (`750b54e`): ограниченный AST-интерпретатор Python, песочница в отдельном процессе
  (spawn, rlimit на POSIX, тайм-ауты, отмена), запись трасс.
- **Backend: AI** (`8933b82`): AI Gateway, адаптеры OpenRouter, Mistral, OpenAI, OpenAI-compatible, Ollama,
  Custom, профили, назначение моделей 7 функциям, резервные провайдеры (deny/ask/allow), согласие на передачу,
  оценка стоимости, сетевая политика (SSRF), хранение ключей (session, server_secret, browser_encrypted).
- **Backend: workflows и App Builder** (`403d0f1`): 14 типов узлов, валидация, исполнитель с лимитами и
  разрешениями, генераторы приложения (FastAPI + SQLite + HTML/CSS/JS, OpenAPI), preview, export.
- **Backend: блоки** (`fc7be5f`): Python ↔ Blockly, словарь блоков (15 категорий, 60 блоков), согласование
  представлений и Source Mapping.
- **Frontend: основа** (`a3f1836`): дизайн-система на токенах, IDE Shell на dockview, UPG selection bus и
  reveal, Project Hub, Onboarding (7 шагов), настройки.
- **Frontend: студии** (`b48055f`, `6a0e0a5`, `18f097a`, `f70df77`): Code Studio (Monaco), Block Studio
  (Blockly), Architecture Map (React Flow + ELK, 6 режимов), Live Execution (живой поток, запись,
  воспроизведение), AI Connection Manager, AI Assistant, ревью changeset, Agent Studio, App Builder (6 разделов).
- **Frontend: адаптивность** (`2382205`): мобильная и планшетная оболочки.
- **Сборка** (`c8956f8`): настольный пакет PyInstaller, установщик Windows (Inno Setup), CI GitHub Actions для
  Linux и Windows (решение владельца 10.12.2026, ADR-014).
- **QA и исследование** (`4ad672c`, `b37c9e8`, `910ce62`): 8 e2e-сценариев Playwright, эксперименты 1–8,
  `docs/QA/QA_REPORT.md`, `docs/RESEARCH/RESEARCH_REPORT.md`.

### Исправлено
- `a365f4e`: совместимые маршруты `/api/analyze` и `/api/execute`; раздача собранного frontend (`BLOCKCODE_STATIC_DIR`).
- `4ad672c`: AICM смонтирован один раз в корневом layout; ручки dockview не перекрывают модальные окна;
  Run в TopBar срабатывает с первого нажатия; на планшете 1023×768 помещаются 6 вкладок; дефекты
  исследования D1–D4 (лишние блоки-инструкции в `logic_ternary`; разрешение унаследованного `self.method()`
  зависело от порядка файлов; квадратичное время `analyze_project` и `python_to_blocks`).
- `8926c00`: проверка типов песочницы для Windows.
- `b37c9e8`: D5 — пароль в URL подключения (`схема://user:pass@host`) не распознавался детектором секретов AI-контекста.
- `910ce62`: D-1 — локализация шаблонов в en-интерфейсе; D-2 — CSRF: изменяющие запросы с чужим `Origin`
  отклоняются (403 `forbidden_origin`); D-3 — отступы и перевписывание графов React Flow; D-4 — ложное
  «Запусков ещё не было»; D-5 — строка состояния Code Studio на узком экране; D-6 — селекторы e2e `ai.mjs`.
- `6e254f0`: фиктивные секреты набора исследования создаются перед экспериментом и игнорируются Git.

### Известные ограничения
См. [docs/RELEASE/RELEASE_NOTES_2.0.0-rc.1.md](docs/RELEASE/RELEASE_NOTES_2.0.0-rc.1.md).

## [0.1] — прототип Base44 (до 2026-12)

Веб-прототип на платформе Base44, в репозитории его нет. Экспорт сохранён у владельца. BlockCode 2.0
может импортировать его файлы (`template="legacy_base44"`).
