/** Developer Center: обзор, быстрый старт, руководство, требования, студии, подключение AI. */
import { DOCS_NAV } from '../ui.ts';
import { esc, ext } from '../layout.ts';
import type { Ctx, Lang, PageDef } from '../types.ts';

export function doc(path: string, title: Record<Lang, string>, description: Record<Lang, string>, ru: (c: Ctx) => string, en: (c: Ctx) => string): PageDef {
  return { path, section: 'docs', docs: true, title, description, body: { ru, en } };
}

export const h1 = (kicker: string, title: string, lead: string) =>
  `<p class="eyebrow">${kicker}</p><h1>${title}</h1><p class="lead">${lead}</p>`;

// ------------------------------------------------------------------ обзор
const index = doc('docs/', { ru: 'Developer Center', en: 'Developer Center' },
  { ru: 'Документация BlockCode AI 2.0: установка, студии, AI, формат проекта, API, горячие клавиши, диагностика.', en: 'BlockCode AI 2.0 documentation: installation, studios, AI, project format, API, shortcuts, troubleshooting.' },
  (c) => `${h1('Документация', 'Developer Center', `Документация BlockCode AI ${c.cfg.version}. Описывает фактический продукт; то, что не проверялось, отмечено явно.`)}
${DOCS_NAV.map((g) => `<h2>${esc(g.group.ru)}</h2><ul>${g.items.filter((i) => i.path !== 'docs/').map((i) => `<li><a href="${c.link(i.path)}">${esc(i.label.ru)}</a></li>`).join('')}</ul>`).join('')}
<h2>Документы в репозитории</h2>
<ul>
  <li>${ext('ru', c.cfg.repoFile('docs/USER_GUIDE/README.md'), 'Руководство пользователя')} и ${ext('ru', c.cfg.repoFile('docs/DEVELOPER_GUIDE/README.md'), 'руководство разработчика')}</li>
  <li>${ext('ru', c.cfg.repoFile('docs/API/CONTRACT.md'), 'Контракт API v2')} и ${ext('ru', c.cfg.repoFile('docs/TECHNICAL_DOCUMENTATION.md'), 'техническая документация')}</li>
  <li>${ext('ru', c.cfg.repoFile('docs/RELEASE/RELEASE_NOTES_2.0.0-rc.1.md'), 'Заметки о выпуске 2.0.0-rc.1')}</li>
</ul>
<div class="note"><span class="note__title">Из IDE</span>Кнопка «Документация» в шапке IDE (иконка книги) и команда «Открыть документацию» в палитре команд (Ctrl+K) открывают этот раздел.</div>`,
  (c) => `${h1('Documentation', 'Developer Center', `Documentation for BlockCode AI ${c.cfg.version}. It describes the actual product; anything not verified is marked as such.`)}
${DOCS_NAV.map((g) => `<h2>${esc(g.group.en)}</h2><ul>${g.items.filter((i) => i.path !== 'docs/').map((i) => `<li><a href="${c.link(i.path)}">${esc(i.label.en)}</a></li>`).join('')}</ul>`).join('')}
<h2>Documents in the repository (Russian)</h2>
<ul>
  <li>${ext('en', c.cfg.repoFile('docs/USER_GUIDE/README.md'), 'User guide')} and ${ext('en', c.cfg.repoFile('docs/DEVELOPER_GUIDE/README.md'), 'developer guide')}</li>
  <li>${ext('en', c.cfg.repoFile('docs/API/CONTRACT.md'), 'API v2 contract')} and ${ext('en', c.cfg.repoFile('docs/TECHNICAL_DOCUMENTATION.md'), 'technical documentation')}</li>
  <li>${ext('en', c.cfg.repoFile('docs/RELEASE/RELEASE_NOTES_2.0.0-rc.1.md'), 'Release notes 2.0.0-rc.1')}</li>
</ul>
<div class="note"><span class="note__title">From the IDE</span>The “Documentation” button in the IDE header (book icon) and the “Open documentation” command in the command palette (Ctrl+K) open this section.</div>`);

