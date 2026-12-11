/** Developer Center, справочник: формат проекта, API, горячие клавиши, примеры, диагностика, ограничения. */
import { esc, ext } from '../layout.ts';
import type { Ctx, Lang, PageDef } from '../types.ts';
import { doc, h1 } from './guide.ts';

// ------------------------------------------------------------------ формат проекта (по storage/archive.py)
const projectFormat = doc('docs/project-format/', { ru: 'Формат проекта', en: 'Project format' },
  { ru: 'Формат архива проекта .bcproj.zip (format_version 2): manifest.json, файлы, проверки при импорте, миграции.', en: 'The .bcproj.zip project archive format (format_version 2): manifest.json, files, import checks, migrations.' },
  (c) => `${h1('Справочник', 'Формат проекта .bcproj.zip', 'Архив для экспорта и импорта проекта в Project Hub.')}
<div class="note"><span class="note__title">Источник</span>Описание составлено по коду ${ext('ru', c.cfg.repoFile('backend/blockcode/storage/archive.py'), 'backend/blockcode/storage/archive.py')} версии ${c.cfg.version}.
Формат расширяется в цикле подготовки 2.0.0; если в репозитории есть ${ext('ru', c.cfg.repoFile('docs/API/PROJECT_FORMAT.md'), 'docs/API/PROJECT_FORMAT.md')}, он описывает актуальную версию и имеет приоритет.</div>
<h2>Структура</h2>
<pre><code>&lt;project_id&gt;.bcproj.zip
├── manifest.json     описание проекта (JSON, UTF-8)
└── files/&lt;path&gt;      содержимое файлов проекта (UTF-8)</code></pre>
<h2>manifest.json</h2>
<div class="table-wrap"><table><thead><tr><th>Поле</th><th>Содержимое</th></tr></thead><tbody>
<tr><td><code>format</code></td><td><code>"blockcode.project"</code></td></tr>
<tr><td><code>format_version</code></td><td><code>2</code></td></tr>
<tr><td><code>exported_at</code>, <code>app_version</code></td><td>время экспорта, версия BlockCode</td></tr>
<tr><td><code>project</code></td><td><code>id, name, description, version, template, created_at, updated_at, revision, demo</code></td></tr>
<tr><td><code>files</code></td><td><code>[{path, sha256, size, version, ai_lines}]</code></td></tr>
<tr><td><code>blocks</code></td><td>состояния блоков файлов (Blockly JSON, source map)</td></tr>
<tr><td><code>graph</code></td><td>сохранённый граф UPG или <code>null</code></td></tr>
<tr><td><code>settings</code></td><td>настройки проекта</td></tr>
<tr><td><code>excluded</code></td><td><code>[{path, reason}]</code> — файлы, не попавшие в архив</td></tr>
</tbody></table></div>
<h2>Секреты не экспортируются</h2>
<p>Файлы <code>.env*</code>, <code>*.key</code>, <code>*.pem</code>, каталоги <code>secrets/</code> и файлы с признаками ключей исключаются и перечисляются в <code>excluded</code>.</p>
<h2>Проверки при импорте</h2>
<p>Допустимые пути (без <code>..</code>, абсолютных путей, symlink), лимиты: архив ≤ 50 МБ, ≤ 2000 файлов, распаковка ≤ 200 МБ, коэффициент сжатия (защита от zip-бомб), sha256 из манифеста.
Любая проблема — ответ 422 <code>invalid_archive</code> со списком <code>details.problems[]</code>; в базу ничего не записывается. Код из архива при импорте не выполняется.</p>
<h2>Миграции</h2>
<ul><li>JSON версии 1.x (<code>{name, files: {path: content}}</code>) импортируется как проект.</li><li>Экспорт прототипа Base44 — импорт исходников с пометкой.</li></ul>
<h2>Чего нет в архиве ${c.cfg.version}</h2>
<p>Workflows агентов, модели App Builder, истории запусков и журнала ревизий (RQ-033-03).</p>`,
  (c) => `${h1('Reference', 'The .bcproj.zip project format', 'The archive used to export and import a project in Project Hub.')}
<div class="note"><span class="note__title">Source</span>This description is based on ${ext('en', c.cfg.repoFile('backend/blockcode/storage/archive.py'), 'backend/blockcode/storage/archive.py')} in version ${c.cfg.version}.
The format is being extended while preparing 2.0.0; if ${ext('en', c.cfg.repoFile('docs/API/PROJECT_FORMAT.md'), 'docs/API/PROJECT_FORMAT.md')} exists in the repository, it describes the current version and takes precedence.</div>
<h2>Structure</h2>
<pre><code>&lt;project_id&gt;.bcproj.zip
├── manifest.json     project description (JSON, UTF-8)
└── files/&lt;path&gt;      project file contents (UTF-8)</code></pre>
<h2>manifest.json</h2>
<div class="table-wrap"><table><thead><tr><th>Field</th><th>Content</th></tr></thead><tbody>
<tr><td><code>format</code></td><td><code>"blockcode.project"</code></td></tr>
<tr><td><code>format_version</code></td><td><code>2</code></td></tr>
<tr><td><code>exported_at</code>, <code>app_version</code></td><td>export time, BlockCode version</td></tr>
<tr><td><code>project</code></td><td><code>id, name, description, version, template, created_at, updated_at, revision, demo</code></td></tr>
<tr><td><code>files</code></td><td><code>[{path, sha256, size, version, ai_lines}]</code></td></tr>
<tr><td><code>blocks</code></td><td>per-file block states (Blockly JSON, source map)</td></tr>
<tr><td><code>graph</code></td><td>the saved UPG graph or <code>null</code></td></tr>
<tr><td><code>settings</code></td><td>project settings</td></tr>
<tr><td><code>excluded</code></td><td><code>[{path, reason}]</code> — files left out of the archive</td></tr>
</tbody></table></div>
<h2>Secrets are never exported</h2>
<p><code>.env*</code>, <code>*.key</code>, <code>*.pem</code> files, <code>secrets/</code> directories and files that look like keys are excluded and listed in <code>excluded</code>.</p>
<h2>Import checks</h2>
<p>Valid paths (no <code>..</code>, absolute paths or symlinks), limits: archive ≤ 50 MB, ≤ 2000 files, ≤ 200 MB unpacked, compression ratio (zip bomb protection), sha256 from the manifest.
Any problem yields 422 <code>invalid_archive</code> with <code>details.problems[]</code>; nothing is written to the database. Code from the archive is never executed on import.</p>
<h2>Migrations</h2>
<ul><li>1.x JSON (<code>{name, files: {path: content}}</code>) is imported as a project.</li><li>A Base44 prototype export — sources are imported with a note.</li></ul>
<h2>Not in the ${c.cfg.version} archive</h2>
<p>Agent workflows, App Builder models, run history and the revision log (RQ-033-03).</p>`);

