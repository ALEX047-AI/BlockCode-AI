# Фундамент фронтенда BlockCode AI 2.0 — точки интеграции

Документ для инженеров студий (Блоки, Код, Карта, Исполнение, Агенты, Приложение), AI-модуля,
планшетной и мобильной версий. Всё перечисленное уже работает и покрыто тестами (`npx vitest run`).

Проверки перед коммитом: `npx tsc -b`, `npx vitest run`, `npx vite build`, `npm run check:tokens`.

## 0. Структура и маршруты

| Маршрут | Компонент |
|---|---|
| `/` | `studios/hub` — Project Hub |
| `/onboarding` | `studios/onboarding` — полноэкранно, без оболочки IDE |
| `/settings`, `/p/:pid/settings` | `studios/settings` |
| `/p/:pid/{blocks,code,map,exec,agents,app}` | `shell/StudioWorkspace` → док + студия |

Оболочку выбирает `responsive/ResponsiveShell` по брейкпоинтам `tokens.json`:
`wide ≥1440`, `desktop 1280–1439`, `compact 1024–1279` → `shell/DesktopShell`;
`tablet 768–1023` → `tablet/TabletShell`; `mobile <768` → `mobile/MobileShell`.
Планшетная и мобильная оболочки — базовые (навигация, Hub, настройки); их доделывает инженер
адаптивных версий. Брейкпоинт в студии: `useShellBreakpoint()`, режим дока: `useDockMode()`.

## 1. Точка входа студии

Файл `src/studios/<папка>/index.tsx`, **default-экспорт** компонента с props `StudioProps { pid }`
(`import type { StudioProps } from '../../shell/StudioWorkspace'`). Соответствие: `blocks`, `code`,
`map → studios/arch`, `exec`, `agents`, `app`. Модуль грузится лениво; сбой студии ловит `ErrorBoundary`.
Все шесть студий реализованы; новая студия подключается так же (см. docs/DEVELOPER_GUIDE, §4.4).

## 2. Проекция reveal (UPG)

```ts
import { useRevealTarget, reveal, selectEntity, useSelection, subscribeSelection } from '../../upg';

// Внутри студии: показать сущность и вернуть DOM-элемент — фундамент подсветит его рамкой --acc на 2 с
// (prefers-reduced-motion — статичная рамка) и прокрутит к нему.
useRevealTarget('code', {
  canReveal: (entityId, { node, graph }) => (node?.file ? true : 'reveal.reason.noCode'), // необязательно
  reveal: async (entityId) => editor.revealEntity(entityId), // HTMLElement | null | void
});

reveal('fn:calculator.evaluate', 'map');   // переход в другую проекцию (история Alt ←/→, «из: … ← назад»)
selectEntity(id, 'code');                   // опубликовать выбор (selection bus)
const sel = useSelection();                 // { entityId, source, at } | null
```

Без `canReveal` доступность считается эвристикой по графу (`defaultAvailability`). Строка-причина —
ключ i18n `reveal.reason.*` или готовый текст. Если студия ещё не смонтирована, reveal откладывается и
доставляется при регистрации. Граф проекта: `useProjectGraph(pid)` (null — граф не построен),
`useAnalyzeProject(pid)`, `findNode`, `edgesOf`, `searchNodes`, `summarizeGraph`. Подсветку, которую
студия рисует сама (например, узел React Flow), берите из `useRevealHighlight()`.

## 3. Команды палитры и горячие клавиши

```ts
import { useCommand, registerCommand } from '../../shell/commands';

useCommand({
  id: 'code.formatFile',
  title: 'code.commands.format', titleKey: true,      // ключ i18n или готовый текст
  category: 'commands.cat.view',                      // ключ i18n или текст («UPG», «AI»)
  keybinding: 'Shift+Alt+F',                          // регистрируется автоматически; Cmd = Ctrl
  when: () => isEditorFocused(),                      // скрыть, когда неприменимо
  disabledReason: () => (dirty ? null : 'Нечего форматировать'),
  run: () => format(),
});
```

`useCommand` живёт, пока смонтирован компонент; `registerCommand` возвращает функцию снятия.
Последняя регистрация сочетания имеет приоритет. Низкоуровнево: `registerHotkey(combo, handler)` из
`shell/hotkeys` (handler может вернуть `false`, чтобы пропустить событие). Список команд виден в
Настройках → Горячие клавиши.

## 4. Панели дока и вкладки нижней панели

