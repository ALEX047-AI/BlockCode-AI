/**
 * Строки Agent Studio. Регистрируются в общем пространстве translation под ключом agentsStudio.
 * Доступ — через useAT(): at('key') = i18n.t с префиксом agentsStudio.
 */
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { i18n } from '../../i18n';

const ru = {
  title: 'Agent Studio',
  types: {
    Trigger: 'Запуск', Input: 'Вход', Prompt: 'Подсказка модели', LLM: 'Языковая модель', Tool: 'Инструмент', Memory: 'Память',
    Condition: 'Условие', Router: 'Развилка', Transform: 'Преобразование', 'Structured Output': 'Ответ по схеме',
    'API Request': 'HTTP-запрос', 'Restricted Code': 'Код в песочнице', 'Human Approval': 'Подтверждение человеком', Output: 'Результат',
  },
  palette: {
    title: 'Узлы',
    search: 'Найти узел…',
    groups: { flow: 'Поток', model: 'Модель', logic: 'Логика', integrations: 'Интеграции', control: 'Контроль' },
    loading: 'Загрузка типов узлов…',
    failed: 'Типы узлов недоступны',
    addHint: 'Перетащите на холст или нажмите, чтобы добавить',
    needsAi: 'требует AI',
  },
  list: {
    title: 'Агенты проекта',
    empty: 'В проекте пока нет workflow.',
    addDemos: 'Добавить демо-агенты',
    create: 'Новый workflow',
    import: 'Импорт JSON',
    nodes_one: '{{count}} узел',
    nodes_few: '{{count}} узла',
    nodes_many: '{{count}} узлов',
    nodes_other: '{{count}} узла',
    delete: 'Удалить workflow',
    deleteConfirm: 'Удалить workflow «{{name}}»? Действие необратимо.',
  },
  header: {
    version: 'v{{v}}',
    draft: 'черновик',
    saved: 'сохранено',
    validOk: 'валидация: ок',
    validErr_one: 'валидация: {{count}} ошибка',
    validErr_few: 'валидация: {{count}} ошибки',
    validErr_many: 'валидация: {{count}} ошибок',
    validErr_other: 'валидация: {{count}} ошибки',
    validWarn: 'предупреждений: {{count}}',
    validating: 'проверка…',
    run: 'Тестовый запуск',
    save: 'Сохранить',
    export: 'Экспорт JSON',
    fit: 'Вписать',
    summary: '{{name}} · узлов: {{nodes}} · связей: {{edges}}',
  },
  canvas: {
    empty: 'Выберите workflow слева или создайте новый.',
    connectRejected: 'Связь невозможна',
    deleteHint: 'Delete — удалить выделенное',
    label: 'Граф workflow',
  },
  conn: {
    self: 'Узел нельзя соединить сам с собой',
    noNode: 'Узел не найден',
    noSourcePort: 'У узла {{node}} нет выхода «{{port}}»',
    noTargetPort: 'У узла {{node}} нет входа «{{port}}»',
    typeMismatch: 'Тип выхода {{src}} несовместим с типом входа {{dst}}',
    duplicate: 'Такая связь уже есть',
  },
  status: {
    pending: 'ожидает',
    running: 'выполняется',
    ok: 'выполнен',
    error: 'ошибка',
    skipped: 'пропущен',
    waiting: 'ждёт решения',
    blocked: 'заблокирован',
  },
  runStatus: {
    running: 'выполняется',
    ok: 'успешно',
    error: 'ошибка',
    cancelled: 'отменён',
    awaiting_approval: 'ожидает Human Approval',
    blocked: 'заблокирован',
  },
  inspector: {
    tabs: { node: 'Инспектор', perms: 'Разрешения', data: 'Данные' },
    none: 'Выберите узел на холсте.',
    id: 'ID',
    title: 'Заголовок',
    type: 'Тип',
    inputs: 'Входы',
    outputs: 'Выходы',
    config: 'Конфигурация',
    required: 'обязательно',
    jsonInvalid: 'Некорректный JSON',
    jsonHint: 'Значение в формате JSON',
    listHint: 'По одному значению на строку',
    deleteNode: 'Удалить узел',
    issues: 'Проблемы узла',
    profile: 'Профиль AI',
    profileDefault: 'Профиль по умолчанию (назначение agents_llm)',
    model: 'Модель',
    modelDefault: 'Модель профиля по умолчанию',
    modelsLoading: 'Загрузка списка моделей…',
    modelsFailed: 'Список моделей недоступен — введите имя вручную',
    aiMissing: 'AI не настроен: узел LLM при запуске получит статус blocked.',
    connectAi: 'Подключить AI',
    blockedReason: 'Причина блокировки',
    upg: 'Показать на карте',
  },
  perms: {
    title: 'Матрица разрешений',
    tools: 'Инструменты',
    usedBy: 'используется узлами: {{nodes}}',
    unused: 'не используется',
    apiHosts: 'Хосты API (HTTPS)',
    apiHostsHint: 'По одному хосту на строку, например api.example.com',
    allowLlm: 'Разрешить LLM',
    allowLlmHint: 'Узлы LLM вызывают AI Gateway (функция agents_llm)',
    allowCode: 'Разрешить Restricted Code',
    allowCodeHint: 'Песочница без сети и записи файлов',
    allowHttpLocalhost: 'Разрешить http:// для localhost',
    limits: 'Лимиты',
    maxSteps: 'Макс. шагов',
    timeout: 'Тайм-аут, с',
    maxLlm: 'Макс. вызовов LLM',
    required: 'нужно для узла {{node}}',
  },
  run: {
    dialogTitle: 'Тестовый запуск',
    input: 'Входные данные',
    inputHint: 'Строка или JSON. Передаётся в Trigger.',
    start: 'Запустить',
    cancel: 'Остановить',
    rerun: 'Повторить',
    banner: 'Тестовый запуск {{id}}',
    elapsed: '{{s}} с',
    unsaved: 'Workflow будет сохранён перед запуском.',
    invalid: 'Исправьте ошибки валидации перед запуском',
    started: 'Запуск начат',
    finished: 'Запуск завершён: {{status}}',
    failed: 'Запуск не удался',
    blockedTitle: 'Запуск заблокирован',
    steps: 'шагов: {{n}}',
    llmCalls: 'вызовов LLM: {{n}}',
    output: 'Результат',
  },
  bottom: {
    log: 'Журнал событий',
    io: 'Вход / выход узла',
    history: 'История запусков',
    diagnostics: 'Диагностика',
    noRun: 'Запусков ещё не было.',
    noIssues: 'Проблем не найдено.',
    noHistory: 'История пуста.',
    selectNode: 'Выберите узел, чтобы увидеть его вход и выход.',
    input: 'Вход',
    output: 'Выход',
    error: 'Ошибка',
    timing: '{{start}} → {{end}} мс',
    open: 'Открыть',
    workflowLevel: 'workflow',
  },
  approval: {
    title: 'Human Approval · {{node}}',
    approve: 'Разрешить',
    reject: 'Отклонить',
    comment: 'Комментарий (необязательно)',
    value: 'Данные на входе узла',
    approved: 'Решение отправлено: разрешено',
    rejected: 'Решение отправлено: отклонено',
  },
  blocked: {
    title: 'Узел {{node}} заблокирован',
    aiHint: 'Узел требует AI. Подключите профиль AI и назначьте его функции agents_llm.',
  },
  toast: {
    saved: 'Workflow сохранён',
    saveFailed: 'Не удалось сохранить workflow',
    created: 'Workflow создан',
    imported: 'Workflow импортирован',
    importFailed: 'Не удалось импортировать файл',
    demos: 'Демо-агенты добавлены',
    deleted: 'Workflow удалён',
    loadFailed: 'Не удалось загрузить workflows',
  },
  data: { description: 'Описание' },
  dock: { palette: 'Узлы и агенты', inspector: 'Инспектор агента', run: 'Запуск агента' },
  actions: { cancel: 'Отмена', discard: 'Отбросить изменения' },
  newName: 'Новый workflow',
  unsavedLeave: 'Есть несохранённые изменения',
};