// ------------------------------------------------------------------ API (по docs/API/CONTRACT.md)
const API_GROUPS: { title: Record<Lang, string>; rows: [string, string, Record<Lang, string>][] }[] = [
  { title: { ru: 'Проекты и файлы', en: 'Projects and files' }, rows: [
    ['GET', '/templates', { ru: 'Шаблоны проектов', en: 'Project templates' }],
    ['GET / POST', '/projects', { ru: 'Список / создание (`{name, template_id?}`)', en: 'List / create (`{name, template_id?}`)' }],
    ['GET / PATCH / DELETE', '/projects/{pid}', { ru: 'Проект; удаление — с `?confirm=<pid>`', en: 'Project; delete requires `?confirm=<pid>`' }],
    ['GET', '/projects/{pid}/export', { ru: 'Архив .bcproj.zip', en: '.bcproj.zip archive' }],
    ['POST', '/projects/import', { ru: 'Импорт (multipart `file`)', en: 'Import (multipart `file`)' }],
    ['GET', '/projects/{pid}/revisions', { ru: 'Ревизии; восстановление — POST `/restore`', en: 'Revisions; restore — POST `/restore`' }],
    ['GET / PUT', '/projects/{pid}/files/content', { ru: 'Файл (`?path=`); PUT с `base_version` → 409 при конфликте', en: 'File (`?path=`); PUT with `base_version` → 409 on conflict' }],
    ['GET / PUT', '/projects/{pid}/blocks', { ru: 'Состояние блоков файла', en: 'Block state of a file' }],
  ] },
  { title: { ru: 'Анализ и UPG', en: 'Analysis and UPG' }, rows: [
    ['POST', '/analyze', { ru: 'Анализ набора файлов без сохранения', en: 'Stateless analysis of files' }],
    ['POST', '/projects/{pid}/analyze', { ru: 'Анализ проекта и сохранение UPG', en: 'Analyze the project and save the UPG' }],
    ['GET', '/projects/{pid}/graph', { ru: 'Граф, устаревшие файлы, ревизия анализа', en: 'Graph, stale files, analyzed revision' }],
    ['POST', '/projects/{pid}/graph/edges/{edge_id}/review', { ru: 'Подтвердить / отклонить связь', en: 'Confirm / reject an edge' }],
  ] },
  { title: { ru: 'Исполнение', en: 'Execution' }, rows: [
    ['POST', '/execute', { ru: 'Исполнение без сохранения', en: 'Stateless execution' }],
    ['POST', '/projects/{pid}/runs', { ru: 'Запуск с записью (`RunResult`)', en: 'Recorded run (`RunResult`)' }],
    ['POST', '/projects/{pid}/runs/stream', { ru: 'Живой запуск, SSE: start / event / stdout / end / error', en: 'Live run, SSE: start / event / stdout / end / error' }],
    ['POST', '/runs/{run_id}/cancel', { ru: 'Отмена', en: 'Cancel' }],
  ] },
  { title: { ru: 'AI и changesets', en: 'AI and changesets' }, rows: [
    ['GET', '/ai/status', { ru: 'Включён ли AI, активный профиль', en: 'Whether AI is enabled, active profile' }],
    ['GET / POST', '/ai/profiles', { ru: 'Профили (ключ — отдельно: PUT `/ai/profiles/{id}/key`)', en: 'Profiles (key separately: PUT `/ai/profiles/{id}/key`)' }],
    ['POST', '/ai/profiles/{id}/test', { ru: 'Проверка подключения по этапам', en: 'Staged connection test' }],
    ['POST', '/projects/{pid}/ai/context-preview', { ru: 'Что уйдёт модели', en: 'What will be sent to the model' }],
    ['POST', '/projects/{pid}/ai/chat', { ru: 'Чат, SSE: meta / delta / done / error', en: 'Chat, SSE: meta / delta / done / error' }],
    ['POST', '/projects/{pid}/changesets/{cid}/apply', { ru: 'Применить changeset (все или выбранные фрагменты)', en: 'Apply a changeset (all or selected hunks)' }],
  ] },
  { title: { ru: 'Workflows и App Builder', en: 'Workflows and App Builder' }, rows: [
    ['GET', '/workflows/node-types', { ru: '14 типов узлов', en: '14 node types' }],
    ['POST', '/projects/{pid}/workflows/{wid}/runs', { ru: 'Запуск workflow', en: 'Run a workflow' }],
    ['POST', '/workflow-runs/{rid}/approve', { ru: 'Решение Human Approval', en: 'Human Approval decision' }],
    ['POST', '/projects/{pid}/app/generate', { ru: 'Сгенерировать файлы приложения (без записи)', en: 'Generate app files (no write)' }],
    ['GET', '/projects/{pid}/app/openapi', { ru: 'OpenAPI 3.1 приложения', en: 'App OpenAPI 3.1' }],
  ] },
  { title: { ru: 'Настройки', en: 'Settings' }, rows: [
    ['GET / PUT', '/settings', { ru: 'Глобальные настройки (тема, язык, плотность, редактор…)', en: 'Global settings (theme, language, density, editor…)' }],
    ['GET', '/inbox', { ru: 'Входящие', en: 'Inbox' }],
  ] },
];

