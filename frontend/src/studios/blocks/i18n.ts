/**
 * Строки Block Studio (пространство имён i18next `bcBlocks`, ru — основной, en). Общие словари
 * src/i18n/{ru,en}.ts не меняются: пакет добавляется через addResourceBundle при загрузке студии.
 * Использование: t('bcBlocks:studio.title').
 */
import { i18n } from '../../i18n';

export const blocksRu = {
  cat: {
    Variables: 'Переменные', Logic: 'Логика', Mathematics: 'Математика', Text: 'Текст', Lists: 'Списки',
    Collections: 'Коллекции', Loops: 'Циклы', Conditions: 'Условия', Functions: 'Функции', InputOutput: 'Ввод / вывод',
    Exceptions: 'Исключения', Classes: 'Классы', Modules: 'Модули', AI: 'AI', API: 'API',
  },
  b: {
    // Подписи блоков — синтаксис Python (одинаково в ru и en): блок читается как строка кода.
    assign: '', change: '', declare: '', multiline: 'Многострочный текст', docstring: '"""',
    forEach: 'for', in: 'in', do: '', return: 'return', exprStatement: '', input: 'input(',
    raise: 'raise', from: 'from', assert: 'assert', aiPrompt: 'ai.ask(', model: 'model=',
    apiRequest: 'http', body: 'json=', decorators: 'Декораторы (по одному в строке)', method: 'def',
    function: 'def', call: '', try: 'try', except: 'except', as: 'as', else: 'else',
    finally: 'finally', class: 'class', raw: 'код-блок · только чтение',
    forRange: 'for %1 in range( %2 , %3 , %4 )',
    forRangeTooltip: 'Цикл for … in range(от, до, шаг): верхняя граница не включается, как в Python.',
    menu: {
      add_item: 'Добавить элемент', remove_item: 'Убрать элемент', add_arg: 'Добавить аргумент', remove_arg: 'Убрать аргумент',
      add_handler: 'Добавить except', remove_handler: 'Убрать except', add_else: 'Добавить else', remove_else: 'Убрать else',
      add_finally: 'Добавить finally', remove_finally: 'Убрать finally', add_base: 'Добавить базовый класс',
      remove_base: 'Убрать базовый класс', add_cmp: 'Добавить сравнение', remove_cmp: 'Убрать сравнение',
    },
  },
  inspector: {
    panel: 'Инспектор блока', empty: 'Блок не выбран', emptyDesc: 'Выберите блок на холсте, чтобы увидеть его тип, строки Python и узел UPG.',
    title: 'Блок', block: 'Тип', notGenerated: 'не сгенерирован', template: 'Шаблон Python', noUpg: 'нет узла UPG',
    executable: 'Исполняемый', notExecutable: 'Не исполняется интерпретатором', readOnly: 'Только чтение',
    readOnlyDesc: 'Код-блок хранит исходный Python дословно: конструкция не поддержана словарём блоков. Править — в Code Studio.',
    disabled: 'Блок отключён', comment: 'Комментарий',
  },
  studio: {
    file: 'Файл', autoSync: 'Автосинхронизация', autoSyncTitle: 'Записывать сгенерированный код в файл после каждого изменения блоков',
    cleanup: 'Упорядочить блоки', diff: 'Сравнить', emptyTitle: 'У файла {{path}} ещё нет блоков',
    emptyDesc: 'Импортируйте Python-код в блоки: неподдержанные конструкции станут код-блоками только для чтения.',
    genWarnings: 'Предупреждения генератора: {{count}}', link: 'строка {{line}} ⇄ блок {{id}}',
    lod: 'Упрощённая отрисовка (масштаб < 40 %)', minimap: 'Миникарта', minimapTitle: 'Миникарта: прямоугольники верхних блоков и видимая область; клик или перетаскивание — прокрутка',
    noBlocks: 'На холсте нет блоков', noPython: 'Не Python-файл', noPythonDesc: 'Блоки доступны только для файлов .py. Выберите Python-файл в дереве проекта.',
    readOnly: 'только чтение', redo: 'Повторить', undo: 'Отменить', saveError: 'не сохранено', saved: 'сохранено · v{{v}}', saving: 'сохранение…',
    zoomIn: 'Увеличить', zoomOut: 'Уменьшить', generate: 'Сгенерировать код',
  },
  toast: {
    aiAsked: 'Вопрос отправлен AI', aiAskedDesc: 'Предложение блоков появится в панели AI.',
    fileChanged: 'Файл изменился на сервере', importFailed: 'Импорт не удался', imported: 'Код импортирован в блоки',
    importedDesc: 'Поддержано операторов: {{done}} из {{total}}, код-блоков: {{raw}}', keepFailed: 'Не удалось сохранить код-блоки',
    kept: 'Правки сохранены как код-блоки', keptDesc: 'Код-блоков: {{count}}', loadFailed: 'Не удалось загрузить блоки',
    readFailed: 'Не удалось прочитать файл', reload: 'Перезагрузить', reverted: 'Код откатен', revertedDesc: '{{path}}: восстановлена версия из блоков',
    saveFailed: 'Не удалось сохранить блоки', undo: 'Отменить', undoFailed: 'Отмена не удалась', undone: 'Предыдущая версия восстановлена',
    upToDate: 'Код уже совпадает с блоками', writeFailed: 'Не удалось записать файл', written: 'Код записан из блоков',
    writtenDesc: '{{path}} обновлён; предыдущая версия сохранена в истории', wsConflict: 'Блоки изменены в другой вкладке',
  },
  diverge: {
    bannerTitle: 'Код и блоки разошлись', resolve: 'Разрешить…', how: 'Как поступить?', later: 'Позже', busy: 'Выполняется…',
    title: 'Расхождение: {{path}}', desc: 'Файл изменён вручную после последней генерации (строки: {{lines}}). Генерация приостановлена до решения.',
    suspended: 'Генерация приостановлена: код изменён вручную', fromBlocks: 'Из блоков', currentCode: 'Текущий код',
    lines: 'строки {{lines}}', unsupported: 'неподдержанных конструкций: {{count}}', unsupportedTitle: 'Неподдержанные конструкции',
    always: 'Запомнить выбор для этого файла', aiBlocks: 'AI: предложить блоки',
    aiQuestion: 'Файл {{path}} изменён вручную (строки {{lines}}). Предложи блоки, эквивалентные новому коду.',
    state: {
      in_sync: '{{path}}: код и блоки совпадают.', code_edited: '{{path}}: код изменён вручную после генерации.',
      blocks_edited: '{{path}}: блоки изменены, код ещё не сгенерирован.', conflict: '{{path}}: изменены и код, и блоки.',
      unsupported: '{{path}}: в коде есть конструкции, которые блоки не поддерживают.',
    },
    action: {
      import_to_blocks: { title: 'Импортировать в блоки', desc: 'Перестроить блоки из текущего кода (строки {{lines}}).', button: 'Импортировать' },
      keep_code_block: { title: 'Оставить код-блоком', desc: 'Сохранить ручные правки как код-блоки только для чтения.', button: 'Оставить' },
      revert_code: { title: 'Откатить код', desc: 'Вернуть файл к версии, сгенерированной из блоков (из истории).', button: 'Откатить' },
      ai_suggest_blocks: { title: 'AI: предложить блоки', desc: 'Спросить AI, какие блоки соответствуют правкам.', button: 'Спросить AI' },
    },
  },
  search: {
    title: 'Поиск блока', placeholder: 'Найти блок…', none: 'Ничего не найдено', insert: 'Enter — вставить',
    wrap: 'Shift+Enter — обернуть выбранный', wrapNeedsSel: 'выберите блок, чтобы обернуть', cannotWrap: 'Этот блок не может обернуть выбранный',
  },
  menu: {
    showPython: 'Показать строки Python', showCode: 'Показать в коде', showMap: 'Показать на карте', showTrace: 'Показать в трассе',
    explain: 'Спросить AI', explainQuestion: 'Объясни блок {{type}} в {{path}} (строка {{line}}).',
    explainQuestionCode: 'Объясни блок {{type}} в {{path}}:\n{{code}}',
  },
  cmd: { generate: 'Блоки: сгенерировать код в файл', search: 'Блоки: найти блок', import: 'Импортировать в блоки', split: 'Блоки | Python', fit: 'Блоки: показать всё' },
  preview: {
    title: 'Записать код из блоков в {{path}}?', revertTitle: 'Откатить {{path}} к версии из блоков?',
    desc: 'Предыдущая версия файла останется в истории, отмена доступна в уведомлении.', before: 'Сейчас в файле', after: 'Будет записано',
    write: 'Записать', revert: 'Откатить',
  },
  history: {
    title: 'История блоков', desc: 'Сохранённые версии рабочей области', empty: 'Истории пока нет',
    reason: { import: 'импорт из кода', other: 'сохранение' },
  },
};