```ts
import { registerDockPanel, registerBottomTab } from '../../shell/dockRegistry';

registerDockPanel({ id: 'code.outline', region: 'left', title: 'code.outline', titleKey: true,
  studios: ['code'], component: Outline, order: 10 });          // props: { pid, studio }
registerBottomTab({ id: 'trace', title: 'panels.trace.tab', titleKey: true, component: TracePanel, order: 30 });
```

Регистрируйте при загрузке модуля студии (или в `useEffect` с возвратом функции снятия).
Повторная регистрация с тем же `id` **заменяет** панель: так студия «Исполнение» заменяет честные
заглушки фундамента `console`, `output`, `trace`, `variables`, `logs`; есть также `project` (дерево,
слева), `inspector` (справа), `problems` (анализ проекта). Компоновка сохраняется по студиям в
`localStorage` и `/settings.layout`; несовместимая (неизвестная панель) отбрасывается. Показать
область/панель: `emitBcEvent(BC_EVENTS.toggleRegion, { region: 'bottom', panelId: 'problems' })`.

## 5. Глобальные события (`shell/events.ts`)

| Событие | Вызов | Кто слушает |
|---|---|---|
| `bc:open-aicm` | `openAiConnectionManager(profileId?, field?)` | окно AICM (модуль `src/ai/connection`) |
| `bc:open-quickswitch` | `openQuickSwitch()` | QuickSwitch AI |
| `bc:ask-ai` | `askAi(question, entityId?)` | AI-ассистент |
| `bc:run-request` | `emitBcEvent(BC_EVENTS.runRequest, { projectId, entry })` (кнопка Run) | студия «Исполнение» |
| `bc:open-command-palette` | `openCommandPalette('>' \| '@' \| '?')` | палитра |
| `bc:open-all-projections` | Ctrl Alt U | RevealMenu |
| `bc:toggle-region` | см. п. 4 | Dock |

Подписка — **только через** `onBcEvent(name, handler)` (возвращает отписку): по счётчику подписчиков
оболочка понимает, что окно подключено. Пока никто не слушает `bc:open-aicm`/`bc:open-quickswitch`/
`bc:ask-ai`, пользователь видит честный тост «ещё не подключено».

```ts
useEffect(() => onBcEvent(BC_EVENTS.openAiConnectionManager, ({ profileId, field }) => open(profileId, field)), []);
```

## 6. Активный проект, файл, курсор

```ts
import { useProjectStore } from '../../state/project';
import { useShellLocation } from '../../shell/useShellLocation';
import { useProject, useFiles, useFileContent, useSaveFile } from '../../api/hooks';

const { pid, studio } = useShellLocation();                     // из маршрута (pid — с откатом на активный)
const pid2 = useProjectStore((s) => s.activeProjectId);
const { openFiles, activeFile } = useProjectStore();
useProjectStore.getState().openFile('calculator/evaluator.py', { baseVersion });
useProjectStore.getState().setBuffer(path, text);               // dirty-буфер только в памяти
useProjectStore.getState().markSaved(path, newVersion);
useProjectStore.getState().setCursor({ line, col });            // → статус-бар
useProjectStore.getState().setProblems({ errors, warnings });   // → статус-бар
```

Данные — через TanStack Query (`api/hooks.ts`, ключи `qk.*`) и типизированный клиент `api`
(`api/api.ts`, все методы `docs/API/CONTRACT.md`); ошибки — `ApiError {status, code, message, details}`,
`problemsOf(e)` для 422. Потоки SSE (`runs/stream`, `ai/chat`) — `api.streamRun` / `api.chat`.
Доступность backend: `useBackendStore((s) => s.state)` (`online | offline | unknown`).

## 7. Тосты и входящие

```ts
import { toast } from '../../state/notifications';
toast.ok('Файл сохранён', { message: 'evaluator.py' });
toast.err('Запуск не удался', { message: e.message, action: { label: 'Открыть трассу', run: () => reveal(id, 'exec') } });
```

До 3 видимых, ошибки не исчезают сами, у каждого тоста есть действие; `err`/`warn` дублируются во
«Входящие» (Rail). Esc закрывает верхний слой: для своих оверлеев — `useLayer(open, onClose)` и
`useFocusTrap(ref, open)` из `ds`.

## 8. Настройки UI, тема, i18n, токены

- `useUiStore`: `theme`, `density`, `language`, `editor {font_size, tab_size, word_wrap, minimap}`,
  `markAi`, `keymap`. Тема и плотность выставляются на `<html data-theme data-density>`; цвета — только
  `var(--token)` (Monaco/Blockly/React Flow — тоже из CSS-переменных). `--ai` — только для AI.