type Dict = { [k: string]: string | Dict };

const en: Dict = {
  title: 'Agent Studio',
  types: {
    Trigger: 'Trigger', Input: 'Input', Prompt: 'Prompt', LLM: 'Language model', Tool: 'Tool', Memory: 'Memory',
    Condition: 'Condition', Router: 'Router', Transform: 'Transform', 'Structured Output': 'Structured output',
    'API Request': 'HTTP request', 'Restricted Code': 'Sandboxed code', 'Human Approval': 'Human approval', Output: 'Output',
  },
  palette: {
    title: 'Nodes',
    search: 'Find node…',
    groups: { flow: 'Flow', model: 'Model', logic: 'Logic', integrations: 'Integrations', control: 'Control' },
    loading: 'Loading node types…',
    failed: 'Node types unavailable',
    addHint: 'Drag onto the canvas or click to add',
    needsAi: 'needs AI',
  },
  list: {
    title: 'Project agents',
    empty: 'No workflows in the project yet.',
    addDemos: 'Add demo agents',
    create: 'New workflow',
    import: 'Import JSON',
    nodes_one: '{{count}} node',
    nodes_other: '{{count}} nodes',
    delete: 'Delete workflow',
    deleteConfirm: 'Delete workflow “{{name}}”? This cannot be undone.',
  },
  header: {
    version: 'v{{v}}',
    draft: 'draft',
    saved: 'saved',
    validOk: 'validation: ok',
    validErr_one: 'validation: {{count}} error',
    validErr_other: 'validation: {{count}} errors',
    validWarn: 'warnings: {{count}}',
    validating: 'validating…',
    run: 'Test run',
    save: 'Save',
    export: 'Export JSON',
    fit: 'Fit',
    summary: '{{name}} · nodes: {{nodes}} · edges: {{edges}}',
  },
  canvas: {
    empty: 'Pick a workflow on the left or create a new one.',
    connectRejected: 'Connection not allowed',
    deleteHint: 'Delete removes the selection',
    label: 'Workflow graph',
  },
  conn: {
    self: 'A node cannot connect to itself',
    noNode: 'Node not found',
    noSourcePort: 'Node {{node}} has no output “{{port}}”',
    noTargetPort: 'Node {{node}} has no input “{{port}}”',
    typeMismatch: 'Output type {{src}} is incompatible with input type {{dst}}',
    duplicate: 'This connection already exists',
  },
  status: {
    pending: 'pending', running: 'running', ok: 'done', error: 'error', skipped: 'skipped',
    waiting: 'awaiting decision', blocked: 'blocked',
  },
  runStatus: {
    running: 'running', ok: 'success', error: 'error', cancelled: 'cancelled',
    awaiting_approval: 'awaiting Human Approval', blocked: 'blocked',
  },
  inspector: {
    tabs: { node: 'Inspector', perms: 'Permissions', data: 'Data' },
    none: 'Select a node on the canvas.',
    id: 'ID', title: 'Title', type: 'Type', inputs: 'Inputs', outputs: 'Outputs', config: 'Configuration',
    required: 'required', jsonInvalid: 'Invalid JSON', jsonHint: 'JSON value', listHint: 'One value per line',
    deleteNode: 'Delete node', issues: 'Node problems', profile: 'AI profile',
    profileDefault: 'Default profile (agents_llm assignment)', model: 'Model', modelDefault: 'Profile default model',
    modelsLoading: 'Loading models…', modelsFailed: 'Model list unavailable — type a name',
    aiMissing: 'AI is not configured: the LLM node will be blocked at run time.', connectAi: 'Connect AI',
    blockedReason: 'Blocked reason', upg: 'Show on map',
  },
  perms: {
    title: 'Permission matrix', tools: 'Tools', usedBy: 'used by nodes: {{nodes}}', unused: 'unused',
    apiHosts: 'API hosts (HTTPS)', apiHostsHint: 'One host per line, e.g. api.example.com',
    allowLlm: 'Allow LLM', allowLlmHint: 'LLM nodes call the AI Gateway (agents_llm)',
    allowCode: 'Allow Restricted Code', allowCodeHint: 'Sandbox without network or file writes',
    allowHttpLocalhost: 'Allow http:// for localhost', limits: 'Limits', maxSteps: 'Max steps',
    timeout: 'Timeout, s', maxLlm: 'Max LLM calls', required: 'needed by node {{node}}',
  },
  run: {
    dialogTitle: 'Test run', input: 'Input', inputHint: 'String or JSON. Passed to Trigger.', start: 'Run',
    cancel: 'Stop', rerun: 'Run again', banner: 'Test run {{id}}', elapsed: '{{s}} s',
    unsaved: 'The workflow will be saved before running.', invalid: 'Fix validation errors before running',
    started: 'Run started', finished: 'Run finished: {{status}}', failed: 'Run failed', blockedTitle: 'Run blocked',
    steps: 'steps: {{n}}', llmCalls: 'LLM calls: {{n}}', output: 'Result',
  },
  bottom: {
    log: 'Event log', io: 'Node input / output', history: 'Run history', diagnostics: 'Diagnostics',
    noRun: 'No runs yet.', noIssues: 'No problems found.', noHistory: 'History is empty.',
    selectNode: 'Select a node to see its input and output.', input: 'Input', output: 'Output', error: 'Error',
    timing: '{{start}} → {{end}} ms', open: 'Open', workflowLevel: 'workflow',
  },
  approval: {
    title: 'Human Approval · {{node}}', approve: 'Approve', reject: 'Reject', comment: 'Comment (optional)',
    value: 'Node input', approved: 'Decision sent: approved', rejected: 'Decision sent: rejected',
  },
  blocked: {
    title: 'Node {{node}} is blocked',
    aiHint: 'The node needs AI. Connect an AI profile and assign it to agents_llm.',
  },
  toast: {
    saved: 'Workflow saved', saveFailed: 'Could not save the workflow', created: 'Workflow created',
    imported: 'Workflow imported', importFailed: 'Could not import the file', demos: 'Demo agents added',
    deleted: 'Workflow deleted', loadFailed: 'Could not load workflows',
  },
  data: { description: 'Description' },
  dock: { palette: 'Nodes & agents', inspector: 'Agent inspector', run: 'Agent run' },
  actions: { cancel: 'Cancel', discard: 'Discard changes' },
  newName: 'New workflow',
  unsavedLeave: 'There are unsaved changes',
};

let registered = false;
export function registerAgentsI18n(): void {
  if (registered) return;
  registered = true;
  i18n.addResourceBundle('ru', 'translation', { agentsStudio: ru }, true, false);
  i18n.addResourceBundle('en', 'translation', { agentsStudio: en }, true, false);
}
registerAgentsI18n();

export type AT = (key: string, opts?: Record<string, unknown>) => string;

/** Переводчик студии: ключи относительно agentsStudio. */
export function useAT(): AT {
  const { t } = useTranslation();
  return useCallback((key: string, opts?: Record<string, unknown>) => String(t(`agentsStudio.${key}`, opts as never)), [t]);
}

/** Название типа узла на языке интерфейса (неизвестный тип — как есть). */
export function typeLabel(at: AT, type: string): string {
  return at(`types.${type}`, { defaultValue: type });
}