const md = (s: string) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');

function apiBody(lang: Lang) {
  return (c: Ctx) => {
    const R = lang === 'ru';
    const base = `${c.cfg.apiUrl}v2`;
    return `${h1(R ? 'Справочник' : 'Reference', 'API v2', R ? `HTTP API backend: базовый путь <code>${esc(base)}</code>. JSON на проводе — snake_case.` : `The backend HTTP API: base path <code>${esc(base)}</code>. JSON on the wire is snake_case.`)}
<div class="note"><span class="note__title">${R ? 'Полный контракт' : 'Full contract'}</span>${R ? 'Здесь — обзор. Полный список операций и моделей — ' : 'This is an overview. The full list of operations and models is in '}${ext(lang, c.cfg.repoFile('docs/API/CONTRACT.md'), 'docs/API/CONTRACT.md')}${R ? '. Работающий backend публикует схему OpenAPI по адресу <code>/openapi.json</code> и страницу <code>/docs</code>.' : '. A running backend publishes the OpenAPI schema at <code>/openapi.json</code> and the <code>/docs</code> page.'}</div>
<h2>${R ? 'Общие правила' : 'General rules'}</h2>
<ul>
  <li>${R ? 'Совместимые маршруты сохранены: <code>GET /api/health</code>, <code>POST /api/analyze</code>, <code>POST /api/execute</code>.' : 'Compatible routes are kept: <code>GET /api/health</code>, <code>POST /api/analyze</code>, <code>POST /api/execute</code>.'}</li>
  <li>${R ? 'Ошибка — HTTP-статус и тело' : 'Errors — an HTTP status and the body'} <code>{"error": {"code", "message", "details", "request_id"}}</code>; ${R ? 'статусы' : 'statuses'} 403, 404, 409, 413, 422.</li>
  <li>${R ? 'Защита входа: заголовок Host — только из <code>BLOCKCODE_ALLOWED_HOSTS</code>; изменяющие запросы с чужим Origin — 403; тело ≤ 8 МиБ (импорт ≤ 50 МиБ).' : 'Input protection: the Host header must be in <code>BLOCKCODE_ALLOWED_HOSTS</code>; state-changing requests with a foreign Origin get 403; body ≤ 8 MiB (import ≤ 50 MiB).'}</li>
  <li>${R ? 'Ответы API никогда не содержат API-ключей.' : 'API responses never contain API keys.'}</li>
</ul>
${API_GROUPS.map((g) => `<h2>${esc(g.title[lang])}</h2><div class="table-wrap"><table><thead><tr><th>${R ? 'Метод' : 'Method'}</th><th>${R ? 'Путь' : 'Path'}</th><th>${R ? 'Назначение' : 'Purpose'}</th></tr></thead><tbody>${
  g.rows.map(([m, p, d]) => `<tr><td><code>${esc(m)}</code></td><td><code>${esc(p)}</code></td><td>${md(d[lang])}</td></tr>`).join('')}</tbody></table></div>`).join('')}
<h2>${R ? 'Пример' : 'Example'}</h2>
<pre><code>curl -s http://127.0.0.1:8765/api/health
curl -s -X POST http://127.0.0.1:8765/api/v2/projects \\
  -H 'content-type: application/json' \\
  -d '{"name": "Algorithms", "template_id": "algorithm"}'
curl -s -X POST http://127.0.0.1:8765/api/v2/projects/&lt;pid&gt;/runs \\
  -H 'content-type: application/json' -d '{}'</code></pre>`;
  };
}