// ------------------------------------------------------------------ быстрый старт
const quickstart = doc('docs/quickstart/', { ru: 'Быстрый старт', en: 'Quick start' },
  { ru: 'Установка и первый запуск BlockCode AI 2.0: настольный пакет, исходники, Docker.', en: 'Installing and first run of BlockCode AI 2.0: desktop package, source, Docker.' },
  (c) => `${h1('Начало работы', 'Быстрый старт', 'Три способа запустить BlockCode AI и что сделать в первые минуты.')}
<h2 id="package">1. Настольный пакет</h2>
<p>Скачайте пакет для Windows или Linux на странице <a href="${c.link('download/')}">«Скачать»</a> и запустите <code>BlockCode-AI</code> (<code>BlockCode-AI.exe</code>).
Пакет поднимает backend на <code>127.0.0.1:8765</code> (или на свободном порту) и открывает IDE в браузере. Остановить — Ctrl+C в окне терминала или закрыть окно консоли.</p>
<h2 id="source">2. Из исходного кода (Linux)</h2>
<pre><code>git clone ${esc(c.cfg.repoUrl ? `${c.cfg.repoUrl}.git` : '<адрес репозитория>')}
cd BlockCode-AI
git checkout ${esc(c.cfg.branch)}
scripts/install.sh --prod    # .venv, зависимости из lock-файлов, npm ci, сборка IDE
scripts/run.sh prod          # откройте http://127.0.0.1:8765/</code></pre>
<p>Проверка: <code>curl -s http://127.0.0.1:8765/api/health</code> возвращает <code>{"status":"ok",…}</code>.
Windows: <code>scripts\\install.ps1 -Prod</code>, затем <code>scripts\\run.ps1 prod</code> — эти скрипты на реальной Windows не запускались.</p>
<p>Чтобы backend раздавал и этот сайт с документацией по адресу <code>/site/</code>, соберите его и укажите каталог:</p>
<pre><code>(cd website &amp;&amp; npm ci &amp;&amp; npm run build)
BLOCKCODE_SITE_DIR="$PWD/website/dist" scripts/run.sh prod   # http://127.0.0.1:8765/site/docs/</code></pre>
<h2 id="docker">3. Docker</h2>
<pre><code>docker compose up --build    # http://127.0.0.1:8765/ (порт только на loopback)</code></pre>
<h2 id="first-run">Первые минуты</h2>
<ol>
  <li>Пройдите знакомство из трёх шагов: язык, тема, проект. AI подключается позже, в настройках.</li>
  <li>Откройте демо-проект <code>calc_engine</code> (помечен как демо) или создайте проект из шаблона в Project Hub.</li>
  <li>Нажмите «Запустить main.py» в шапке — откроется Live Execution с трассой.</li>
  <li>Переключайтесь между разделами: <kbd>Alt+1</kbd>…<kbd>Alt+6</kbd> (Агенты и App Builder — в меню «Ещё»). Палитра команд — <kbd>Ctrl+K</kbd>.</li>
  <li>AI подключается в AI Connection Manager (<kbd>Ctrl+Alt+A</kbd>) — по желанию, см. <a href="${c.link('docs/ai/')}">«Подключение AI»</a>.</li>
</ol>
<h2 id="data">Где данные</h2>
<p>Каталог <code>~/.blockcode</code> (или <code>BLOCKCODE_DATA_DIR</code>): база <code>blockcode.db</code> и зашифрованные AI-ключи. Резервная копия — копия каталога при остановленном приложении.</p>`,
  (c) => `${h1('Getting started', 'Quick start', 'Three ways to run BlockCode AI and what to do in the first minutes.')}
<h2 id="package">1. Desktop package</h2>
<p>Download the package for Windows or Linux on the <a href="${c.link('download/')}">Download</a> page and run <code>BlockCode-AI</code> (<code>BlockCode-AI.exe</code>).
The package starts the backend on <code>127.0.0.1:8765</code> (or a free port) and opens the IDE in your browser. Stop it with Ctrl+C in the terminal or by closing the console window.</p>
<h2 id="source">2. From source (Linux)</h2>
<pre><code>git clone ${esc(c.cfg.repoUrl ? `${c.cfg.repoUrl}.git` : '<repository URL>')}
cd BlockCode-AI
git checkout ${esc(c.cfg.branch)}
scripts/install.sh --prod    # .venv, locked dependencies, npm ci, IDE build
scripts/run.sh prod          # open http://127.0.0.1:8765/</code></pre>
<p>Check: <code>curl -s http://127.0.0.1:8765/api/health</code> returns <code>{"status":"ok",…}</code>.
Windows: <code>scripts\\install.ps1 -Prod</code>, then <code>scripts\\run.ps1 prod</code> — these scripts have not been run on a real Windows machine.</p>
<p>To have the backend also serve this site with the documentation at <code>/site/</code>, build it and point to its directory:</p>
<pre><code>(cd website &amp;&amp; npm ci &amp;&amp; npm run build)
BLOCKCODE_SITE_DIR="$PWD/website/dist" scripts/run.sh prod   # http://127.0.0.1:8765/site/en/docs/</code></pre>
<h2 id="docker">3. Docker</h2>
<pre><code>docker compose up --build    # http://127.0.0.1:8765/ (loopback only)</code></pre>
<h2 id="first-run">First minutes</h2>
<ol>
  <li>Go through the three-step onboarding: language, theme, project. AI is connected later in Settings.</li>
  <li>Open the <code>calc_engine</code> demo project (labelled as demo) or create a project from a template in Project Hub.</li>
  <li>Click “Run main.py” in the header — Live Execution opens with the trace.</li>
  <li>Switch studios with <kbd>Alt+1</kbd>…<kbd>Alt+6</kbd>. Command palette — <kbd>Ctrl+K</kbd>.</li>
  <li>AI is connected in the AI Connection Manager (<kbd>Ctrl+Alt+A</kbd>) — optional, see <a href="${c.link('docs/ai/')}">Connecting AI</a>.</li>
</ol>
<h2 id="data">Where data lives</h2>
<p>The <code>~/.blockcode</code> directory (or <code>BLOCKCODE_DATA_DIR</code>): the <code>blockcode.db</code> database and encrypted AI keys. To back up, copy the directory while the app is stopped.</p>`);