- Строки: `useTranslation()` + ключи в `src/i18n/ru.ts` и `en.ts` (тест проверяет паритет ключей,
  плейсхолдеры и наличие каждого статического ключа из кода). Множественное число: `_one/_few/_many/_other`.
- `npm run check:tokens` падает на любом `#hex`/`rgb()`/`hsl()` в `src/**/*.{ts,tsx,css}`
  (кроме `ds/tokens.css`/`tokens.json`).

## 9. Переиспользуемое из Hub

`studios/hub` экспортирует `RecoveryPanel` (ревизии + восстановление), `useImportFlow` (импорт с
прогрессом и `problems[]`), `useExportProject`, `useOpenAndGo(pid, studio)`, `useOpenDemo`.

## 10. События студий

Слабая связь между студиями — DOM `CustomEvent` на `window` (как события оболочки, п. 5).

| Событие | Кто шлёт | detail | Кто слушает |
|---|---|---|---|
| `exec:line` | Live Execution при выборе события трассы / по ходу живого исполнения | `{ pid, file, line, run_id, current_line?, mode: 'live' \| 'replay' }` | Code Studio (▶ активная строка), Block Studio (активный блок) |
| `bc:exec-line` | то же (канал `src/editor/execLine.ts`, дублируется автоматически) | `{ projectId, file, line, runId, mode }` | редакторы через `onExecLine` / `getExecLine()` |

```ts
import { onExecLine, EXEC_LINE_EVENT } from '../exec/runner';           // 'exec:line'
useEffect(() => onExecLine((d) => d && d.pid === pid && showActiveLine(d.file, d.current_line ?? d.line)), [pid]);
```

`line` — строка в версии файла, на которой записана трасса; `current_line` — та же строка в текущей версии,
если файл изменён после запуска и строку удалось сопоставить через UPG (функция по qualname → смещение внутри
функции). Переход «событие → код» дополнительно открывает файл (`useProjectStore.openFile` + `setCursor`) и
вызывает `reveal(entityId, 'code')`. Карта (`studios/arch`) так же открывает код из «Кода на холсте».
Кнопка Run (TopBar, `bc:run-request`) обрабатывается студией «Исполнение»: запуск стартует при её монтировании;
если модуль студии ещё не был загружен, запрос подхватывается из тоста «студия подключается» (≤ 5 с).

### Code Studio и Block Studio (src/studios/code, src/studios/blocks, src/editor, src/sync)

- Активная строка: `src/editor/execLine.ts` — `emitExecLine({ projectId, file, line, runId, mode })` /
  `emitExecLine(null)`, `onExecLine(handler)` (возвращает отписку), `getExecLine()` (последнее значение для
  студии, смонтированной позже). Событие `bc:exec-line`; `studios/exec/runner.emitExecLine` публикует его вместе
  с `exec:line`. Code Studio рисует ▶ и прокручивает к строке, если файл открыт.
- Отметки строк редактора (`src/editor/lineMarks.ts`): ✕ ошибка анализатора > ▶ исполнение > AI (`ai_lines`
  файла, цвет `--ai`) > ✎ ручная правка после генерации из блоков (из `/blocks/check`).
- Подсказки reveal без узла UPG: `setRevealHint(entityId, { path, line, endLine?, blockId? })` из `src/sync`
  (живут 30 с). Block Studio кладёт их для только что созданных блоков (`block:<pid>:<path>::<block_id>`),
  Code Studio берёт, если в графе узла нет.
- Синхронизация блоков и кода: `useSyncStore` (`src/sync/store.ts`) — состояние `/blocks/check` по файлу
  (`in_sync | code_edited | blocks_edited | conflict | unsupported`, строки ✎). Генерация приостановлена
  при `code_edited | conflict | unsupported` до выбора в DivergenceDialog.
- Панели: Code Studio заменяет панель `project` (дерево файлов с папками) и вкладку `problems`
  (диагностика `/analyze`), добавляет `code.outline` и `code.history`; Block Studio добавляет `blocks.inspector`.
  Общая диагностика — `useDiagnosticsStore` (`src/editor/diagnostics.ts`).
- Модели Monaco на файл — `src/editor/models.ts` (`ensureModel/getModel/getSaved`): одна модель на файл
  проекта, сохранённая версия — источник `base_version`. `DiffView` (`src/editor/DiffView.tsx`) — общий
  DiffEditor для конфликтов, истории и предпросмотра записи из блоков.