const api = doc('docs/api/', { ru: 'API', en: 'API' },
  { ru: 'Обзор HTTP API v2 BlockCode AI: проекты, анализ, исполнение, AI, workflows, App Builder, настройки.', en: 'BlockCode AI HTTP API v2 overview: projects, analysis, execution, AI, workflows, App Builder, settings.' },
  apiBody('ru'), apiBody('en'));

// ------------------------------------------------------------------ горячие клавиши (по коду shell и студий)
const KEYS: { area: Record<Lang, string>; rows: [string, Record<Lang, string>][] }[] = [
  { area: { ru: 'Общие', en: 'General' }, rows: [
    ['Ctrl+K', { ru: 'Палитра команд', en: 'Command palette' }],
    ['Ctrl+,', { ru: 'Настройки', en: 'Settings' }],
    ['Alt+1 … Alt+6', { ru: 'Студии: Блоки, Код, Карта, Исполнение, Агенты, Приложение', en: 'Studios: Blocks, Code, Map, Execution, Agents, App' }],
    ['Ctrl+B', { ru: 'Показать/скрыть левую область', en: 'Toggle the left area' }],
    ['Ctrl+J', { ru: 'Показать/скрыть нижнюю область', en: 'Toggle the bottom area' }],
    ['Ctrl+Alt+B', { ru: 'Показать/скрыть правую область', en: 'Toggle the right area' }],
    ['Ctrl+Alt+A', { ru: 'AI Connection Manager', en: 'AI Connection Manager' }],
  ] },
  { area: { ru: 'Переходы между студиями (UPG)', en: 'Cross-studio navigation (UPG)' }, rows: [
    ['F4', { ru: 'Показать выбранное в коде (в Block Studio — Python выбранного блока)', en: 'Show the selection in code (in Block Studio — the selected block’s Python)' }],
    ['Alt+F7', { ru: 'Показать на карте', en: 'Show on the map' }],
    ['Alt+B', { ru: 'Показать в блоках', en: 'Show in blocks' }],
    ['Alt+T', { ru: 'Показать в трассе исполнения', en: 'Show in the execution trace' }],
    ['Ctrl+Alt+U', { ru: 'Все представления сущности', en: 'All views of an entity' }],
    ['Alt+← / Alt+→', { ru: 'Назад / вперёд по переходам', en: 'Back / forward' }],
  ] },
  { area: { ru: 'Code Studio', en: 'Code Studio' }, rows: [
    ['Ctrl+S', { ru: 'Сохранить файл', en: 'Save file' }],
    ['Ctrl+Alt+S', { ru: 'Сохранить все файлы', en: 'Save all files' }],
    ['Shift+Alt+F', { ru: 'Форматировать', en: 'Format' }],
    ['Ctrl+\\', { ru: 'Разделить редактор', en: 'Split editor' }],
    ['Alt+W', { ru: 'Закрыть вкладку', en: 'Close tab' }],
    ['F12', { ru: 'Перейти к определению', en: 'Go to definition' }],
  ] },
  { area: { ru: 'Block Studio', en: 'Block Studio' }, rows: [['Ctrl+S', { ru: 'Сгенерировать код и записать в файл', en: 'Generate code and write it to the file' }]] },
  { area: { ru: 'AI & Agent Studio', en: 'AI & Agent Studio' }, rows: [['Ctrl+S', { ru: 'Сохранить workflow', en: 'Save workflow' }], ['Ctrl+Enter', { ru: 'Тестовый запуск workflow', en: 'Test-run the workflow' }]] },
  { area: { ru: 'App Builder', en: 'App Builder' }, rows: [['Ctrl+S', { ru: 'Сохранить модель приложения', en: 'Save the app model' }]] },
];