// ------------------------------------------------------------------ руководство пользователя
const userGuide = doc('docs/user-guide/', { ru: 'Руководство пользователя', en: 'User guide' },
  { ru: 'Рабочее место BlockCode AI: Project Hub, оболочка, переходы между студиями, настройки, входящие, планшет и телефон.', en: 'The BlockCode AI workspace: Project Hub, shell, cross-studio navigation, settings, inbox, tablet and phone.' },
  (c) => `${h1('Начало работы', 'Руководство пользователя', 'Как устроено рабочее место и общие функции всех студий.')}
<h2 id="hub">Project Hub</h2>
<p>Главный экран IDE. Здесь можно создать проект из шаблона (<a href="${c.link('examples/')}">список шаблонов</a>), открыть, переименовать,
дублировать и удалить проект (удаление — с подтверждением), импортировать <code>.bcproj.zip</code> или JSON-файл версии 1.x, экспортировать проект,
проверить целостность и восстановить прошлую ревизию. Восстановление не стирает историю: создаётся новая ревизия с прежним состоянием файлов.</p>
${c.shot('hub', 'Project Hub: демо-проект calc_engine и шаблоны')}
<h2 id="shell">Рабочее место</h2>
<ul>
  <li><strong>Шапка</strong> — проект, вкладки студий, поиск команд, состояние AI, документация, настройки, кнопка запуска.</li>
  <li><strong>Левая полоса</strong> — проект, поиск, все проекции сущности (UPG), AI, входящие, настройки.</li>
  <li><strong>Панели</strong> перетаскиваются, объединяются во вкладки и закрываются; раскладка запоминается, сброс — «Настройки → Компоновка».</li>
  <li><strong>Строка состояния</strong> — backend, сохранение, анализ, AI. Если backend остановлен, появляется баннер «Backend недоступен» (с задержкой до ~30 с).</li>
</ul>
<h2 id="upg">Одна модель — все студии</h2>
<p>Выделение функции на карте, в коде или в блоках видят остальные студии. Команды «Показать в…» (<kbd>F4</kbd>, <kbd>Alt+F7</kbd>, <kbd>Alt+B</kbd>, <kbd>Alt+T</kbd>)
открывают тот же объект в коде, на карте, в блоках и в трассе; <kbd>Ctrl+Alt+U</kbd> — все представления сущности; <kbd>Alt+←</kbd> / <kbd>Alt+→</kbd> — назад и вперёд по переходам.</p>
<h2 id="settings">Настройки</h2>
<p><kbd>Ctrl+,</kbd>. Глобальные: внешний вид (тема, плотность, шрифт, анимации), язык, редактор, горячие клавиши, компоновка, AI, приватность, диагностика.
Проектные: общие, генерация, анализ, исполнение (лимиты, точка входа), автосохранение, политика AI, данные (экспорт, импорт, восстановление).</p>
<h2 id="inbox">Входящие</h2>
<p>Собирают то, что ждёт решения: непросмотренные changesets, неудачные запуски, workflows, ожидающие одобрения.</p>
<h2 id="devices">Планшет и телефон</h2>
<p>768–1023 px — планшетная оболочка (студии во весь экран, панели выезжают поверх). Меньше 768 px — мобильная оболочка с нижней навигацией: проекты, входящие, код, карта, AI.
На телефоне можно создать и открыть проект, править блоки и код, запускать программу, смотреть карту, общаться с AI и просматривать changesets; полноценное редактирование workflow и App Builder рассчитано на большой экран.
Проверено эмуляцией в браузере, не на реальных устройствах.</p>
<h2 id="pwa">Установка как приложение (PWA)</h2>
<p>Production-сборку IDE, открытую по HTTPS или с <code>localhost</code>/<code>127.0.0.1</code>, браузер может установить как приложение. Кешируются только статические файлы
интерфейса (скрипты, стили, шрифты, иконки); проекты и ответы API не кешируются. Без связи с сервером показывается страница «Нет соединения»: проекты, исполнение и AI
без сервера недоступны. О новой версии IDE сообщает уведомление «Доступна новая версия» — обновление происходит, только когда вы нажмёте «Обновить».</p>`,
  (c) => `${h1('Getting started', 'User guide', 'How the workspace is organised and the features shared by all studios.')}
<h2 id="hub">Project Hub</h2>
<p>The IDE home screen. Create a project from a template (<a href="${c.link('examples/')}">template list</a>), open, rename, duplicate and delete projects
(deletion asks for confirmation), import a <code>.bcproj.zip</code> or a 1.x JSON file, export a project, check integrity and restore an earlier revision.
Restoring does not erase history: it creates a new revision with the earlier file state.</p>
${c.shot('hub', 'Project Hub: the calc_engine demo project and templates (Russian UI)')}
<h2 id="shell">Workspace</h2>
<ul>
  <li><strong>Header</strong> — project, studio tabs, command search, AI state, documentation, settings, run button.</li>
  <li><strong>Left rail</strong> — project, search, all projections of an entity (UPG), AI, inbox, settings.</li>
  <li><strong>Panels</strong> can be dragged, tabbed and closed; the layout is remembered and can be reset in Settings → Layout.</li>
  <li><strong>Status bar</strong> — backend, saving, analysis, AI. If the backend is stopped, a “Backend unavailable” banner appears (with a delay of up to ~30 s).</li>
</ul>
<h2 id="upg">One model — every studio</h2>
<p>Selecting a function on the map, in code or in blocks is visible in the other studios. “Show in…” commands (<kbd>F4</kbd>, <kbd>Alt+F7</kbd>, <kbd>Alt+B</kbd>, <kbd>Alt+T</kbd>)
open the same object in code, on the map, in blocks and in the trace; <kbd>Ctrl+Alt+U</kbd> shows all views of an entity; <kbd>Alt+←</kbd> / <kbd>Alt+→</kbd> navigate back and forward.</p>
<h2 id="settings">Settings</h2>
<p><kbd>Ctrl+,</kbd>. Global: appearance (theme, density, font, animations), language, editor, shortcuts, layout, AI, privacy, diagnostics.
Project: general, generation, analysis, execution (limits, entry point), autosave, AI policy, data (export, import, restore).</p>
<h2 id="inbox">Inbox</h2>
<p>Collects what awaits a decision: unreviewed changesets, failed runs, workflows waiting for approval.</p>
<h2 id="devices">Tablet and phone</h2>
<p>768–1023 px uses the tablet shell (full-screen studios, panels slide over). Below 768 px the mobile shell has bottom navigation: projects, inbox, code, map, AI.
On a phone you can create and open projects, edit blocks and code, run programs, view the map, chat with AI and review changesets; full workflow and App Builder editing is designed for large screens.
Tested by browser emulation, not on real devices.</p>
<h2 id="pwa">Installing as an app (PWA)</h2>
<p>A production IDE build opened over HTTPS or from <code>localhost</code>/<code>127.0.0.1</code> can be installed by the browser as an app. Only static interface files
(scripts, styles, fonts, icons) are cached; projects and API responses are not. Without a server connection an “Offline” page is shown: projects, execution and AI are
unavailable without the server. A “New version available” notification announces IDE updates — the update happens only when you click “Update”.</p>`);