type Dict = { [k: string]: string | Dict };

export const blocksEn: typeof blocksRu = {
  cat: {
    Variables: 'Variables', Logic: 'Logic', Mathematics: 'Mathematics', Text: 'Text', Lists: 'Lists',
    Collections: 'Collections', Loops: 'Loops', Conditions: 'Conditions', Functions: 'Functions', InputOutput: 'Input / Output',
    Exceptions: 'Exceptions', Classes: 'Classes', Modules: 'Modules', AI: 'AI', API: 'API',
  },
  b: {
    // Подписи блоков — синтаксис Python (одинаково в ru и en): блок читается как строка кода.
    assign: '', change: '', declare: '', multiline: 'Multiline text', docstring: '"""',
    forEach: 'for', in: 'in', do: '', return: 'return', exprStatement: '', input: 'input(',
    raise: 'raise', from: 'from', assert: 'assert', aiPrompt: 'ai.ask(', model: 'model=',
    apiRequest: 'http', body: 'json=', decorators: 'Decorators (one per line)', method: 'def',
    function: 'def', call: '', try: 'try', except: 'except', as: 'as', else: 'else',
    finally: 'finally', class: 'class', raw: 'code block · read-only',
    forRange: 'for %1 in range( %2 , %3 , %4 )',
    forRangeTooltip: 'for … in range(from, to, step): the upper bound is excluded, as in Python.',
    menu: {
      add_item: 'Add item', remove_item: 'Remove item', add_arg: 'Add argument', remove_arg: 'Remove argument',
      add_handler: 'Add except', remove_handler: 'Remove except', add_else: 'Add else', remove_else: 'Remove else',
      add_finally: 'Add finally', remove_finally: 'Remove finally', add_base: 'Add base class',
      remove_base: 'Remove base class', add_cmp: 'Add comparison', remove_cmp: 'Remove comparison',
    },
  },
  inspector: {
    panel: 'Block inspector', empty: 'No block selected', emptyDesc: 'Select a block on the canvas to see its type, Python lines and UPG node.',
    title: 'Block', block: 'Type', notGenerated: 'not generated', template: 'Python template', noUpg: 'no UPG node',
    executable: 'Executable', notExecutable: 'Not executable by the interpreter', readOnly: 'Read-only',
    readOnlyDesc: 'A code block keeps the source Python verbatim: the construct is not in the block vocabulary. Edit it in Code Studio.',
    disabled: 'Block is disabled', comment: 'Comment',
  },
  studio: {
    file: 'File', autoSync: 'Auto-sync', autoSyncTitle: 'Write generated code to the file after every block change',
    cleanup: 'Clean up blocks', diff: 'Compare', emptyTitle: '{{path}} has no blocks yet',
    emptyDesc: 'Import the Python code into blocks: unsupported constructs become read-only code blocks.',
    genWarnings: 'Generator warnings: {{count}}', link: 'line {{line}} ⇄ block {{id}}',
    lod: 'Simplified rendering (zoom < 40 %)', minimap: 'Minimap', minimapTitle: 'Minimap: top-block rectangles and the viewport; click or drag to scroll',
    noBlocks: 'No blocks on the canvas', noPython: 'Not a Python file', noPythonDesc: 'Blocks are available for .py files only. Pick a Python file in the project tree.',
    readOnly: 'read-only', redo: 'Redo', undo: 'Undo', saveError: 'not saved', saved: 'saved · v{{v}}', saving: 'saving…',
    zoomIn: 'Zoom in', zoomOut: 'Zoom out', generate: 'Generate code',
  },
  toast: {
    aiAsked: 'Question sent to AI', aiAskedDesc: 'Block suggestions will appear in the AI panel.',
    fileChanged: 'File changed on the server', importFailed: 'Import failed', imported: 'Code imported into blocks',
    importedDesc: 'Supported statements: {{done}} of {{total}}, code blocks: {{raw}}', keepFailed: 'Could not keep code blocks',
    kept: 'Edits kept as code blocks', keptDesc: 'Code blocks: {{count}}', loadFailed: 'Could not load blocks',
    readFailed: 'Could not read the file', reload: 'Reload', reverted: 'Code reverted', revertedDesc: '{{path}}: restored the version from blocks',
    saveFailed: 'Could not save blocks', undo: 'Undo', undoFailed: 'Undo failed', undone: 'Previous version restored',
    upToDate: 'Code already matches the blocks', writeFailed: 'Could not write the file', written: 'Code written from blocks',
    writtenDesc: '{{path}} updated; the previous version is kept in history', wsConflict: 'Blocks changed in another tab',
  },
  diverge: {
    bannerTitle: 'Code and blocks diverged', resolve: 'Resolve…', how: 'What to do?', later: 'Later', busy: 'Working…',
    title: 'Divergence: {{path}}', desc: 'The file was edited by hand after the last generation (lines: {{lines}}). Generation is suspended until resolved.',
    suspended: 'Generation suspended: code was edited by hand', fromBlocks: 'From blocks', currentCode: 'Current code',
    lines: 'lines {{lines}}', unsupported: 'unsupported constructs: {{count}}', unsupportedTitle: 'Unsupported constructs',
    always: 'Remember the choice for this file', aiBlocks: 'AI: suggest blocks',
    aiQuestion: 'File {{path}} was edited by hand (lines {{lines}}). Suggest blocks equivalent to the new code.',
    state: {
      in_sync: '{{path}}: code and blocks match.', code_edited: '{{path}}: code was edited by hand after generation.',
      blocks_edited: '{{path}}: blocks changed, code not generated yet.', conflict: '{{path}}: both code and blocks changed.',
      unsupported: '{{path}}: the code has constructs blocks do not support.',
    },
    action: {
      import_to_blocks: { title: 'Import into blocks', desc: 'Rebuild blocks from the current code (lines {{lines}}).', button: 'Import' },
      keep_code_block: { title: 'Keep as code block', desc: 'Keep the manual edits as read-only code blocks.', button: 'Keep' },
      revert_code: { title: 'Revert code', desc: 'Restore the file to the version generated from blocks (from history).', button: 'Revert' },
      ai_suggest_blocks: { title: 'AI: suggest blocks', desc: 'Ask AI which blocks match the edits.', button: 'Ask AI' },
    },
  },
  search: {
    title: 'Block search', placeholder: 'Find a block…', none: 'Nothing found', insert: 'Enter — insert',
    wrap: 'Shift+Enter — wrap selection', wrapNeedsSel: 'select a block to wrap', cannotWrap: 'This block cannot wrap the selection',
  },
  menu: {
    showPython: 'Show Python lines', showCode: 'Show in code', showMap: 'Show on map', showTrace: 'Show in trace',
    explain: 'Ask AI', explainQuestion: 'Explain block {{type}} in {{path}} (line {{line}}).',
    explainQuestionCode: 'Explain block {{type}} in {{path}}:\n{{code}}',
  },
  cmd: { generate: 'Blocks: generate code into file', search: 'Blocks: find block', import: 'Import into blocks', split: 'Blocks | Python', fit: 'Blocks: fit all' },
  preview: {
    title: 'Write code from blocks into {{path}}?', revertTitle: 'Revert {{path}} to the version from blocks?',
    desc: 'The previous file version stays in history; undo is available in the notification.', before: 'Currently in file', after: 'Will be written',
    write: 'Write', revert: 'Revert',
  },
  history: {
    title: 'Block history', desc: 'Saved workspace versions', empty: 'No history yet',
    reason: { import: 'import from code', other: 'save' },
  },
};

let done = false;
export function registerBlocksI18n(): void {
  if (done && i18n.hasResourceBundle('ru', 'bcBlocks')) return;
  done = true;
  i18n.addResourceBundle('ru', 'bcBlocks', blocksRu as unknown as Dict, true, true);
  i18n.addResourceBundle('en', 'bcBlocks', blocksEn as unknown as Dict, true, true);
}
