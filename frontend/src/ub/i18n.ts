/**
 * Строки редактора универсальных блоков и Block Studio (пространство имён `bcUb`, ru — основной, en).
 */
import { i18n } from '../i18n';

type Dict = { [k: string]: string | Dict };

export const ubRu = {
  tree: 'Блоки файла',
  expand: 'Развернуть',
  collapse: 'Свернуть',
  collapsed_one: 'ещё {{count}} блок',
  collapsed_few: 'ещё {{count}} блока',
  collapsed_many: 'ещё {{count}} блоков',
  collapsed_other: 'ещё {{count}} блока',
  error: 'Здесь ошибка разбора: текст сохранён как есть',
  empty: { body: 'Пусто — перетащите блок сюда' },
  edit: { label: 'Текст блока' },
  kind: {
    function: 'Функция', type: 'Тип', branch: 'Условие', loop: 'Цикл', try: 'Обработка ошибок', import: 'Подключение',
    jump: 'Переход', assign: 'Переменная', call: 'Действие', comment: 'Комментарий', statement: 'Инструкция', raw: 'Не разобрано', custom: 'Свой блок',
  },
  snip: {
    print: 'Вывести', assign: 'Переменная', if: 'Если', ifElse: 'Если … иначе', for: 'Повторить N раз', forEach: 'Для каждого',
    while: 'Пока', function: 'Функция', return: 'Вернуть', class: 'Класс', try: 'Попробовать', import: 'Подключить', comment: 'Комментарий',
  },
  palette: {
    title: 'Блоки', search: 'Найти блок', none: 'Ничего не найдено', hint: 'Перетащите блок в файл или нажмите, чтобы вставить после выделенного',
    show: 'Показать палитру', hide: 'Скрыть палитру',
  },
  studio: {
    file: 'Файл', noFiles: 'В проекте нет файлов с кодом', noFilesDesc: 'Создайте файл в разделе «Код» — блоки появятся сами.',
    unsupported: 'Этот язык пока не поддержан блоками', unsupportedDesc: 'Блоки работают для Python, JavaScript, TypeScript, C, C++, Java, C#, Go и Rust.',
    loading: 'Разбор кода…', parseFailed: 'Не удалось загрузить разбор языка', retry: 'Повторить',
    viewBlocks: 'Блоки', viewSplit: 'Блоки и код', viewCanvas: 'Холст', view: 'Вид',
    toCode: 'Показать как код', toBlocks: 'Показать как блоки', convert: 'Перегонка блоки ⇄ код',
    undo: 'Отменить', redo: 'Повторить', collapseAll: 'Свернуть всё', expandAll: 'Развернуть всё',
    save: 'Сохранить', saved: 'Сохранено', unsaved: 'Не сохранено',
    stats: '{{blocks}} блоков · {{lines}} строк', errors: 'ошибок разбора: {{count}}',
    keys: 'Клавиши: ↑↓ — выбор, Enter — править, Alt+↑↓ — переместить, Tab — вложить, Shift+Tab — вынести, Ctrl+D — копия, Delete — удалить',
  },
  custom: {
    title: 'Свои блоки', badge: 'Свой блок: поля меняют код по шаблону', empty: 'Пока нет. Выделите блок, правый щелчок → «Сделать блоком».',
    makeTitle: 'Сделать блоком', makeDesc: 'Шаблон — это код, где {{mark}} отмечает поле. Такие места в любом файле этого языка будут показаны одним блоком с полями.',
    name: 'Название блока', template: 'Шаблон кода', fields: 'Поля: {{list}}', noFields: 'Полей нет: добавьте {{mark}}, чтобы значение можно было менять',
    save: 'Создать блок', cancel: 'Отмена', remove: 'Удалить свой блок', export: 'Сохранить набор в файл', import: 'Загрузить набор из файла',
    imported_one: 'Загружен {{count}} блок', imported_few: 'Загружено {{count}} блока', imported_many: 'Загружено {{count}} блоков', imported_other: 'Загружено {{count}} блока',
    importFailed: 'Файл не похож на набор блоков BlockCode',
  },
  ai: {
    title: 'ИИ и агенты', toScheme: 'Собрать схему агента', schemeFailed: 'Не удалось создать схему агента',
    note: 'Код моделей запускается в вашем окружении (нужны scikit-learn, PyTorch). Блоки «agent.…» — описание агента: кнопка «Собрать схему агента» переносит его в Agent Studio.',
    groups: { data: 'Данные', model: 'Модели', train: 'Обучение', eval: 'Оценка', llm: 'Языковые модели', agent: 'Схема агента' },
    // Названия блоков набора (ключ — id блока без «ai.», точки заменены на «_»).
    blocks: { sk_import: 'Подключить scikit-learn и pandas', data_csv: 'Загрузить таблицу', data_xy: 'Признаки и ответ', data_split: 'Разделить на обучение и проверку', model_forest: 'Модель: случайный лес', model_logreg: 'Модель: логистическая регрессия', model_linreg: 'Модель: линейная регрессия', torch_import: 'Подключить PyTorch', torch_mlp: 'Нейросеть из слоёв', train_fit: 'Обучить модель', torch_optim: 'Оптимизатор Adam', torch_loss: 'Функция потерь', torch_loop: 'Цикл обучения нейросети', torch_save: 'Сохранить нейросеть', eval_predict: 'Предсказать', eval_accuracy: 'Точность', llm_client: 'Подключить языковую модель', llm_ask: 'Спросить модель', agent_new: 'Агент', agent_input: 'Вход агента', agent_prompt: 'Подсказка модели', agent_llm: 'Языковая модель', agent_tool: 'Инструмент', agent_remember: 'Запомнить', agent_recall: 'Вспомнить', agent_transform: 'Преобразовать текст', agent_approve: 'Подтверждение человеком', agent_output: 'Результат агента' },
  },
  rename: {
    title: 'Переименовать во всём файле', desc: 'Меняются только имена в коде, строки и комментарии остаются как есть. Отмена — Ctrl+Z.',
    from: 'Имя', to: 'Новое имя', ok: 'Переименовать', none: 'Имя «{{name}}» в коде файла не найдено',
  },
  canvas: { move: 'Перетащите, чтобы переставить карточку (код не меняется)', reset: 'Разложить карточки заново' },
  project: {
    title: 'Поиск по проекту', placeholder: 'Имя функции, класса или текст', definitions: 'Определения',
    matches_one: '{{count}} совпадение в тексте', matches_few: '{{count}} совпадения в тексте', matches_many: '{{count}} совпадений в тексте', matches_other: '{{count}} совпадения в тексте',
    indexing: 'Разбор проекта: {{done}} из {{total}} файлов…', indexingStart: 'Разбор проекта…',
    stats_one: 'Файлов с кодом: {{count}}, строк: {{lines}}, определений: {{symbols}}. Ctrl+щелчок по имени в блоке — переход к определению.',
    stats_few: 'Файлов с кодом: {{count}}, строк: {{lines}}, определений: {{symbols}}. Ctrl+щелчок по имени в блоке — переход к определению.',
    stats_many: 'Файлов с кодом: {{count}}, строк: {{lines}}, определений: {{symbols}}. Ctrl+щелчок по имени в блоке — переход к определению.',
    stats_other: 'Файлов с кодом: {{count}}, строк: {{lines}}, определений: {{symbols}}. Ctrl+щелчок по имени в блоке — переход к определению.',
    notFound: 'Определение «{{name}}» в проекте не найдено',
  },
  menu: {
    label: 'Действия с блоком', edit: 'Править текст', duplicate: 'Копия', delete: 'Удалить', moveUp: 'Выше', moveDown: 'Ниже',
    indent: 'Вложить в блок выше', outdent: 'Вынести из блока', showCode: 'Показать в коде', showMap: 'Показать на карте', explain: 'Объяснить (AI)', makeBlock: 'Сделать блоком…', rename: 'Переименовать…',
  },
};

