/**
 * Строки Code Studio (пространство имён i18next `bcCode`; ru — основной, en). Общие словари не меняются.
 * Использование: t('bcCode:tree.newFile').
 */
import { i18n } from '../../i18n';

export const codeRu = {
  common: { ok: 'Готово' },
  crumbs: 'Путь к файлу',
  external: {
    refreshed: 'Файл обновлён: его изменила другая подсистема',
    conflicted: 'Файл {{path}} изменён другой подсистемой, а у вас есть несохранённые правки',
    conflictedDesc: 'Ваши правки сохранены в редакторе. При сохранении откроется сравнение «моя / входящая».',
    kept: 'Несохранённые правки проекта {{pid}} сохранены в памяти редактора',
    keptDesc: 'Вернитесь в проект и сохраните файлы: {{paths}}',
  },
  toast: {
    saved: 'Файл сохранён', saveFailed: 'Не удалось сохранить файл', analyzeFailed: 'Анализ проекта не выполнен',
    createFailed: 'Не удалось создать файл', renamed: 'Переименовано', renameFailed: 'Не удалось переименовать',
    deleted: 'Удалено', deleteFailed: 'Не удалось удалить',
  },
  editor: {
    goToDefinition: 'Перейти к определению (UPG)', askAi: 'Спросить AI о выделенном', showIn: 'Показать в…',
    askAiQuestion: 'Объясни фрагмент {{path}}, строки {{from}}–{{to}}:\n{{code}}',
    noEntity: 'Под курсором нет сущности UPG — выполните анализ проекта',
    noFile: 'Файл не открыт', noFileDesc: 'Выберите файл в дереве проекта слева или создайте новый.',
    loading: 'Загрузка файла…', loadFailed: 'Не удалось открыть файл',
  },
  peek: {
    title: 'Определение', notFound: 'Определение «{{word}}» не найдено в UPG',
    notFoundDesc: 'Переход работает по графу анализатора (без LSP): встроенные функции и внешние модули не индексируются.',
    noGraph: 'Граф проекта ещё не построен — нажмите «Анализировать».',
    go: 'Перейти', onMap: 'На карте', inBlocks: 'В блоках', via: 'Найдено через Unified Project Graph (анализ AST, не LSP)',
  },
  marks: {
    manual: '✎ Ручная правка после генерации из блоков', ai: 'AI: строка из принятого changeset',
    exec: '▶ Активная строка исполнения', error: '✕ Ошибка анализатора',
  },
  tabs: { label: 'Открытые файлы', unsaved: 'Есть несохранённые изменения', close: 'Закрыть {{name}}' },
  tree: {
    newFile: 'Новый файл', newFolder: 'Новая папка', rename: 'Переименовать', copyPath: 'Копировать путь',
    history: 'История файла', delete: 'Удалить', refresh: 'Обновить', emptyFolder: 'пустая', menu: 'Действия с файлом',
    deleteTitle: 'Удалить?', deleteFileText: 'Файл {{path}} будет удалён из проекта.',
    deleteFolderText: 'Папка {{path}} и файлы в ней ({{count}}) будут удалены.',
    deleteNote: 'Удаление записывается новой ревизией проекта: его можно отменить через восстановление ревизии в Hub.',
    name: 'Имя', root: 'в корне проекта',
    dialog: { newFile: 'Новый файл', newFolder: 'Новая папка', rename: 'Переименовать' },
    err: {
      empty: 'Введите имя', slash: 'Имя не может содержать / или \\', dots: 'Недопустимое имя',
      control: 'Имя содержит управляющие символы', tooLong: 'Путь длиннее 240 символов', exists: 'Такой файл или папка уже есть',
    },
  },
  outline: {
    title: 'Outline', noFile: 'Откройте файл Python', notPython: 'Outline строится для файлов Python',
    notAnalyzed: 'Файл ещё не проанализирован', failed: 'Не удалось получить outline', empty: 'Нет функций и классов',
  },
  history: {
    title: 'История файла', noFile: 'Откройте файл', failed: 'Не удалось загрузить историю', empty: 'Снимков пока нет',
    emptyDesc: 'Снимок предыдущей версии создаётся при каждом сохранении.',
    source: { code: 'правка в коде', blocks: 'из блоков', ai: 'AI changeset', app_builder: 'App Builder', mobile: 'мобильная версия', restore: 'восстановление', other: 'изменение' },
    dialogTitle: 'История: {{path}}', dialogDesc: 'Снимок от {{at}} ({{source}}) слева, текущий текст справа.',
    nothing: 'Снимок не выбран', restore: 'Восстановить эту версию', was: 'Было (снимок)', now: 'Стало (сейчас)',
  },
  problems: {
    source: 'Анализатор AST BlockCode', generated: 'Строка кода, сгенерированного из блоков', fromBlocks: 'из блоков',
  },
  conflict: {
    title: 'Конфликт сохранения: {{path}}',
    desc: 'Файл изменён на сервере после того, как вы начали редактирование. Слева — входящая версия, справа — ваша (её можно править).',
    askAi: 'Объясни конфликт версий файла {{path}}: что изменилось во входящей версии и как объединить её с моими правками?',
    explain: 'AI: объяснить', theirs: 'Принять входящую', both: 'Обе', saveMerged: 'Сохранить объединение', mine: 'Принять мою',
    mergedNote: 'Справа — обе версии подряд в различающихся местах. Проверьте и уберите лишнее перед сохранением.',
    theirsLabel: 'Входящая (на сервере)', mergedLabel: 'Объединение (правится)', mineLabel: 'Моя версия (правится)',
  },
  closeDirty: { title: 'Сохранить изменения?', discard: 'Не сохранять', text: 'В файле {{path}} есть несохранённые изменения.' },
  cmd: {
    save: 'Сохранить файл', saveAll: 'Сохранить все файлы', split: 'Разделить редактор', unsplit: 'Убрать разделение',
    format: 'Форматировать: отступы и пробелы', history: 'История файла', analyze: 'Анализировать проект',
    closeTab: 'Закрыть вкладку', find: 'Найти и заменить (Ctrl F / Ctrl H)',
  },
  sync: {
    manual: 'строки {{lines}} правлены вручную после генерации из блоков',
    manualTitle: 'Блоки этого файла разошлись с кодом. Разрешите расхождение в Block Studio.',
  },
  status: {
    python: 'Python: подсветка и анализ AST (без LSP)', lang: 'Язык: {{lang}} (подсветка Monaco)',
    lspTitle: 'Подсветка — грамматика Monaco, диагностика и переход к определению — анализатор AST backend и UPG. Языковой сервер не используется.',
    formatNote: 'Форматирование: только отступы и хвостовые пробелы (без black)',
    focus: 'Группа {{group}}: {{file}}',
  },
};