const kbd = (k: string) => k.split(' / ').map((part) => part.split(' … ').map((x) => `<kbd>${esc(x)}</kbd>`).join(' … ')).join(' / ');

function hotkeysBody(lang: Lang) {
  return () => {
    const R = lang === 'ru';
    return `${h1(R ? 'Справочник' : 'Reference', R ? 'Горячие клавиши' : 'Keyboard shortcuts', R ? 'Сочетания, зарегистрированные в оболочке и студиях IDE. Полный список с поиском — «Настройки → Горячие клавиши» и палитра команд.' : 'Shortcuts registered by the IDE shell and studios. The full searchable list is in Settings → Shortcuts and in the command palette.')}
${KEYS.map((g) => `<h2>${esc(g.area[lang])}</h2><div class="table-wrap"><table><thead><tr><th>${R ? 'Клавиши' : 'Keys'}</th><th>${R ? 'Действие' : 'Action'}</th></tr></thead><tbody>${g.rows.map(([k, d]) => `<tr><td>${kbd(k)}</td><td>${esc(d[lang])}</td></tr>`).join('')}</tbody></table></div>`).join('')}
<p class="faint">${R ? 'На macOS клавиша ⌘ работает как Ctrl. С внешней клавиатурой на планшете доступны все сочетания.' : 'On macOS the ⌘ key works as Ctrl. On a tablet with an external keyboard all shortcuts are available.'}</p>`;
  };
}

const hotkeys = doc('docs/hotkeys/', { ru: 'Горячие клавиши', en: 'Keyboard shortcuts' },
  { ru: 'Горячие клавиши BlockCode AI: общие, переходы UPG, Code Studio, Block Studio, Agent Studio, App Builder.', en: 'BlockCode AI keyboard shortcuts: general, UPG navigation, Code Studio, Block Studio, Agent Studio, App Builder.' },
  hotkeysBody('ru'), hotkeysBody('en'));