export const ubEn: typeof ubRu = {
  tree: 'File blocks',
  expand: 'Expand',
  collapse: 'Collapse',
  collapsed_one: '{{count}} more block',
  collapsed_few: '{{count}} more blocks',
  collapsed_many: '{{count}} more blocks',
  collapsed_other: '{{count}} more blocks',
  error: 'Parse error here: the text is kept as is',
  empty: { body: 'Empty — drop a block here' },
  edit: { label: 'Block text' },
  kind: {
    function: 'Function', type: 'Type', branch: 'Condition', loop: 'Loop', try: 'Error handling', import: 'Import',
    jump: 'Jump', assign: 'Variable', call: 'Action', comment: 'Comment', statement: 'Statement', raw: 'Not parsed', custom: 'Custom block',
  },
  snip: {
    print: 'Print', assign: 'Variable', if: 'If', ifElse: 'If … else', for: 'Repeat N times', forEach: 'For each',
    while: 'While', function: 'Function', return: 'Return', class: 'Class', try: 'Try', import: 'Import', comment: 'Comment',
  },
  palette: {
    title: 'Blocks', search: 'Find a block', none: 'Nothing found', hint: 'Drag a block into the file or click to insert after the selection',
    show: 'Show palette', hide: 'Hide palette',
  },
  studio: {
    file: 'File', noFiles: 'The project has no code files', noFilesDesc: 'Create a file in Code — blocks will appear by themselves.',
    unsupported: 'This language is not supported by blocks yet', unsupportedDesc: 'Blocks work for Python, JavaScript, TypeScript, C, C++, Java, C#, Go and Rust.',
    loading: 'Parsing code…', parseFailed: 'Could not load the language parser', retry: 'Retry',
    viewBlocks: 'Blocks', viewSplit: 'Blocks and code', viewCanvas: 'Canvas', view: 'View',
    toCode: 'Show as code', toBlocks: 'Show as blocks', convert: 'Blocks ⇄ code conversion',
    undo: 'Undo', redo: 'Redo', collapseAll: 'Collapse all', expandAll: 'Expand all',
    save: 'Save', saved: 'Saved', unsaved: 'Unsaved',
    stats: '{{blocks}} blocks · {{lines}} lines', errors: 'parse errors: {{count}}',
    keys: 'Keys: ↑↓ select, Enter edit, Alt+↑↓ move, Tab nest, Shift+Tab unnest, Ctrl+D duplicate, Delete remove',
  },
  custom: {
    title: 'My blocks', badge: 'Custom block: fields change the code by its template', empty: 'None yet. Select a block, right-click → “Make a block”.',
    makeTitle: 'Make a block', makeDesc: 'A template is code where {{mark}} marks a field. Such places in any file of this language are shown as one block with fields.',
    name: 'Block name', template: 'Code template', fields: 'Fields: {{list}}', noFields: 'No fields: add {{mark}} to make a value editable',
    save: 'Create block', cancel: 'Cancel', remove: 'Delete custom block', export: 'Save the set to a file', import: 'Load a set from a file',
    imported_one: '{{count}} block loaded', imported_few: '{{count}} blocks loaded', imported_many: '{{count}} blocks loaded', imported_other: '{{count}} blocks loaded',
    importFailed: 'The file is not a BlockCode block set',
  },
  ai: {
    title: 'AI and agents', toScheme: 'Build agent scheme', schemeFailed: 'Could not create the agent scheme',
    note: 'Model code runs in your environment (scikit-learn, PyTorch required). “agent.…” blocks describe an agent: “Build agent scheme” moves it to Agent Studio.',
    groups: { data: 'Data', model: 'Models', train: 'Training', eval: 'Evaluation', llm: 'Language models', agent: 'Agent scheme' },
    blocks: { sk_import: 'Import scikit-learn and pandas', data_csv: 'Load a table', data_xy: 'Features and target', data_split: 'Split into train and test', model_forest: 'Model: random forest', model_logreg: 'Model: logistic regression', model_linreg: 'Model: linear regression', torch_import: 'Import PyTorch', torch_mlp: 'Neural network of layers', train_fit: 'Train the model', torch_optim: 'Adam optimizer', torch_loss: 'Loss function', torch_loop: 'Neural network training loop', torch_save: 'Save the neural network', eval_predict: 'Predict', eval_accuracy: 'Accuracy', llm_client: 'Connect a language model', llm_ask: 'Ask the model', agent_new: 'Agent', agent_input: 'Agent input', agent_prompt: 'Model prompt', agent_llm: 'Language model', agent_tool: 'Tool', agent_remember: 'Remember', agent_recall: 'Recall', agent_transform: 'Transform text', agent_approve: 'Human approval', agent_output: 'Agent result' },
  },
  rename: {
    title: 'Rename in the whole file', desc: 'Only names in code change; strings and comments stay as they are. Undo with Ctrl+Z.',
    from: 'Name', to: 'New name', ok: 'Rename', none: 'Name “{{name}}” not found in the file code',
  },
  canvas: { move: 'Drag to move the card (the code does not change)', reset: 'Lay out cards again' },
  project: {
    title: 'Search project', placeholder: 'Function or class name, or text', definitions: 'Definitions',
    matches_one: '{{count}} text match', matches_few: '{{count}} text matches', matches_many: '{{count}} text matches', matches_other: '{{count}} text matches',
    indexing: 'Indexing project: {{done}} of {{total}} files…', indexingStart: 'Indexing project…',
    stats_one: '{{count}} code file, {{lines}} lines, {{symbols}} definitions. Ctrl+click a name in a block to go to its definition.',
    stats_few: '{{count}} code files, {{lines}} lines, {{symbols}} definitions. Ctrl+click a name in a block to go to its definition.',
    stats_many: '{{count}} code files, {{lines}} lines, {{symbols}} definitions. Ctrl+click a name in a block to go to its definition.',
    stats_other: '{{count}} code files, {{lines}} lines, {{symbols}} definitions. Ctrl+click a name in a block to go to its definition.',
    notFound: 'Definition of “{{name}}” not found in the project',
  },
  menu: {
    label: 'Block actions', edit: 'Edit text', duplicate: 'Duplicate', delete: 'Delete', moveUp: 'Move up', moveDown: 'Move down',
    indent: 'Nest into block above', outdent: 'Move out of block', showCode: 'Show in code', showMap: 'Show on map', explain: 'Explain (AI)', makeBlock: 'Make a block…', rename: 'Rename…',
  },
};

let done = false;
export function registerUbI18n(): void {
  if (done && i18n.hasResourceBundle('ru', 'bcUb')) return;
  done = true;
  i18n.addResourceBundle('ru', 'bcUb', ubRu as unknown as Dict, true, true);
  i18n.addResourceBundle('en', 'bcUb', ubEn as unknown as Dict, true, true);
}