type Dict = { [k: string]: string | Dict };

export const codeEn: typeof codeRu = {
  common: { ok: 'Done' },
  crumbs: 'File path',
  external: {
    refreshed: 'File updated: it was changed by another subsystem',
    conflicted: 'File {{path}} was changed by another subsystem while you have unsaved edits',
    conflictedDesc: 'Your edits are kept in the editor. Saving will open the “mine / incoming” comparison.',
    kept: 'Unsaved edits of project {{pid}} are kept in editor memory',
    keptDesc: 'Return to the project and save the files: {{paths}}',
  },
  toast: {
    saved: 'File saved', saveFailed: 'Could not save the file', analyzeFailed: 'Project analysis failed',
    createFailed: 'Could not create the file', renamed: 'Renamed', renameFailed: 'Could not rename',
    deleted: 'Deleted', deleteFailed: 'Could not delete',
  },
  editor: {
    goToDefinition: 'Go to definition (UPG)', askAi: 'Ask AI about selection', showIn: 'Show in…',
    askAiQuestion: 'Explain {{path}}, lines {{from}}–{{to}}:\n{{code}}',
    noEntity: 'No UPG entity under the cursor — analyze the project',
    noFile: 'No file open', noFileDesc: 'Pick a file in the project tree on the left or create a new one.',
    loading: 'Loading file…', loadFailed: 'Could not open the file',
  },
  peek: {
    title: 'Definition', notFound: 'Definition of “{{word}}” not found in UPG',
    notFoundDesc: 'Navigation uses the analyzer graph (no LSP): builtins and external modules are not indexed.',
    noGraph: 'The project graph is not built yet — press “Analyze”.',
    go: 'Go to', onMap: 'On map', inBlocks: 'In blocks', via: 'Found via the Unified Project Graph (AST analysis, not LSP)',
  },
  marks: {
    manual: '✎ Manual edit after block generation', ai: 'AI: line from an accepted changeset',
    exec: '▶ Active execution line', error: '✕ Analyzer error',
  },
  tabs: { label: 'Open files', unsaved: 'Unsaved changes', close: 'Close {{name}}' },
  tree: {
    newFile: 'New file', newFolder: 'New folder', rename: 'Rename', copyPath: 'Copy path',
    history: 'File history', delete: 'Delete', refresh: 'Refresh', emptyFolder: 'empty', menu: 'File actions',
    deleteTitle: 'Delete?', deleteFileText: 'File {{path}} will be removed from the project.',
    deleteFolderText: 'Folder {{path}} and its files ({{count}}) will be deleted.',
    deleteNote: 'Deletion is recorded as a new project revision: it can be undone by restoring a revision in the Hub.',
    name: 'Name', root: 'in the project root',
    dialog: { newFile: 'New file', newFolder: 'New folder', rename: 'Rename' },
    err: {
      empty: 'Enter a name', slash: 'The name cannot contain / or \\', dots: 'Invalid name',
      control: 'The name contains control characters', tooLong: 'The path is longer than 240 characters', exists: 'A file or folder with this name exists',
    },
  },
  outline: {
    title: 'Outline', noFile: 'Open a Python file', notPython: 'Outline is built for Python files',
    notAnalyzed: 'The file is not analyzed yet', failed: 'Could not load the outline', empty: 'No functions or classes',
  },
  history: {
    title: 'File history', noFile: 'Open a file', failed: 'Could not load the history', empty: 'No snapshots yet',
    emptyDesc: 'A snapshot of the previous version is created on every save.',
    source: { code: 'code edit', blocks: 'from blocks', ai: 'AI changeset', app_builder: 'App Builder', mobile: 'mobile', restore: 'restore', other: 'change' },
    dialogTitle: 'History: {{path}}', dialogDesc: 'Snapshot from {{at}} ({{source}}) on the left, current text on the right.',
    nothing: 'No snapshot selected', restore: 'Restore this version', was: 'Before (snapshot)', now: 'After (now)',
  },
  problems: {
    source: 'BlockCode AST analyzer', generated: 'A line of code generated from blocks', fromBlocks: 'from blocks',
  },
  conflict: {
    title: 'Save conflict: {{path}}',
    desc: 'The file changed on the server after you started editing. Left — incoming version, right — yours (editable).',
    askAi: 'Explain the version conflict in {{path}}: what changed in the incoming version and how to merge it with my edits?',
    explain: 'AI: explain', theirs: 'Accept incoming', both: 'Both', saveMerged: 'Save merge', mine: 'Accept mine',
    mergedNote: 'The right side holds both versions one after another where they differ. Review and remove extra lines before saving.',
    theirsLabel: 'Incoming (server)', mergedLabel: 'Merge (editable)', mineLabel: 'My version (editable)',
  },
  closeDirty: { title: 'Save changes?', discard: 'Don’t save', text: 'File {{path}} has unsaved changes.' },
  cmd: {
    save: 'Save file', saveAll: 'Save all files', split: 'Split editor', unsplit: 'Unsplit editor',
    format: 'Format: indentation and whitespace', history: 'File history', analyze: 'Analyze project',
    closeTab: 'Close tab', find: 'Find and replace (Ctrl F / Ctrl H)',
  },
  sync: {
    manual: 'lines {{lines}} edited manually after block generation',
    manualTitle: 'The blocks of this file diverged from the code. Resolve it in Block Studio.',
  },
  status: {
    python: 'Python: highlighting and AST analysis (no LSP)', lang: 'Language: {{lang}} (Monaco highlighting)',
    lspTitle: 'Highlighting is a Monaco grammar; diagnostics and go-to-definition come from the backend AST analyzer and UPG. No language server is used.',
    formatNote: 'Formatting: indentation and trailing whitespace only (no black)',
    focus: 'Group {{group}}: {{file}}',
  },
};

let done = false;
export function registerCodeI18n(): void {
  if (done && i18n.hasResourceBundle('ru', 'bcCode')) return;
  done = true;
  i18n.addResourceBundle('ru', 'bcCode', codeRu as unknown as Dict, true, true);
  i18n.addResourceBundle('en', 'bcCode', codeEn as unknown as Dict, true, true);
}