// ------------------------------------------------------------------ примеры использования
const examplesDoc = doc('docs/examples/', { ru: 'Примеры', en: 'Examples' },
  { ru: 'Сценарии работы с BlockCode AI: от блоков к коду, разбор проекта, отладка по трассе, агенты, приложения, API.', en: 'BlockCode AI walkthroughs: blocks to code, exploring a project, debugging with the trace, agents, apps, API.' },
  (c) => `${h1('Справочник', 'Примеры', 'Короткие сценарии на шаблонах проектов. Список шаблонов — <a href="' + c.link('examples/') + '">«Примеры проектов»</a>.')}
<h2 id="blocks-to-code">От блоков к коду</h2>
<ol><li>Hub → «Новый проект» → «Пустой Python-проект».</li><li>Block Studio (<kbd>Alt+1</kbd>): соберите программу из блоков, справа появится Python.</li><li><kbd>Ctrl+S</kbd> — код записан в <code>main.py</code>.</li><li>Code Studio (<kbd>Alt+2</kbd>): поправьте код вручную. Вернитесь в блоки — студия сообщит о расхождении и предложит выбрать.</li></ol>
<h2 id="explore">Разбор многофайлового проекта</h2>
<ol><li>Создайте проект из шаблона «Multi-file Python App».</li><li>Architecture Map (<kbd>Alt+3</kbd>) → «Зависимости модулей», затем «Связи классов».</li><li>Выберите класс и нажмите <kbd>F4</kbd> — он откроется в коде.</li></ol>
<h2 id="trace">Отладка по трассе</h2>
<ol><li>Откройте демо-проект <code>calc_engine</code> и нажмите «Запустить main.py».</li><li>Последнее выражение <code>12 / (3 - 3)</code> завершается ZeroDivisionError — кнопка «К ошибке» переходит к событию.</li><li>«Код» в инспекторе события открывает строку, где возникла ошибка; переменные и стек видны на каждом шаге.</li><li>Карта в режиме «Исполнение» показывает фактические вызовы.</li></ol>
<h2 id="agent">Агент без AI</h2>
<ol><li>AI & Agent Studio (<kbd>Alt+5</kbd>) → «Добавить демо-агенты».</li><li>Откройте «Structured Text Analysis» и выполните тестовый запуск (<kbd>Ctrl+Enter</kbd>) — workflow работает без модели.</li><li>Откройте <code>calc_assistant</code>: узел LLM без подключённого AI получит статус «заблокировано»; узел Human Approval остановит запуск до решения.</li></ol>
<h2 id="app">Приложение из шаблона</h2>
<ol><li>App Builder (<kbd>Alt+6</kbd>) → «Создать из шаблона calc_web».</li><li>Добавьте элемент из палитры, сохраните (<kbd>Ctrl+S</kbd>).</li><li>Preview — страница в защищённой рамке; Export — проверки и архив или запись в проект через changeset.</li></ol>
<h2 id="api">Через API</h2>
<pre><code>PID=$(curl -s -X POST http://127.0.0.1:8765/api/v2/projects \\
  -H 'content-type: application/json' \\
  -d '{"name": "Algo", "template_id": "algorithm"}' | python3 -c 'import sys, json; print(json.load(sys.stdin)["id"])')
curl -s -X POST http://127.0.0.1:8765/api/v2/projects/$PID/analyze -o /dev/null
curl -s -X POST http://127.0.0.1:8765/api/v2/projects/$PID/runs -H 'content-type: application/json' -d '{}' \\
  | python3 -c 'import sys, json; r = json.load(sys.stdin); print(r["status"], r["steps"])'</code></pre>`,
  (c) => `${h1('Reference', 'Examples', 'Short walkthroughs using project templates. Template list — <a href="' + c.link('examples/') + '">Example projects</a>.')}
<h2 id="blocks-to-code">From blocks to code</h2>
<ol><li>Hub → “New project” → “Empty Python project”.</li><li>Block Studio (<kbd>Alt+1</kbd>): build a program from blocks; Python appears on the right.</li><li><kbd>Ctrl+S</kbd> writes the code to <code>main.py</code>.</li><li>Code Studio (<kbd>Alt+2</kbd>): edit the code by hand. Back in blocks, the studio reports the divergence and lets you choose.</li></ol>
<h2 id="explore">Exploring a multi-file project</h2>
<ol><li>Create a project from the “Multi-file Python App” template.</li><li>Architecture Map (<kbd>Alt+3</kbd>) → “Module dependencies”, then “Class relations”.</li><li>Select a class and press <kbd>F4</kbd> — it opens in code.</li></ol>
<h2 id="trace">Debugging with the trace</h2>
<ol><li>Open the <code>calc_engine</code> demo project and click “Run main.py”.</li><li>The last expression <code>12 / (3 - 3)</code> ends with ZeroDivisionError — “To error” jumps to the event.</li><li>“Code” in the event inspector opens the line where the error occurred; variables and the stack are visible at every step.</li><li>The map in “Execution” mode shows actual calls.</li></ol>
<h2 id="agent">An agent without AI</h2>
<ol><li>AI & Agent Studio (<kbd>Alt+5</kbd>) → “Add demo agents”.</li><li>Open “Structured Text Analysis” and test-run it (<kbd>Ctrl+Enter</kbd>) — the workflow runs without a model.</li><li>Open <code>calc_assistant</code>: without a connected AI the LLM node gets the “blocked” status; the Human Approval node pauses the run until you decide.</li></ol>
<h2 id="app">An app from a template</h2>
<ol><li>App Builder (<kbd>Alt+6</kbd>) → “Create from calc_web template”.</li><li>Add an element from the palette and save (<kbd>Ctrl+S</kbd>).</li><li>Preview shows the page in a protected frame; Export runs checks and produces an archive or writes into the project via a changeset.</li></ol>
<h2 id="api">Through the API</h2>
<pre><code>PID=$(curl -s -X POST http://127.0.0.1:8765/api/v2/projects \\
  -H 'content-type: application/json' \\
  -d '{"name": "Algo", "template_id": "algorithm"}' | python3 -c 'import sys, json; print(json.load(sys.stdin)["id"])')
curl -s -X POST http://127.0.0.1:8765/api/v2/projects/$PID/analyze -o /dev/null
curl -s -X POST http://127.0.0.1:8765/api/v2/projects/$PID/runs -H 'content-type: application/json' -d '{}' \\
  | python3 -c 'import sys, json; r = json.load(sys.stdin); print(r["status"], r["steps"])'</code></pre>`);

