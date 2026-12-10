# Components — BlockCode AI 2.0

Источник визуала: `DS-Comp`, `DS-Graph`; использование показано на экранных артбордах. Все цвета берутся из токенов (`tokens.json`). Состояния каждого интерактивного компонента: default · hover · focus (кольцо 2 px `--acc`) · active · disabled (opacity .45) · loading · error.

## Примитивы (`src/ds`)
| Компонент | Варианты / свойства | Примечание |
|---|---|---|
| Button | `primary`, `secondary`, `ghost`, `danger`, `ai`; размеры `sm` 24 / `md` 28 / `lg` 32; `icon` | `ai` используется только для действий, порождающих AI-контент |
| Input | text, number, placeholder, error + текст ошибки | высота 28, моноширинный шрифт для значений |
| SecretInput | показ/скрытие, вставка, маска | для ключей; значение не логируется |
| Select | обычный, с поиском | |
| Checkbox, Radio, Switch, Slider | | цвет `accent-color: --acc` |
| Chip | обычный, `on`, со StatusDot, удаляемый (✕) | чипы контекста AI — с рамкой `--ai` |
| StatusDot | ok, acc, warn, err, fg3 | всегда сопровождается текстом |
| AiBadge | «AI» на лавандовом | метка происхождения |
| ProtoBadge | «Прототип» | только в прототипе и для имитаций |
| ConnKindBadge | локальное (`--ok`) / свой сервер (`--acc`) / внешнее (`--warn`) | |
| Kbd | | сочетания клавиш |

## Структура
Panel, PanelHeader (32), Tabs, EditorTabs (30), Tree (строка 24), Table (строка 32), Menu и ContextMenu, Dialog (радиус 8, тень `--shadow`), Sheet (мобильный лист), Toast (с акцентной полосой статуса), Banner (warn/err/info), Note, EmptyState, Skeleton, Progress, Spinner.

## Оболочка IDE (`src/shell`)
- TopBar: логотип и проект, ветка, StudioTabs, CommandK, AiChip, Settings, RunButton.
- Rail: Проект, Поиск, UPG, Git, AI, Входящие, настройки.
- StatusBar, Dock (раскладки по студиям), CommandPalette, UpgBreadcrumb, RevealMenu («Показать в…»), Minimap, ZoomControls.

## Студии
| Область | Компоненты |
|---|---|
| Hub | ProjectTable, ProjectInspector (мини-карта UPG, AI-сводка), TemplateGrid, RecoveryPanel, ImportProgress |
| Onboarding | Stepper, OptionCard, ThemePreview |
| Блоки | BlockCanvas (тема Blockly `--b-*`), BlockPalette, PyPreview, DivergenceBanner, DivergenceDialog, GhostBlock (AI), CodeBlock (read-only), BlockInspector, VariablesTable, BlockHistory |
| Код | CodeEditor (Monaco), LineDecorations (AI, ✎, ▶, ✕), PeekCard, DiffView, SearchPanel, FileHistory, Terminal, TestList, MergeConflict |
| Карта | GraphCanvas (React Flow), GraphNode (mod, cls, fn, dat, ui, ag, ext), GraphEdge (confirmed, heuristic, aiInferred, dynamic, focus, bundle×N), PackageFrame, Lens, ModeBar, Legend, CodeFrame (режим «код на холсте») |
| Исполнение | RunControls, Timeline, EventList, VarsTable, CallStack, EventInspector, RunHistory, LiveBadge, ReplayBadge, VersionBadge |
| AI | ChatThread, Message (AI с метаданными модели), ContextPicker, ContextChips, TokenCostMeter, StopButton, ChangesetCard, ChangesetReview, HunkToggle, ImpactList |
| AICM | AiConnectionWindow, ProfileList, ProviderList, ConnKindNotice, KeyStorageChooser, ModelTable, ManualModelInput, ParamsForm, FeatureAssignmentTable, FallbackPolicyChooser, ConnectionTest, CostEstimate, ConnectionLog, QuickSwitch, FallbackConsentDialog, ExternalConsentDialog |
| Агенты | AgentNode (14 типов, верхняя полоса цвета категории, порты), NodePalette, NodeInspector, PermissionMatrix, ApprovalCard, RunLog, IoViewer |
| Приложение | AppSubNav, UiCanvas + DeviceSwitch, ElementTree, PropsInspector (свойства/стили/события/адаптив), BackendNode, RouteList, RouteEditor, SchemaView, TryIt, TableBox (ER), FieldInspector, DevicePreview, ExportTree, ExportChecks |
| Настройки | SettingsShell (Приложение / Проект), SettingRow, SegmentedControl, ThemeCards |
| Мобильная версия | MobileShell, TabBar (5 вкладок), AppBar, ListRow 44+, Sheet, SymbolBar, BlockListEditor, StepListEditor (workflow), DrillDownList (архитектура), RunControlGrid |

## Соглашения
- Иконки: контурные 16/20 px, линия 1.4, скруглённые концы. Эмодзи не используются.
- Цвет AI (`--ai`) — только для происхождения AI и AI-действий; статусы обозначаются своими токенами.
- Тип узла различается и цветом, и формой: □ модуль, ◇ класс, ○ функция, ▬ данные, ▢ UI, ⌂ агент.
- Всё, что меняет данные через AI, проходит через ChangesetReview.