// ------------------------------------------------------------------ системные требования
const requirements = doc('docs/requirements/', { ru: 'Системные требования', en: 'System requirements' },
  { ru: 'Требования BlockCode AI 2.0: ОС, Python, Node.js, браузер; что проверено.', en: 'BlockCode AI 2.0 requirements: OS, Python, Node.js, browser; what has been verified.' },
  () => `${h1('Начало работы', 'Системные требования', 'Что нужно для работы и что из этого действительно проверено.')}
<div class="table-wrap"><table><thead><tr><th>Компонент</th><th>Требование</th><th>Проверено</th></tr></thead><tbody>
<tr><td>Настольный пакет</td><td>Windows x64 или Linux x64</td><td>Сборка и <code>--self-test</code> в CI (windows-latest, ubuntu-latest); установка на реальной Windows не проверялась</td></tr>
<tr><td>Python (из исходников)</td><td>3.12+</td><td>3.13 на Linux; 3.12 в CI (Ubuntu и Windows)</td></tr>
<tr><td>Node.js (сборка IDE и сайта)</td><td>22+ (npm 10+)</td><td>22.23 на Linux; 22 в CI</td></tr>
<tr><td>ОС для исходников</td><td>Linux; Windows</td><td>Linux — да; Windows — тесты backend в CI; macOS не проверялась</td></tr>
<tr><td>Браузер</td><td>Современный браузер на базе Chromium, Firefox или Safari</td><td>e2e-испытания — Chrome; другие браузеры не проверялись систематически</td></tr>
<tr><td>Docker</td><td>Необязателен</td><td>Образ собран и запущен (INSTALL_CHECK)</td></tr>
<tr><td>Экран</td><td>От 360 px; ≥ 1280 px — полная настольная оболочка</td><td>Мобильная и планшетная оболочки — эмуляция в Chrome</td></tr>
</tbody></table></div>
<h2>Сеть</h2>
<p>Для работы без AI сеть не нужна: backend и IDE работают на <code>127.0.0.1</code>. Для AI нужен доступ к выбранному провайдеру; Ollama должна работать на той же машине, что и backend.</p>
<h2>Место на диске</h2>
<p>Данные проектов — в <code>~/.blockcode</code>; база растёт со снимками файлов (снимки пока без ограничения количества).</p>`,
  () => `${h1('Getting started', 'System requirements', 'What you need and which of it has actually been verified.')}
<div class="table-wrap"><table><thead><tr><th>Component</th><th>Requirement</th><th>Verified</th></tr></thead><tbody>
<tr><td>Desktop package</td><td>Windows x64 or Linux x64</td><td>Build and <code>--self-test</code> in CI (windows-latest, ubuntu-latest); installation on real Windows not verified</td></tr>
<tr><td>Python (from source)</td><td>3.12+</td><td>3.13 on Linux; 3.12 in CI (Ubuntu and Windows)</td></tr>
<tr><td>Node.js (building the IDE and site)</td><td>22+ (npm 10+)</td><td>22.23 on Linux; 22 in CI</td></tr>
<tr><td>OS for source</td><td>Linux; Windows</td><td>Linux — yes; Windows — backend tests in CI; macOS not tested</td></tr>
<tr><td>Browser</td><td>A modern Chromium-based browser, Firefox or Safari</td><td>e2e tests use Chrome; other browsers not tested systematically</td></tr>
<tr><td>Docker</td><td>Optional</td><td>Image built and run (INSTALL_CHECK)</td></tr>
<tr><td>Screen</td><td>From 360 px; ≥ 1280 px for the full desktop shell</td><td>Mobile and tablet shells — emulation in Chrome</td></tr>
</tbody></table></div>
<h2>Network</h2>
<p>No network is needed without AI: the backend and IDE run on <code>127.0.0.1</code>. AI needs access to the chosen provider; Ollama must run on the same machine as the backend.</p>
<h2>Disk space</h2>
<p>Project data lives in <code>~/.blockcode</code>; the database grows with file snapshots (snapshots are not capped yet).</p>`);

// ------------------------------------------------------------------ студии
const blockStudio = doc('docs/block-studio/', { ru: 'Block Studio', en: 'Block Studio' },
  { ru: 'Block Studio: код ⇄ блоки на десяти языках, свои блоки, блоки для ИИ и агентов, весь проект блоками.', en: 'Block Studio: code ⇄ blocks in ten languages, custom blocks, AI and agent blocks, the whole project as blocks.' },
  (c) => `${h1('Студии · Alt+1', 'Block Studio', 'Любой код — блоками, любые блоки — кодом.')}
${c.shot('blocks', 'Block Studio: файл демо-проекта блоками и тот же код рядом')}
<h2>Работа с блоками</h2>
<ul>
  <li>Файл на Python, JavaScript, TypeScript, C, C++, Java, C#, Go или Rust сразу открывается блоками: один блок — одна инструкция. Импорт не нужен, расхождений нет: блоки и код — один текст файла.</li>
  <li>Виды «Блоки», «Блоки и код» и «Холст». Палитра с поиском: щелчок или перетаскивание вставляет блок; блоки переносятся мышью, текст правится прямо в блоке. <kbd>Ctrl+Z</kbd> — отмена, <kbd>Ctrl+S</kbd> — сохранить.</li>
</ul>
<h2>Свои блоки</h2>
<p>«Сделать блоком…» превращает выделенный код в шаблон с полями <code>{{имя}}</code>. Такие блоки сами узнаются в любом файле, в том числе в коде, написанном вручную. Наборы выгружаются в <code>.bcblocks.json</code>.</p>
<h2>ИИ и агенты</h2>
<p>Раздел палитры «ИИ и агенты» (Python): данные, модели, обучение, оценка (scikit-learn, PyTorch), языковые модели и схема агента. «Собрать схему агента» создаёт workflow в Agent Studio. Код моделей выполняется в вашем окружении.</p>
<h2>Весь проект</h2>
<p>Поиск по проекту (<kbd>Ctrl+Shift+F</kbd>), переход к определению (<kbd>Ctrl</kbd>+щелчок по имени), «Переименовать…» во всём файле. На проекте из 220 файлов и 60 тысяч строк поиск занимает около 0,2 с, открытие файла — около 1 с.</p>`,
  (c) => `${h1('Studios · Alt+1', 'Block Studio', 'Any code as blocks, any blocks as code.')}
${c.shot('blocks', 'Block Studio: a demo project file as blocks with the same code alongside (Russian UI)')}
<h2>Working with blocks</h2>
<ul>
  <li>A file in Python, JavaScript, TypeScript, C, C++, Java, C#, Go or Rust opens as blocks right away: one block per statement. No import and no divergence: blocks and code are the same file text.</li>
  <li>Views “Blocks”, “Blocks and code” and “Canvas”. Palette with search: click or drag to insert; drag blocks to move them and edit text right inside a block. <kbd>Ctrl+Z</kbd> undoes, <kbd>Ctrl+S</kbd> saves.</li>
</ul>
<h2>Custom blocks</h2>
<p>“Make a block…” turns selected code into a template with <code>{{name}}</code> fields. Such blocks are recognized in any file, including hand-written code. Packs are exported to <code>.bcblocks.json</code>.</p>
<h2>AI and agents</h2>
<p>The “AI and agents” palette section (Python): data, models, training, evaluation (scikit-learn, PyTorch), language models and an agent scheme. “Build agent scheme” creates a workflow in Agent Studio. Model code runs in your own environment.</p>
<h2>The whole project</h2>
<p>Project search (<kbd>Ctrl+Shift+F</kbd>), go to definition (<kbd>Ctrl</kbd>+click on a name), “Rename…” across the file. On a 220-file, 60k-line project search takes about 0.2 s and opening a file about 1 s.</p>`);