// ------------------------------------------------------------------ диагностика
const TROUBLE: [Record<Lang, string>, Record<Lang, string>][] = [
  [{ ru: 'Баннер «Backend недоступен»', en: '“Backend unavailable” banner' }, { ru: 'Проверьте, что backend запущен (`scripts/run.sh` или настольный пакет); откройте `http://127.0.0.1:8765/api/health`. Баннер появляется с задержкой до ~30 с.', en: 'Make sure the backend is running (`scripts/run.sh` or the desktop package); open `http://127.0.0.1:8765/api/health`. The banner appears with a delay of up to ~30 s.' }],
  [{ ru: 'Ошибка 403 при открытии по другому имени хоста', en: '403 when opening via another host name' }, { ru: 'Добавьте имя в `BLOCKCODE_ALLOWED_HOSTS` (защита от DNS rebinding).', en: 'Add the name to `BLOCKCODE_ALLOWED_HOSTS` (DNS rebinding protection).' }],
  [{ ru: '403 `forbidden_origin` у запросов с другой страницы', en: '403 `forbidden_origin` for requests from another page' }, { ru: 'Изменяющие запросы принимаются только со своего источника или из `BLOCKCODE_CORS_ORIGINS`.', en: 'State-changing requests are accepted only from the same origin or `BLOCKCODE_CORS_ORIGINS`.' }],
  [{ ru: '«Конфликт версий» при сохранении', en: '“Version conflict” on save' }, { ru: 'Файл изменён в другом месте; сравните и выберите вариант.', en: 'The file was changed elsewhere; compare and choose.' }],
  [{ ru: 'Программа остановлена по лимиту', en: 'Program stopped by a limit' }, { ru: 'Увеличьте лимит в «Настройки проекта → Исполнение» (время — до 60 с).', en: 'Raise the limit in Project settings → Execution (time up to 60 s).' }],
  [{ ru: 'Статус `unsupported` при запуске', en: '`unsupported` status on run' }, { ru: 'В коде есть конструкция вне поддерживаемого подмножества (например, `str.format` или неразрешённый импорт). Список мест — в результате запуска.', en: 'The code uses a construct outside the supported subset (e.g. `str.format` or a disallowed import). Locations are listed in the run result.' }],
  [{ ru: 'AI «заблокирован»', en: 'AI is “blocked”' }, { ru: 'Включите AI и назначьте профиль функции в AI Connection Manager (`Ctrl+Alt+A`).', en: 'Enable AI and assign a profile to the feature in the AI Connection Manager (`Ctrl+Alt+A`).' }],
  [{ ru: 'Порт 8765 занят', en: 'Port 8765 is busy' }, { ru: '`BLOCKCODE_PORT=8770 scripts/run.sh prod`. Настольный пакет сам выбирает свободный порт.', en: '`BLOCKCODE_PORT=8770 scripts/run.sh prod`. The desktop package picks a free port by itself.' }],
  [{ ru: 'Страница «Нет соединения» вместо IDE', en: '“Offline” page instead of the IDE' }, { ru: 'Сервис-воркер показал offline-страницу: сервер недоступен. Запустите backend и нажмите «Повторить».', en: 'The service worker showed the offline page: the server is unreachable. Start the backend and click “Retry”.' }],
  [{ ru: 'Пункт «Документация» в IDE открывает 404', en: 'The IDE “Documentation” item opens a 404' }, { ru: 'Backend раздаёт сайт только при `BLOCKCODE_SITE_DIR` (настольный пакет — если сайт был собран). Либо задайте адрес документации при сборке IDE: `VITE_DOCS_URL`.', en: 'The backend serves the site only with `BLOCKCODE_SITE_DIR` (the desktop package — if the site was built). Or set the documentation address when building the IDE: `VITE_DOCS_URL`.' }],
];

function troubleBody(lang: Lang) {
  return (c: Ctx) => {
    const R = lang === 'ru';
    return `${h1(R ? 'Справочник' : 'Reference', R ? 'Диагностика' : 'Troubleshooting', R ? 'Частые проблемы и что с ними делать.' : 'Common problems and what to do about them.')}
<div class="table-wrap"><table><thead><tr><th>${R ? 'Признак' : 'Symptom'}</th><th>${R ? 'Что сделать' : 'What to do'}</th></tr></thead><tbody>${TROUBLE.map(([s, f]) => `<tr><td>${md(s[lang])}</td><td>${md(f[lang])}</td></tr>`).join('')}</tbody></table></div>
<h2>${R ? 'Сведения для сообщения об ошибке' : 'What to include in a bug report'}</h2>
<ul>
  <li>${R ? 'Версия (ответ <code>/api/health</code>: поля <code>version</code>, <code>python</code>), ОС, браузер.' : 'Version (the <code>/api/health</code> response: <code>version</code>, <code>python</code>), OS, browser.'}</li>
  <li>${R ? 'Шаги воспроизведения, ожидаемый и фактический результат; <code>request_id</code> из ответа с ошибкой.' : 'Steps to reproduce, expected and actual result; the <code>request_id</code> from the error response.'}</li>
  <li>${R ? 'Не прикладывайте API-ключи и приватный код.' : 'Do not attach API keys or private code.'}</li>
</ul>
<p>${ext(lang, c.cfg.issuesUrl, R ? 'Сообщить об ошибке в Issues' : 'Report an issue')}</p>`;
  };
}

const troubleshooting = doc('docs/troubleshooting/', { ru: 'Диагностика', en: 'Troubleshooting' },
  { ru: 'Диагностика проблем BlockCode AI: backend недоступен, 403, конфликты, лимиты, AI, порт, офлайн.', en: 'Troubleshooting BlockCode AI: backend unavailable, 403, conflicts, limits, AI, port, offline.' },
  troubleBody('ru'), troubleBody('en'));

