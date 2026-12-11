# Индекс снимков — BlockCode AI 2.0 (OPE-005, Design Compliance)

Выборка ключевых экранов (28 webp, ≈ 1.2 МБ) в каталоге [screenshots/](screenshots/). Сняты 2026-12-11 на
production-сборке (`vite build`) скриптами `frontend/e2e/design-compliance.mjs` и
`frontend/e2e/responsive-matrix.mjs`; каталог данных временный, проекты созданы из шаблонов (демо-данные).
Снимки с пометкой «тестовый провайдер» показывают ответы встроенного провайдера-эхо
(`BLOCKCODE_ENABLE_TEST_PROVIDER=1`), а не реальной модели.

Полный набор (78 артбордов, 79 состояний продукта, 79 пар «артборд | продукт», 168 снимков адаптивности) —
`/mnt/project-files/blockcode-2.0/design-screens/`; отчёт — [docs/QA/DESIGN_COMPLIANCE.md](../QA/DESIGN_COMPLIANCE.md).

| Файл | Артборд | Размер | Состояние |
|---|---|---|---|
| Onboarding-1.webp | Onboarding | 1440×900 | первый запуск, шаг 1 «Приветствие» |
| Hub-Main.webp | Hub-Main | 1440×900 | список проектов, выбран calc_engine, инспектор |
| Hub-States-backend-down.webp | Hub-States | 1440×900 | backend недоступен: баннер, IDE не падает |
| Code-Main.webp | Code-Main | 1440×900 | разделённый редактор, AI-панель, нижняя панель (тестовый провайдер) |
| Code-Light.webp | Code-Light | 1440×900 | светлая тема Code Studio |
| AI-provenance-code.webp | AIA-Review | 1440×900 | после принятия changeset: метки «AI» на строках ops.py (тестовый провайдер) |
| Block-Main.webp | Block-Main | 1440×900 | evaluator.py: блоки ⇄ Python, инспектор блока |
| Arch-Main.webp | Arch-Main | 1440×900 | «Зависимости модулей», выбран calculator.evaluator |
| Exec-Replay.webp | Exec-Replay | 1440×900 | записанная трасса: шаг к ошибке, переменные, стек |
| Agent-Main.webp | Agent-Main | 1440×900 | граф calc_assistant, палитра, инспектор |
| Agent-Run.webp | Agent-Run | 1440×900 | тестовый запуск calc_assistant (тестовый провайдер) |
| App-UI.webp | App-UI | 1440×900 | calc_web: UI Designer |
| App-Preview.webp | App-Preview | 1440×900 | Preview в трёх размерах |
| Set-Global.webp | Set-Global | 1440×900 | настройки: внешний вид |
| AICM-Proto.webp | AICM-Proto | 1440×900 | окно AICM, профиль тестового провайдера |
| AIA-Main.webp | AIA-Main | 1440×900 | AI-диалог, контекст-чипы, changeset (тестовый провайдер) |
| AIA-Review.webp | AIA-Review | 1440×900 | ревью changeset, частичное принятие (тестовый провайдер) |
| Mob-1-projects.webp | Mob-1 | 390×844 | мобильный список проектов |
| Mob-2-code.webp | Mob-2 | 390×844 | код с переносом строк |
| Mob-3-review.webp | Mob-3 | 390×844 | ревью changeset «Принять N из M» |
| Tab-Land-code.webp | Tab-Land | 1023×768 | планшет, альбом: дерево, редактор, AI |
| compare-Hub-Main.webp | Hub-Main | 1448×450 | слева артборд, справа продукт |
| compare-Code-Main.webp | Code-Main | 1448×450 | слева артборд, справа продукт |
| compare-Block-Main.webp | Block-Main | 1448×450 | слева артборд, справа продукт |
| responsive-844x390-code.webp | — | 844×390 | телефон в альбоме: Mobile Workspace (решение D-1) |
| responsive-768x1024-aicm.webp | AICM | 768×1024 | AICM в одну колонку после исправления F-3 |
| responsive-360x740-cloud-login.webp | — | 360×740 | облачный вход, цели касания ≥ 40 px |
| responsive-zoom200-code.webp | — | 640×360 CSS (DPR 2) | Code Studio при масштабе 200 % |