const codeStudio = doc('docs/code-studio/', { ru: 'Code Studio', en: 'Code Studio' },
  { ru: 'Code Studio: редактор Monaco, файлы, конфликты версий, история, отметки AI.', en: 'Code Studio: Monaco editor, files, version conflicts, history, AI marks.' },
  (c) => `${h1('Студии · Alt+2', 'Code Studio', 'Основное место правки кода.')}
${c.shot('code', 'Code Studio: дерево файлов и редактор')}
<ul>
  <li>Редактор Monaco: подсветка, диагностика анализатора, переход к определению.</li>
  <li>Дерево файлов: создать, переименовать, удалить. Несохранённые файлы отмечены.</li>
  <li><kbd>Ctrl+S</kbd> — сохранить, <kbd>Ctrl+Alt+S</kbd> — сохранить все, <kbd>Shift+Alt+F</kbd> — форматировать, <kbd>Ctrl+\\</kbd> — разделить редактор, <kbd>Alt+W</kbd> — закрыть вкладку.</li>
  <li><strong>Конфликт версий.</strong> Сохранение передаёт версию файла, на которой основана правка. Если файл изменился в другом месте (другая вкладка, блоки, AI), сервер отвечает 409, и редактор предлагает сравнить и выбрать вариант.</li>
  <li><strong>История файла</strong> — снимок после каждого сохранения; любой снимок можно открыть.</li>
  <li>Строки, внесённые AI, отмечены на полях.</li>
</ul>`,
  (c) => `${h1('Studios · Alt+2', 'Code Studio', 'The main place to edit code.')}
${c.shot('code', 'Code Studio: file tree and editor (Russian UI)')}
<ul>
  <li>Monaco editor: highlighting, analyzer diagnostics, go to definition.</li>
  <li>File tree: create, rename, delete. Unsaved files are marked.</li>
  <li><kbd>Ctrl+S</kbd> — save, <kbd>Ctrl+Alt+S</kbd> — save all, <kbd>Shift+Alt+F</kbd> — format, <kbd>Ctrl+\\</kbd> — split editor, <kbd>Alt+W</kbd> — close tab.</li>
  <li><strong>Version conflicts.</strong> Saving sends the file version your edit is based on. If the file changed elsewhere (another tab, blocks, AI), the server responds with 409 and the editor offers to compare and choose.</li>
  <li><strong>File history</strong> — a snapshot after every save; any snapshot can be opened.</li>
  <li>Lines introduced by AI are marked in the gutter.</li>
</ul>`);

const archMap = doc('docs/architecture-map/', { ru: 'Architecture Map', en: 'Architecture Map' },
  { ru: 'Architecture Map: граф UPG, режимы, предполагаемые связи, устаревание, экспорт.', en: 'Architecture Map: the UPG graph, modes, inferred relations, staleness, export.' },
  (c) => `${h1('Студии · Alt+3', 'Architecture Map', 'Граф проекта, построенный из кода.')}
${c.shot('map', 'Architecture Map: зависимости модулей демо-проекта')}
<h2>Что на карте</h2>
<p>Узлы — модули, классы, функции, данные, элементы интерфейса, агенты, внешние зависимости; связи — импорты, вызовы, наследование и другие (схема UPG <code>upg/1.1</code>: 19 типов сущностей, 13 типов связей).
Тип узла различается и цветом, и формой. Подтверждённые связи — сплошные, предполагаемые — пунктир, выводы AI — лавандовый пунктир, динамические (из исполнения) — точки.</p>
<h2>Режимы</h2>
<p>Обзор проекта, зависимости модулей, связи классов, вызовы функций, исполнение (фактические вызовы из трасс), «код на холсте» — только чтение; правка — в Code Studio.</p>
<h2>Работа с графом</h2>
<ul>
  <li>Фильтры по типам узлов, связей, достоверности и происхождению; фокус на 1–2 шага от узла.</li>
  <li>Предполагаемые связи можно подтвердить или отклонить.</li>
  <li>Клик по узлу — инспектор и фрагмент кода; переходы в код, блоки и трассу.</li>
  <li>Если файлы изменились после анализа, карта сообщает об устаревании и предлагает «Обновить анализ».</li>
  <li>Экспорт графа в JSON (<code>GET /api/v2/projects/{pid}/graph/export</code>).</li>
</ul>
<div class="note note--warn">Статический анализ находит не все вызовы: полнота рёбер CALLS — 0,6222 (исследование). Запустите программу — фактические вызовы дополнят граф.</div>`,
  (c) => `${h1('Studios · Alt+3', 'Architecture Map', 'The project graph built from code.')}
${c.shot('map', 'Architecture Map: module dependencies of the demo project (Russian UI)')}
<h2>What is on the map</h2>
<p>Nodes are modules, classes, functions, data, UI elements, agents and external dependencies; edges are imports, calls, inheritance and more (UPG schema <code>upg/1.1</code>: 19 entity types, 13 relation types).
Node types differ by both colour and shape. Confirmed edges are solid, inferred ones dashed, AI inferences dashed lavender, dynamic ones (from execution) dotted.</p>
<h2>Modes</h2>
<p>Project overview, module dependencies, class relations, function calls, execution (actual calls from traces), and read-only “code on canvas”; editing happens in Code Studio.</p>
<h2>Working with the graph</h2>
<ul>
  <li>Filters by node type, edge type, confidence and origin; focus on 1–2 hops from a node.</li>
  <li>Inferred edges can be confirmed or rejected.</li>
  <li>Click a node for the inspector and a code snippet; jump to code, blocks and the trace.</li>
  <li>If files changed after the analysis, the map reports it is stale and offers “Refresh analysis”.</li>
  <li>Export the graph to JSON (<code>GET /api/v2/projects/{pid}/graph/export</code>).</li>
</ul>
<div class="note note--warn">Static analysis does not find every call: CALLS edge recall is 0.6222 (research). Run the program and actual calls will extend the graph.</div>`);