// ------------------------------------------------------------------ ограничения (RELEASE_NOTES_2.0.0-rc.1.md §5)
const LIMITS: Record<Lang, string[]> = {
  ru: [
    'Нет паузы в Live Execution (RQ-022-02).',
    'Архив .bcproj.zip не содержит workflows, модели App Builder, историю запусков и ревизий (RQ-033-03).',
    'Статический анализ находит около 62 % рёбер CALLS (recall 0,6222); фактические вызовы добавляются после запуска.',
    'Песочница поддерживает подмножество Python: импорт только math, random, statistics, string; str.format и format() недоступны. На Windows нет rlimit.',
    'npm audit: 4 уязвимости в зависимостях (2 moderate, 2 high) — dompurify через monaco-editor, react-router 6.x.',
    'Узел API Request не проверяет IP-адрес после DNS-разрешения.',
    'Баннер «Backend недоступен» появляется с задержкой до ~30 с.',
    'Лицензия не выбрана: файла LICENSE нет, права на использование определяет владелец.',
  ],
  en: [
    'No pause in Live Execution (RQ-022-02).',
    'The .bcproj.zip archive does not include workflows, App Builder models, run history or revisions (RQ-033-03).',
    'Static analysis finds about 62% of CALLS edges (recall 0.6222); actual calls are added after a run.',
    'The sandbox supports a subset of Python: only math, random, statistics, string can be imported; str.format and format() are unavailable. No rlimit on Windows.',
    'npm audit: 4 dependency vulnerabilities (2 moderate, 2 high) — dompurify via monaco-editor, react-router 6.x.',
    'The API Request node does not check the IP address after DNS resolution.',
    'The “Backend unavailable” banner appears with a delay of up to ~30 s.',
    'No license chosen: there is no LICENSE file; usage rights are determined by the owner.',
  ],
};

function limitsBody(lang: Lang) {
  return (c: Ctx) => {
    const R = lang === 'ru';
    return `${h1(R ? 'Справочник' : 'Reference', R ? 'Известные ограничения' : 'Known limitations', R ? `Ограничения версии ${c.cfg.version} по заметкам о выпуске (§5).` : `Limitations of version ${c.cfg.version} from the release notes (§5).`)}
<ul>${LIMITS[lang].map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
<h2>${R ? 'Почему release candidate, а не 2.0.0' : 'Why a release candidate and not 2.0.0'}</h2>
<ol>
  <li>${R ? 'Реальный AI-провайдер не проверен: адаптеры проверены контрактными тестами на имитации HTTP, генерация через AI Assistant с реальным провайдером не выполнялась.' : 'No real AI provider verified: adapters are covered by contract tests against simulated HTTP; AI Assistant generation with a real provider has not been performed.'}</li>
  <li>${R ? 'Систематического сравнения интерфейса с артбордами дизайна нет; отличия зафиксированы в отчёте QA.' : 'No systematic comparison of the UI with the design artboards; differences are recorded in the QA report.'}</li>
  <li>${R ? 'Windows проверен только в CI: установщик не запускался на реальной машине, скрипты .ps1 не выполнялись.' : 'Windows verified only in CI: the installer has not been run on a real machine, .ps1 scripts were not executed.'}</li>
</ol>
<h2>${R ? 'Также' : 'Also'}</h2>
<ul>
  <li>${R ? 'Мобильная и планшетная оболочки проверены эмуляцией в браузере, не на реальных устройствах.' : 'Mobile and tablet shells were tested by browser emulation, not on real devices.'}</li>
  <li>${R ? 'Бинарные пакеты не подписаны.' : 'Binary packages are not signed.'}</li>
  <li>${R ? 'Режим LOCAL — однопользовательский, без аутентификации: не открывайте backend в сеть.' : 'LOCAL mode is single-user without authentication: do not expose the backend to a network.'}</li>
</ul>
<p>${ext(lang, c.cfg.repoFile('docs/RELEASE/RELEASE_NOTES_2.0.0-rc.1.md'), R ? 'Заметки о выпуске 2.0.0-rc.1' : 'Release notes 2.0.0-rc.1')}</p>`;
  };
}

const limitations = doc('docs/limitations/', { ru: 'Известные ограничения', en: 'Known limitations' },
  { ru: 'Известные ограничения BlockCode AI 2.0.0-rc.1 и причины статуса release candidate.', en: 'Known limitations of BlockCode AI 2.0.0-rc.1 and why it is a release candidate.' },
  limitsBody('ru'), limitsBody('en'));

export const REFERENCE_DOCS: PageDef[] = [projectFormat, api, hotkeys, examplesDoc, troubleshooting, limitations];
