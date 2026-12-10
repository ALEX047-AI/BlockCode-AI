# BlockCode AI 2.0 — Developer Handoff для Claude Code

Статус: дизайн завершён (этап Design Refinement). Production-backend не разрабатывается; всё, что в прототипе помечено «Прототип», в продукте требует backend.

## Состав комплекта
| Файл | Содержание |
|---|---|
| `HANDOFF.md` | этот документ: обзор, стек, порядок работ |
| `tokens.json` | цветовые токены тёмной и светлой тем, типографика, отступы, радиусы, размеры, брейкпоинты, семантика рёбер и типов подключения, движение |
| `SCREEN_MAP.json` | все 78 артбордов: страница, тип, размер, интерактивность, ссылки; модель навигации |
| `COMPONENTS.md` | перечень компонентов по слоям и соглашения |
| `INTERACTION_SPEC.md` | поведение интерфейса, UPG-переходы, что имитируется |
| `AI_CONNECTION_SPEC.md` | AI Connection Manager: провайдеры, типы подключений, хранение ключей в веб-версии, резерв, стоимость, состояния, модель данных |
| `RESPONSIVE_SPEC.md` | брейкпоинты, метрики IDE, Tablet и Mobile Workspace |
| `DEMO_DATA.json` | единые демо-данные calc_engine для всех студий |
| `DESIGN_DECISIONS.md` | журнал решений D1–D17 и открытые вопросы |
| `prototype/` | исходники артбордов (`*.dc.html`) и `canvas.json` |

Исходники прототипа: каждый `*.dc.html` — самостоятельная страница с токенами в `:root`. Запускаются в Design-холсте (runtime `support.js` предоставляет холст). Для реализации используйте их как эталон разметки и метрик, но не как готовый код.

## Продукт и стек
- **Веб-приложение — основной продукт.** Десктоп-сборка (Tauri или Electron) опциональна и использует тот же UI.
- React 18 + TypeScript + Vite.
- Док-панели: dockview или flexlayout-react.
- Blockly (тема из `--b-*`) — блоки.
- Monaco — код и diff.
- React Flow + ELK — графы.
- Zustand + TanStack Query — состояние; i18next — локализация (ru основной, en).
- Токены в CSS variables; тема переключается через `data-theme`.
- Ключи AI в веб-версии хранятся в сессии браузера, зашифрованными в браузере (WebCrypto) или в секретах сервера BlockCode. Хранилище ОС — только в десктопной сборке и необязательно.

## Структура фронтенда
```
src/
  ds/            токены, примитивы, графические узлы и рёбра
  shell/         TopBar, Rail, StatusBar, Dock, CommandK, RevealMenu
  upg/           клиент UPG, selection bus, reveal(entityId, projection)
  studios/       hub, onboarding, blocks, code, arch, exec, agents, app/{ui,backend,api,db,preview,export}, settings
  ai/            connection (AICM, QuickSwitch, политика), assistant (Chat, ContextChips, Changeset)
  mobile/        отдельный shell: 5 вкладок, листы
  tablet/        layout-shell (ландшафт / портрет)
```

## Страницы холста
| Страница | Содержание |
|---|---|
| 00 Brief, 01 A/B/C, 02 Comparison | Discovery, история |
| 03 | Design System |
| 04 | Hub и Onboarding |
| 05 | Block Studio |
| 06 | Code Studio (включая светлую тему) |
| 07 | Architecture Map (включая «код на холсте») |
| 08 | Live Execution |
| 09 | AI Connection Manager (+ Policy) |
| 10 | AI Assistant и Review |
| 11 | Agent Studio |
| 12 | App Builder (6 разделов) |
| 13 | Settings |
| 14 | Mobile (Mob-1…7) и Tablet |
| 15 | Карта экранов (старт прототипа), UPG, сценарии |
| 16 | Handoff и финальная проверка (QA-Audit) |

## Порядок реализации
1. `ds` + `shell` + `upg` (selection bus, reveal): на них держатся все студии.
2. Code Studio (Monaco) и AI Connection Manager: открывают AI-сценарии.
3. AI Assistant и ChangesetReview: атомарное применение, происхождение.
4. Block Studio: генератор Python ↔ UPG id, обратный импорт, расхождения.
5. Architecture Map, затем Agent Studio, Backend и DB Designer на общем GraphNode/GraphEdge.
6. Live Execution: процесс с `sys.settrace`, запись трассы.
7. App Builder: UI, API, Preview, Export.
8. Mobile shell, затем Tablet layout.

## Критерии приёмки дизайна в коде
- В компонентах нет цветовых литералов, только токены. Исключение — превью сгенерированного приложения.
- Контраст текста не ниже 4.5:1 в обеих темах; видимый фокус; всё доступно с клавиатуры.
- `--ai` используется только для происхождения и AI-действий.
- Все AI-изменения проходят через changeset.
- Без AI-профиля все студии работают, AI-элементы скрыты.
- Демо-данные соответствуют `DEMO_DATA.json` во всех студиях.
- Каждая имитация либо реализована, либо показывает честное состояние «недоступно».

Открытые решения перечислены в `DESIGN_DECISIONS.md`.