const liveExec = doc('docs/live-execution/', { ru: 'Live Execution', en: 'Live Execution' },
  { ru: 'Live Execution: запуск в песочнице, трасса, воспроизведение, лимиты, поддерживаемое подмножество Python.', en: 'Live Execution: sandboxed runs, trace, replay, limits, supported Python subset.' },
  (c) => `${h1('Студии · Alt+4', 'Live Execution', 'Пошаговое исполнение программы в песочнице.')}
${c.shot('exec', 'Live Execution: записанная трасса и traceback ZeroDivisionError')}
<h2>Запуск</h2>
<ul>
  <li><strong>С записью</strong> — результат сохраняется в истории запусков; <strong>живой режим</strong> — события приходят по мере выполнения (SSE).</li>
  <li>Точка входа — из настроек проекта (по умолчанию <code>main.py</code>); поле stdin — строки для <code>input()</code>.</li>
  <li>Запуск можно остановить. <strong>Паузы нет</strong>: кнопка отключена и объясняет причину.</li>
</ul>
<h2>Трасса</h2>
<p>Список событий (строка, вызов, возврат, присваивание, ветвление, цикл, вывод, исключение), переменные, стек вызовов, инспектор события, вывод программы.
После завершения — воспроизведение по шагам, переход к ошибке и от события к строке кода. Трассу можно экспортировать в JSON.</p>
<h2>Лимиты (по умолчанию)</h2>
<div class="table-wrap"><table><thead><tr><th>Параметр</th><th>Значение</th></tr></thead><tbody>
<tr><td>Время</td><td>5 с (до 60 с в настройках проекта)</td></tr><tr><td>Шаги</td><td>200 000</td></tr><tr><td>События трассы</td><td>5000</td></tr><tr><td>Вывод</td><td>65 536 символов</td></tr><tr><td>Глубина рекурсии</td><td>64</td></tr><tr><td>Память процесса</td><td>512 МБ (rlimit на POSIX; на Windows rlimit нет)</td></tr>
</tbody></table></div>
<h2>Что поддерживается</h2>
<p>Ограниченный интерпретатор подмножества Python 3 в отдельном процессе. Импорт — только <code>math</code>, <code>random</code>, <code>statistics</code>, <code>string</code> и модули проекта.
Файлы, сеть и системные вызовы недоступны; <code>str.format</code> и <code>format()</code> не поддерживаются — используйте f-строки. Неподдерживаемая конструкция даёт статус <code>unsupported</code> со списком мест ещё до запуска.</p>
<p>Детерминированность: 34 из 34 программ дали одинаковый отпечаток трассы в 20 запусках (исследование, эксперимент 6).</p>`,
  (c) => `${h1('Studios · Alt+4', 'Live Execution', 'Step-by-step execution in a sandbox.')}
${c.shot('exec', 'Live Execution: recorded trace and the ZeroDivisionError traceback (Russian UI)')}
<h2>Running</h2>
<ul>
  <li><strong>Recorded</strong> — the result is saved in run history; <strong>live</strong> — events arrive as the program runs (SSE).</li>
  <li>Entry point from project settings (default <code>main.py</code>); the stdin field provides lines for <code>input()</code>.</li>
  <li>A run can be stopped. <strong>There is no pause</strong>: the button is disabled and explains why.</li>
</ul>
<h2>Trace</h2>
<p>Event list (line, call, return, assign, branch, loop, output, exception), variables, call stack, event inspector, program output.
After the run — step replay, jump to the error and from an event to its code line. The trace can be exported to JSON.</p>
<h2>Limits (defaults)</h2>
<div class="table-wrap"><table><thead><tr><th>Parameter</th><th>Value</th></tr></thead><tbody>
<tr><td>Time</td><td>5 s (up to 60 s in project settings)</td></tr><tr><td>Steps</td><td>200,000</td></tr><tr><td>Trace events</td><td>5,000</td></tr><tr><td>Output</td><td>65,536 characters</td></tr><tr><td>Recursion depth</td><td>64</td></tr><tr><td>Process memory</td><td>512 MB (rlimit on POSIX; no rlimit on Windows)</td></tr>
</tbody></table></div>
<h2>What is supported</h2>
<p>A restricted interpreter for a subset of Python 3 in a separate process. Imports — only <code>math</code>, <code>random</code>, <code>statistics</code>, <code>string</code> and project modules.
Files, network and system calls are unavailable; <code>str.format</code> and <code>format()</code> are not supported — use f-strings. An unsupported construct yields the <code>unsupported</code> status with a list of locations before running.</p>
<p>Determinism: 34 of 34 programs produced the same trace fingerprint in 20 runs (research, experiment 6).</p>`);

