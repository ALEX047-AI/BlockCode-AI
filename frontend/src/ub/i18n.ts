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
    viewBlocks: 'Блоки', viewSplit: 'Блоки и код', view: 'Вид',
    toCode: 'Показать как код', toBlocks: 'Показать как блоки', convert: 'Перегонка блоки ⇄ код',
    undo: 'Отменить', redo: 'Повторить', collapseAll: 'Свернуть всё', expandAll: 'Развернуть всё',
    save: 'Сохранить', saved: 'Сохранено', unsaved: 'Не сохранено',
    stats: '{{blocks}} блоков · {{lines}} строк', errors: 'ошибок разбора: {{count}}',
    keys: 'Клавиши: ↑↓ — выбор, Enter — править, Alt+↑↓ — переместить, Tab — вложить, Shift+Tab — вынести, Ctrl+D — копия, Delete — удалить',
  },
  menu: {
    label: 'Действия с блоком', edit: 'Править текст', duplicate: 'Копия', delete: 'Удалить', moveUp: 'Выше', moveDown: 'Ниже',
    indent: 'Вложить в блок выше', outdent: 'Вынести из блока', showCode: 'Показать в коде', showMap: 'Показать на карте', explain: 'Объяснить (AI)',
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
    viewBlocks: 'Blocks', viewSplit: 'Blocks and code', view: 'View',
    toCode: 'Show as code', toBlocks: 'Show as blocks', convert: 'Blocks ⇄ code conversion',
    undo: 'Undo', redo: 'Redo', collapseAll: 'Collapse all', expandAll: 'Expand all',
    save: 'Save', saved: 'Saved', unsaved: 'Unsaved',
    stats: '{{blocks}} blocks · {{lines}} lines', errors: 'parse errors: {{count}}',
    keys: 'Keys: ↑↓ select, Enter edit, Alt+↑↓ move, Tab nest, Shift+Tab unnest, Ctrl+D duplicate, Delete remove',
  },
  menu: {
    label: 'Block actions', edit: 'Edit text', duplicate: 'Duplicate', delete: 'Delete', moveUp: 'Move up', moveDown: 'Move down',
    indent: 'Nest into block above', outdent: 'Move out of block', showCode: 'Show in code', showMap: 'Show on map', explain: 'Explain (AI)',
  },
};

let done = false;
export function registerUbI18n(): void {
  if (done && i18n.hasResourceBundle('ru', 'bcUb')) return;
  done = true;
  i18n.addResourceBundle('ru', 'bcUb', ubRu as unknown as Dict, true, true);
  i18n.addResourceBundle('en', 'bcUb', ubEn as unknown as Dict, true, true);
}