const agentStudio = doc('docs/agent-studio/', { ru: 'AI & Agent Studio', en: 'AI & Agent Studio' },
  { ru: 'AI & Agent Studio: узлы workflow, проверка, лимиты, Human Approval, разрешения.', en: 'AI & Agent Studio: workflow nodes, validation, limits, Human Approval, permissions.' },
  (c) => `${h1('Студии · Alt+5', 'AI & Agent Studio', 'Workflow агентов на холсте.')}
${c.shot('agents', 'Agent Studio: демо-workflow Structured Text Analysis')}
<h2>Узлы</h2>
<p>14 типов, перетаскиваются из палитры и соединяются портами: Trigger, Input, Prompt, LLM, Tool, Memory, Condition, Router, Transform, Structured Output, API Request, Restricted Code, Human Approval, Output.</p>
<h2>Проверка и разрешения</h2>
<p>Проверка находит неизвестные типы, неверные порты, циклы и нарушения разрешений. Разрешения workflow: список инструментов, разрешённые хосты API, использование LLM, Restricted Code.</p>
<h2>Запуск</h2>
<ul>
  <li><kbd>Ctrl+Enter</kbd> — тестовый запуск, <kbd>Ctrl+S</kbd> — сохранить.</li>
  <li>Лимиты: 100 шагов, 30 секунд, 5 обращений к модели.</li>
  <li>Human Approval останавливает запуск (статус «ожидает одобрения») до решения пользователя.</li>
  <li>Журнал событий, вход и выход узлов, история запусков, диагностика.</li>
  <li>Без подключённого AI узлы LLM получают статус «заблокировано» — без имитации ответа.</li>
</ul>
<p>Демо-workflows добавляются кнопкой «Добавить демо-агенты» и помечены как демо. Workflows экспортируются и импортируются в JSON; в архив проекта ${c.cfg.version} они не входят.</p>`,
  (c) => `${h1('Studios · Alt+5', 'AI & Agent Studio', 'Agent workflows on a canvas.')}
${c.shot('agents', 'Agent Studio: the Structured Text Analysis demo workflow (Russian UI)')}
<h2>Nodes</h2>
<p>14 types, dragged from the palette and connected by ports: Trigger, Input, Prompt, LLM, Tool, Memory, Condition, Router, Transform, Structured Output, API Request, Restricted Code, Human Approval, Output.</p>
<h2>Validation and permissions</h2>
<p>Validation finds unknown types, wrong ports, cycles and permission violations. Workflow permissions: allowed tools, allowed API hosts, LLM use, Restricted Code.</p>
<h2>Running</h2>
<ul>
  <li><kbd>Ctrl+Enter</kbd> — test run, <kbd>Ctrl+S</kbd> — save.</li>
  <li>Limits: 100 steps, 30 seconds, 5 model calls.</li>
  <li>Human Approval pauses the run (status “awaiting approval”) until you decide.</li>
  <li>Event log, node inputs and outputs, run history, diagnostics.</li>
  <li>Without a connected AI, LLM nodes get the “blocked” status — no simulated answers.</li>
</ul>
<p>Demo workflows are added with “Add demo agents” and labelled as demo. Workflows are exported and imported as JSON; they are not included in the ${c.cfg.version} project archive.</p>`);

const appBuilder = doc('docs/app-builder/', { ru: 'App Builder', en: 'App Builder' },
  { ru: 'App Builder: модель приложения, генерация FastAPI + SQLite + HTML/CSS/JS, OpenAPI, preview, экспорт.', en: 'App Builder: app model, FastAPI + SQLite + HTML/CSS/JS generation, OpenAPI, preview, export.' },
  (c) => `${h1('Студии · Alt+6', 'App Builder', 'Веб-приложение из модели.')}
${c.shot('app', 'App Builder: интерфейс приложения calc_web')}
<h2>Разделы</h2>
<dl>
  <dt>UI</dt><dd>Холст страниц, дерево элементов, палитра (Container, Text, Heading, Button, Input, Textarea, Select, Checkbox, Image, Card, Table, Form, Navigation), свойства, стили, события, адаптивность; переключатель Desktop / Tablet / Mobile.</dd>
  <dt>Backend</dt><dd>Сервисы и функции с описанием логики.</dd>
  <dt>API</dt><dd>Маршруты: метод, путь, параметры, модели запроса и ответа, ошибки, обработчик (CRUD или функция сервиса); проба запроса.</dd>
  <dt>База данных</dt><dd>Сущности и поля (uuid, int, float, text, bool, datetime), ключи, внешние ключи.</dd>
  <dt>Preview</dt><dd>Сгенерированная страница в защищённой рамке (<code>iframe sandbox</code>, CSP).</dd>
  <dt>Export</dt><dd>Проверки перед экспортом, архив приложения или запись файлов в проект через changeset (каталог <code>app/</code>).</dd>
</dl>
<h2>Генерация</h2>
<p>14 файлов: FastAPI + SQLite + HTML/CSS/JS и спецификация OpenAPI 3.1. Демо-шаблон — <code>calc_web</code> (кнопка «Создать из шаблона calc_web»). <kbd>Ctrl+S</kbd> — сохранить модель.
Модель App Builder в архив проекта ${c.cfg.version} не входит.</p>`,
  (c) => `${h1('Studios · Alt+6', 'App Builder', 'A web app from a model.')}
${c.shot('app', 'App Builder: the calc_web app interface (Russian UI)')}
<h2>Sections</h2>
<dl>
  <dt>UI</dt><dd>Page canvas, element tree, palette (Container, Text, Heading, Button, Input, Textarea, Select, Checkbox, Image, Card, Table, Form, Navigation), properties, styles, events, responsiveness; Desktop / Tablet / Mobile switch.</dd>
  <dt>Backend</dt><dd>Services and functions with a logic description.</dd>
  <dt>API</dt><dd>Routes: method, path, parameters, request and response models, errors, handler (CRUD or a service function); try a request.</dd>
  <dt>Database</dt><dd>Entities and fields (uuid, int, float, text, bool, datetime), keys, foreign keys.</dd>
  <dt>Preview</dt><dd>The generated page in a protected frame (<code>iframe sandbox</code>, CSP).</dd>
  <dt>Export</dt><dd>Pre-export checks, an app archive, or writing the files into the project through a changeset (the <code>app/</code> directory).</dd>
</dl>
<h2>Generation</h2>
<p>14 files: FastAPI + SQLite + HTML/CSS/JS plus an OpenAPI 3.1 specification. Demo template — <code>calc_web</code> (“Create from calc_web template”). <kbd>Ctrl+S</kbd> saves the model.
The App Builder model is not included in the ${c.cfg.version} project archive.</p>`);

// ------------------------------------------------------------------ AI
const ai = doc('docs/ai/', { ru: 'Подключение AI', en: 'Connecting AI' },
  { ru: 'Подключение AI в BlockCode: провайдеры, хранение ключа, проверка, назначение функций, резерв, контекст, changeset.', en: 'Connecting AI in BlockCode: providers, key storage, testing, feature assignment, fallback, context, changesets.' },
  (c) => `${h1('AI', 'Подключение AI', 'AI выключен, пока вы явно его не включите. До включения приложение не обращается к AI-провайдерам.')}
${c.shot('aicm', 'AI Connection Manager: профиль, провайдеры, хранение ключа, проверка подключения')}
<h2 id="aicm">AI Connection Manager</h2>
<p>Открывается кнопкой AI в шапке или <kbd>Ctrl+Alt+A</kbd>.</p>
<ol>
  <li><strong>Профиль.</strong> Тип подключения: OpenRouter, Mistral, OpenAI, OpenAI-совместимый сервер, Ollama (локально), свой адрес. Каждое подключение помечено: локальное, свой сервер или внешнее — видно, куда уйдут код и контекст.</li>
  <li><strong>Ключ.</strong> Хранение на выбор: только на время сеанса (в памяти backend, по умолчанию), зашифрованно на сервере, зашифрованно в браузере паролем (AES-GCM, PBKDF2). После сохранения ключ не показывается и не попадает в ответы API и журналы.</li>
  <li><strong>Проверка</strong> по этапам: доступность адреса, ключ и список моделей, выбранная модель, тестовая генерация (может быть платной — включается отдельно). Тайм-аут — 10 с на этап.</li>
  <li><strong>Назначение</strong> профилей и моделей функциям: чат ассистента, ревью changeset, объяснение блоков, вопросы по карте, LLM-узлы агентов, генерация приложений, сводки проекта.</li>
</ol>
<h2 id="policy">Политика проекта и резерв</h2>
<p>Резервный профиль используется только по политике deny / ask / allow (по умолчанию ask) и с предупреждением, если данные уйдут другому внешнему сервису. В настройках проекта («Политика AI») можно запретить отправку отдельных файлов.</p>
<h2 id="assistant">AI Assistant и changeset</h2>
<ul>
  <li>Перед отправкой виден контекст: какие файлы и фрагменты уйдут, сколько токенов, куда и оценка стоимости (если провайдер сообщает цены).</li>
  <li>Ответ приходит потоком; запрос можно остановить.</li>
  <li>Изменения кода AI предлагает только как changeset: различия по фрагментам, применить всё или выбранное, отклонить, позже откатить. Ничего не применяется само.</li>
</ul>
<h2 id="network">Сеть и безопасность</h2>
<p>Адреса проверяются после DNS-разрешения: запрещены адреса метаданных облака и link-local; частные сети — только при <code>BLOCKCODE_ALLOW_PRIVATE_AI=1</code>; loopback — только для локальных подключений (Ollama на той же машине, что и backend). Перенаправления выключены.</p>
<div class="note note--warn"><span class="note__title">Что проверено</span>Адаптеры всех шести типов провайдеров проверены контрактными тестами на имитации HTTP. Генерация через реальных провайдеров в ${c.cfg.version} не подтверждена. Запросы к провайдеру выполняются по его условиям и могут быть платными.</div>`,
  (c) => `${h1('AI', 'Connecting AI', 'AI stays off until you explicitly enable it. Until then the app does not contact any AI provider.')}
${c.shot('aicm', 'AI Connection Manager: profile, providers, key storage, connection test (Russian UI)')}
<h2 id="aicm">AI Connection Manager</h2>
<p>Open it with the AI button in the header or <kbd>Ctrl+Alt+A</kbd>.</p>
<ol>
  <li><strong>Profile.</strong> Connection type: OpenRouter, Mistral, OpenAI, an OpenAI-compatible server, Ollama (local), or a custom endpoint. Each connection is labelled local, own server or external — so you see where code and context go.</li>
  <li><strong>Key.</strong> Storage options: session only (backend memory, the default), encrypted on the server, encrypted in the browser with a password (AES-GCM, PBKDF2). Once saved, the key is never shown again and never appears in API responses or logs.</li>
  <li><strong>Test</strong> in stages: endpoint reachability, key and model list, selected model, test generation (may be paid — enabled separately). Timeout — 10 s per stage.</li>
  <li><strong>Assign</strong> profiles and models to features: assistant chat, changeset review, block explanations, map questions, agent LLM nodes, app generation, project summaries.</li>
</ol>
<h2 id="policy">Project policy and fallback</h2>
<p>A fallback profile is used only under the deny / ask / allow policy (ask by default), with a warning if data would go to another external service. Project settings (“AI policy”) can exclude individual files from sending.</p>
<h2 id="assistant">AI Assistant and changesets</h2>
<ul>
  <li>Before sending you see the context: which files and fragments, how many tokens, where, and a cost estimate (if the provider publishes prices).</li>
  <li>The answer streams in; the request can be stopped.</li>
  <li>Code changes are proposed only as changesets: per-hunk diffs, apply all or a selection, reject, revert later. Nothing is applied automatically.</li>
</ul>
<h2 id="network">Network and security</h2>
<p>Addresses are checked after DNS resolution: cloud metadata and link-local addresses are blocked; private networks only with <code>BLOCKCODE_ALLOW_PRIVATE_AI=1</code>; loopback only for local connections (Ollama on the same machine as the backend). Redirects are disabled.</p>
<div class="note note--warn"><span class="note__title">What is verified</span>Adapters for all six provider types are covered by contract tests against simulated HTTP. Generation through real providers is not confirmed in ${c.cfg.version}. Requests to a provider follow its terms and may be paid.</div>`);

export const GUIDE_DOCS: PageDef[] = [index, quickstart, userGuide, requirements, blockStudio, codeStudio, archMap, liveExec, agentStudio, appBuilder, ai];
