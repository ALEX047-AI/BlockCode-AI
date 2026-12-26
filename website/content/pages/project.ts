/** Страницы проекта: скачивание, примеры, история версий, команда, контакты, лицензии, приватность, условия. */
import { esc, ext } from '../layout.ts';
import type { Ctx, Lang, PageDef } from '../types.ts';

const head = (eyebrow: string, h1: string, lead: string) =>
  `<header class="page-head"><div class="container"><p class="eyebrow">${eyebrow}</p><h1>${h1}</h1><p class="lead">${lead}</p></div></header>`;

const draftNote = (lang: Lang) => lang === 'ru'
  ? '<div class="note note--warn"><span class="note__title">Черновик</span>Текст подготовлен по фактическому устройству продукта и требует юридической проверки владельцем. До проверки он не является юридически выверенным документом.</div>'
  : '<div class="note note--warn"><span class="note__title">Draft</span>This text describes how the product actually works and requires legal review by the owner. Until reviewed it is not a legally vetted document.</div>';

// ------------------------------------------------------------------ скачивание
function downloadBody(lang: Lang) {
  return (c: Ctx) => {
    const v = c.cfg.version;
    const d = c.cfg.downloads;
    const R = lang === 'ru';
    const items = [
      { os: 'Windows x64', kind: R ? 'Установщик' : 'Installer', file: `BlockCode-AI-${v}-windows-x64-setup.exe`, href: d.windowsInstaller,
        text: R ? 'Устанавливает приложение для текущего пользователя в %LOCALAPPDATA%\\Programs\\BlockCode AI, права администратора не нужны. Ярлык на рабочем столе — по выбору.' : 'Installs for the current user into %LOCALAPPDATA%\\Programs\\BlockCode AI; no administrator rights needed. Desktop shortcut is optional.' },
      { os: 'Windows x64', kind: R ? 'Портативная версия' : 'Portable', file: `BlockCode-AI-${v}-windows-x64.zip`, href: d.windowsPortable,
        text: R ? 'Архив без установки: распакуйте и запустите BlockCode-AI.exe.' : 'No installation: unpack the archive and run BlockCode-AI.exe.' },
      { os: 'Linux x64', kind: R ? 'Архив' : 'Archive', file: `BlockCode-AI-${v}-linux-x64.zip`, href: d.linux,
        text: R ? 'Распакуйте и запустите BlockCode-AI. Собирается и проходит самопроверку в CI на Ubuntu.' : 'Unpack and run BlockCode-AI. Built and self-tested in CI on Ubuntu.' },
    ];
    const cards = items.map((it) => `
<article class="card dl-card"><span class="card__kicker">${esc(it.os)}</span><h3>${esc(it.kind)}</h3><p>${esc(it.text)}</p>
<p class="faint"><code>${esc(it.file)}</code></p>${it.href ? ext(lang, it.href, R ? 'Скачать' : 'Download').replace('<a ', '<a class="btn btn--sm" ') : ''}</article>`).join('');
    const source = c.cfg.downloadsConfigured
      ? (R ? 'Ссылки на файлы заданы конфигурацией сайта.' : 'File links are set by the site configuration.')
      : !c.cfg.repoUrl
      ? (R ? 'Готовые пакеты передаются вместе с проектом. Их также можно собрать самостоятельно — см. ниже.'
        : 'Ready-made packages are supplied with the project. You can also build them yourself — see below.')
      : (R ? `Ссылки ведут на страницу Releases репозитория. Для ${v} бинарные пакеты на момент подготовки сайта там не опубликованы: их собирает CI (задание «Пакет», артефакты прогона), а также их можно собрать самостоятельно — см. ниже.`
        : `Links point to the repository Releases page. At the time this site was prepared, binary packages for ${v} were not published there: CI builds them (the “Package” job, run artifacts), and you can also build them yourself — see below.`);
    return `${head(R ? 'Скачать' : 'Download', R ? 'Скачать BlockCode AI' : 'Download BlockCode AI', R
      ? `Настольный пакет запускает backend на 127.0.0.1 и открывает IDE в браузере. Версия ${v} — release candidate.`
      : `The desktop package starts the backend on 127.0.0.1 and opens the IDE in your browser. Version ${v} is a release candidate.`)}
<section class="section"><div class="container">
  <div class="note"><span class="note__title">${R ? 'Откуда файлы' : 'Where the files come from'}</span>${source}</div>
  <div class="grid">${cards}</div>
  <div class="note note--warn"><span class="note__title">${R ? 'Бинарники не подписаны' : 'Binaries are not signed'}</span>${R
    ? 'У проекта нет сертификата подписи кода. Windows SmartScreen может предупредить о неизвестном издателе. Сверяйте SHA-256 файла со списком SHA256SUMS из той же сборки. Установщик на реальной Windows не проверялся — только сборка и самопроверка <code>--self-test</code> в CI.'
    : 'The project has no code-signing certificate. Windows SmartScreen may warn about an unknown publisher. Compare the file’s SHA-256 with the SHA256SUMS list from the same build. The installer has not been tested on a real Windows machine — only built and self-tested with <code>--self-test</code> in CI.'}</div>
</div></section>
<section class="section"><div class="container prose">
  <h2>${R ? 'Из исходного кода' : 'From source'}</h2>
  <p>${R ? 'Нужны Python 3.12+ и Node.js 22+.' : 'Requires Python 3.12+ and Node.js 22+.'}</p>
<pre><code>git clone ${esc(c.cfg.repoUrl ? `${c.cfg.repoUrl}.git` : (R ? '<адрес репозитория>' : '<repository URL>'))}
cd BlockCode-AI
git checkout ${esc(c.cfg.branch)}
scripts/install.sh --prod
scripts/run.sh prod        # http://127.0.0.1:8765/</code></pre>
  <p>${R ? 'Собрать настольный пакет самостоятельно:' : 'Build the desktop package yourself:'}</p>
<pre><code>(cd website &amp;&amp; npm ci &amp;&amp; npm run build)   # ${R ? 'необязательно: сайт и документация в пакете' : 'optional: website and docs in the package'}
.venv/bin/pip install pyinstaller
.venv/bin/python packaging/build.py --version ${esc(v)}
dist/BlockCode-AI/BlockCode-AI --self-test</code></pre>
  <h2>${R ? 'Системные требования' : 'System requirements'}</h2>
  <ul>
    <li>${R ? 'Настольный пакет: Windows x64 или Linux x64; современный браузер на базе Chromium, Firefox или Safari.' : 'Desktop package: Windows x64 or Linux x64; a modern Chromium-based browser, Firefox or Safari.'}</li>
    <li>${R ? 'Из исходников: Python 3.12+, Node.js 22+ (npm 10+). Проверено на Linux; Windows — в CI.' : 'From source: Python 3.12+, Node.js 22+ (npm 10+). Tested on Linux; Windows in CI.'}</li>
  </ul>
  <p><a href="${c.link('docs/requirements/')}">${R ? 'Подробные системные требования' : 'Detailed system requirements'}</a> · <a href="${c.link('docs/quickstart/')}">${R ? 'Быстрый старт' : 'Quick start'}</a></p>
</div></section>`;
  };
}

const download: PageDef = {
  path: 'download/',
  section: 'download',
  title: { ru: 'Скачать', en: 'Download' },
  description: { ru: 'Скачать BlockCode AI 2.0.0-rc.1 для Windows (установщик и портативная версия) и Linux x64; системные требования.', en: 'Download BlockCode AI 2.0.0-rc.1 for Windows (installer and portable) and Linux x64; system requirements.' },
  body: { ru: downloadBody('ru'), en: downloadBody('en') },
};

// ------------------------------------------------------------------ примеры (по storage/templates.py)
const TEMPLATES: { id: string; name: string; files: number; demo?: boolean; text: Record<Lang, string>; note?: Record<Lang, string> }[] = [
  { id: 'calc_engine', name: 'Python Calculator', files: 9, demo: true, text: { ru: 'Демо-проект: калькулятор выражений — токенизатор, парсер, вычислитель, тесты. На нём построен тур по IDE.', en: 'Demo project: an expression calculator — tokenizer, parser, evaluator, tests. The IDE tour uses it.' } },
  { id: 'empty_python', name: 'Пустой Python-проект / Empty Python project', files: 1, text: { ru: 'Минимальный проект с main.py.', en: 'A minimal project with main.py.' } },
  { id: 'python_calculator', name: 'Python Calculator (простой / simple)', files: 1, text: { ru: 'Однофайловый калькулятор: функции, словарь операций, обработка ошибок.', en: 'A single-file calculator: functions, an operations dictionary, error handling.' } },
  { id: 'algorithm', name: 'Algorithm Explorer', files: 4, text: { ru: 'Сортировки (пузырьком, вставками, слиянием) и поиск (линейный, двоичный) с пошаговой записью состояний — удобно смотреть в Live Execution.', en: 'Sorting (bubble, insertion, merge) and search (linear, binary) with step-by-step state recording — good to watch in Live Execution.' } },
  { id: 'multi_file', name: 'Multi-file Python App', files: 5, text: { ru: 'Учёт склада: несколько модулей, классы, импорты — хороший пример для Architecture Map.', en: 'Inventory tracking: several modules, classes, imports — a good example for the Architecture Map.' } },
  { id: 'ai_agent', name: 'AI Code Assistant', files: 5, text: { ru: 'Агент-помощник по коду на правилах и заготовка workflow с LLM-узлом.', en: 'A rule-based code helper agent plus a workflow draft with an LLM node.' }, note: { ru: 'Файл workflow шаблона использует типы узлов в нижнем регистре и не проходит проверку при импорте как workflow (технический долг TD-6).', en: 'The template’s workflow file uses lower-case node types and fails validation when imported as a workflow (technical debt TD-6).' } },
  { id: 'web_app', name: 'Application Builder: Task Board', files: 7, text: { ru: 'Веб-приложение FastAPI со статической страницей. Код анализируется, но не исполняется в песочнице.', en: 'A FastAPI web app with a static page. The code is analyzed but not executed in the sandbox.' } },
  { id: 'api_service', name: 'API Service: Notes', files: 6, text: { ru: 'REST API на FastAPI с Pydantic-схемами. Код анализируется, но не исполняется в песочнице.', en: 'A FastAPI REST API with Pydantic schemas. The code is analyzed but not executed in the sandbox.' } },
];

function examplesBody(lang: Lang) {
  return (c: Ctx) => {
    const R = lang === 'ru';
    return `${head(R ? 'Примеры проектов' : 'Example projects', R ? 'Примеры проектов' : 'Example projects', R
      ? 'Шаблоны, из которых создаётся проект в Project Hub («Новый проект»). Список соответствует backend/blockcode/storage/templates.py.'
      : 'Templates used to create a project in Project Hub (“New project”). The list matches backend/blockcode/storage/templates.py.')}
<section class="section"><div class="container"><div class="grid">${TEMPLATES.map((t) => `
<article class="card"><span class="card__kicker">${esc(t.id)} · ${R ? 'файлов' : 'files'}: ${t.files}</span><h3>${esc(t.name)}${t.demo ? ` <span class="badge badge--acc">${R ? 'демо' : 'demo'}</span>` : ''}</h3><p>${esc(t.text[lang])}</p>${t.note ? `<p class="faint">${esc(t.note[lang])}</p>` : ''}</article>`).join('')}
</div>
<div class="note"><span class="note__title">${R ? 'Как создать' : 'How to create one'}</span>${R
  ? `Project Hub → «Новый проект» → выберите шаблон. Через API: <code>POST /api/v2/projects</code> с <code>{"name": "…", "template_id": "algorithm"}</code>. Демо-workflows Agent Studio и шаблон calc_web App Builder добавляются в самих студиях.`
  : `Project Hub → “New project” → pick a template. Via the API: <code>POST /api/v2/projects</code> with <code>{"name": "…", "template_id": "algorithm"}</code>. Agent Studio demo workflows and the App Builder calc_web template are added inside those studios.`}</div>
<p><a href="${c.link('docs/examples/')}">${R ? 'Примеры использования в Developer Center' : 'Usage examples in the Developer Center'}</a></p>
</div></section>`;
  };
}

const examples: PageDef = {
  path: 'examples/',
  section: 'examples',
  title: { ru: 'Примеры проектов', en: 'Example projects' },
  description: { ru: 'Шаблоны проектов BlockCode AI 2.0: демо calc_engine, алгоритмы, многофайловое приложение, агент, веб-приложение, API.', en: 'BlockCode AI 2.0 project templates: calc_engine demo, algorithms, multi-file app, agent, web app, API.' },
  body: { ru: examplesBody('ru'), en: examplesBody('en') },
};

// ------------------------------------------------------------------ история версий
const changelog: PageDef = {
  path: 'changelog/',
  section: 'changelog',
  title: { ru: 'История версий', en: 'Release history' },
  description: { ru: 'История версий BlockCode AI: 2.0.0-rc.3, 2.0.0-rc.1 и прототип 0.1.', en: 'BlockCode AI release history: 2.0.0-rc.3, 2.0.0-rc.1 and the 0.1 prototype.' },
  body: {
    ru: (c) => `${head('История версий', 'История версий', 'Составлено по CHANGELOG.md репозитория. Версии — SemVer; release candidate обозначается -rc.N.')}
<section class="section"><div class="container prose">
  <h2 id="rc3">2.0.0-rc.3 <span class="badge badge--warn">release candidate</span></h2>
  <p class="faint">24 декабря 2026</p>
  <ul>
    <li>Собственный редактор блоков: код ⇄ блоки без потерь на Python, JavaScript, TypeScript, C, C++, Java, C#, Go, Rust.</li>
    <li>Свои блоки с автоузнаванием, набор блоков «ИИ и агенты» и сборка схемы агента для Agent Studio.</li>
    <li>Весь проект блоками: поиск по проекту, переход к определению, холст, переименование во всём файле.</li>
    <li>Новая оболочка: больше места, четыре основных раздела и меню «Ещё», первый запуск из трёх шагов, крупнее шрифты.</li>
  </ul>
  <h2 id="rc1">2.0.0-rc.1 <span class="badge badge--warn">release candidate</span></h2>
  <p class="faint">10 декабря 2026 · ветка <code>${c.cfg.branch}</code></p>
  <p>Первый release candidate BlockCode AI 2.0. Backend написан заново; совместимые маршруты <code>/api/health</code>, <code>/api/analyze</code>, <code>/api/execute</code> сохранены.</p>
  <h3>Добавлено</h3>
  <ul>
    <li>Финальный дизайн (78 артбордов) и контракт API v2.</li>
    <li>Backend: FastAPI, Unified Project Graph (upg/1.1), AST-анализатор; хранилище SQLite с ревизиями и снимками, 7 шаблонов и демо calc_engine, импорт и экспорт .bcproj.zip.</li>
    <li>Исполнение: ограниченный интерпретатор Python в отдельном процессе, запись трасс.</li>
    <li>AI Gateway: 6 типов провайдеров, профили, назначение моделей 7 функциям, резерв с согласием, оценка стоимости, сетевая политика, три способа хранения ключа; changesets.</li>
    <li>Workflows (14 типов узлов) и App Builder (генерация FastAPI + SQLite + HTML/CSS/JS, OpenAPI).</li>
    <li>Блоки: Python ↔ Blockly, 60 блоков в 15 категориях, Source Mapping (в версии rc.3 заменены собственным редактором блоков на десяти языках).</li>
    <li>Frontend: дизайн-система на токенах, оболочка на dockview, Project Hub, Onboarding, настройки, шесть студий, AI Connection Manager, AI Assistant, ревью changeset; мобильная и планшетная оболочки.</li>
    <li>Сборка: настольный пакет PyInstaller, установщик Windows, CI для Linux и Windows; 8 e2e-сценариев; исследование из 8 экспериментов.</li>
  </ul>
  <h3>Проверки</h3>
  <p>pytest — 489 passed, 2 skipped; vitest — 34 файла, 379 тестов; CI — все 5 заданий зелёные; BC-TC-001…110 — 104 VERIFIED, 6 PARTIAL.</p>
  <p>Почему это не 2.0.0 и что ограничено — <a href="${c.link('docs/limitations/')}">«Известные ограничения»</a>.</p>
  <h2 id="next">После 2.0.0-rc.1</h2>
  <p>Идёт финальный цикл подготовки 2.0.0. Изменения появятся здесь после выпуска; до этого — в ${ext('ru', c.cfg.repoFile('CHANGELOG.md'), 'CHANGELOG.md')}.</p>
  <h2 id="v01">0.1 — прототип</h2>
  <p>Веб-прототип на платформе Base44 (до декабря 2026). В репозитории его нет; BlockCode 2.0 умеет импортировать его файлы.</p>
</div></section>`,
    en: (c) => `${head('Release history', 'Release history', 'Based on CHANGELOG.md in the repository. Versions follow SemVer; release candidates are marked -rc.N.')}
<section class="section"><div class="container prose">
  <h2 id="rc3">2.0.0-rc.3 <span class="badge badge--warn">release candidate</span></h2>
  <p class="faint">December 24, 2026</p>
  <ul>
    <li>Our own block editor: lossless code ⇄ blocks for Python, JavaScript, TypeScript, C, C++, Java, C#, Go, Rust.</li>
    <li>Custom blocks with automatic recognition, the “AI and agents” block pack and agent scheme building for Agent Studio.</li>
    <li>The whole project as blocks: project search, go to definition, canvas, rename across the file.</li>
    <li>New shell: more space, four main sections plus a “More” menu, three-step onboarding, larger type.</li>
  </ul>
  <h2 id="rc1">2.0.0-rc.1 <span class="badge badge--warn">release candidate</span></h2>
  <p class="faint">December 10, 2026 · branch <code>${c.cfg.branch}</code></p>
  <p>The first release candidate of BlockCode AI 2.0. The backend was rewritten; the compatible routes <code>/api/health</code>, <code>/api/analyze</code>, <code>/api/execute</code> were kept.</p>
  <h3>Added</h3>
  <ul>
    <li>Final design (78 artboards) and the API v2 contract.</li>
    <li>Backend: FastAPI, Unified Project Graph (upg/1.1), AST analyzer; SQLite storage with revisions and snapshots, 7 templates and the calc_engine demo, .bcproj.zip import and export.</li>
    <li>Execution: a restricted Python interpreter in a separate process, trace recording.</li>
    <li>AI Gateway: 6 provider types, profiles, model assignment to 7 features, fallback with consent, cost estimate, network policy, three key storage options; changesets.</li>
    <li>Workflows (14 node types) and App Builder (FastAPI + SQLite + HTML/CSS/JS generation, OpenAPI).</li>
    <li>Blocks: Python ↔ Blockly, 60 blocks in 15 categories, Source Mapping (replaced in rc.3 by our own block editor for ten languages).</li>
    <li>Frontend: token-based design system, dockview shell, Project Hub, Onboarding, settings, six studios, AI Connection Manager, AI Assistant, changeset review; mobile and tablet shells.</li>
    <li>Build: PyInstaller desktop package, Windows installer, CI for Linux and Windows; 8 e2e scenarios; research with 8 experiments.</li>
  </ul>
  <h3>Checks</h3>
  <p>pytest — 489 passed, 2 skipped; vitest — 34 files, 379 tests; CI — all 5 jobs green; BC-TC-001…110 — 104 VERIFIED, 6 PARTIAL.</p>
  <p>Why this is not 2.0.0 and what is limited — <a href="${c.link('docs/limitations/')}">Known limitations</a>.</p>
  <h2 id="next">After 2.0.0-rc.1</h2>
  <p>The final cycle towards 2.0.0 is in progress. Changes will appear here after release; until then see ${ext('en', c.cfg.repoFile('CHANGELOG.md'), 'CHANGELOG.md')}.</p>
  <h2 id="v01">0.1 — prototype</h2>
  <p>A web prototype on the Base44 platform (before December 2026). It is not in the repository; BlockCode 2.0 can import its files.</p>
</div></section>`,
  },
};

// ------------------------------------------------------------------ команда
const PEOPLE: { name: Record<Lang, string>; role: Record<Lang, string> }[] = [
  { name: { ru: 'Сухарев Александр Алексеевич', en: 'Alexander Sukharev' }, role: { ru: 'Автор проекта, ведущий разработчик и куратор', en: 'Project author, lead developer and supervisor' } },
  { name: { ru: 'Можаровский Антон Евгеньевич', en: 'Anton Mozharovsky' }, role: { ru: 'Участник команды', en: 'Team member' } },
  { name: { ru: 'Перчиков Михаил Сергеевич', en: 'Mikhail Perchikov' }, role: { ru: 'Участник команды', en: 'Team member' } },
];

function teamBody(lang: Lang) {
  return (c: Ctx) => {
    const R = lang === 'ru';
    return `${head(R ? 'Команда' : 'Team', 'Sukharev Engineering Lab', R ? 'BlockCode AI 2.0 разрабатывается в Sukharev Engineering Lab.' : 'BlockCode AI 2.0 is developed at Sukharev Engineering Lab.')}
<section class="section"><div class="container">
  <div class="grid">${PEOPLE.map((p) => `<article class="card person"><h3>${esc(p.name[lang])}</h3><span class="person__role">${esc(p.role[lang])}</span></article>`).join('')}</div>
  <p class="faint">${R ? 'Связаться с командой можно через репозиторий — см.' : 'You can reach the team through the repository — see'} <a href="${c.link('contacts/')}">${R ? '«Контакты»' : 'Contacts'}</a>.</p>
</div></section>`;
  };
}

const team: PageDef = {
  path: 'team/',
  section: 'team',
  title: { ru: 'Команда', en: 'Team' },
  description: { ru: 'Команда BlockCode AI 2.0, Sukharev Engineering Lab.', en: 'The BlockCode AI 2.0 team at Sukharev Engineering Lab.' },
  body: { ru: teamBody('ru'), en: teamBody('en') },
};

// ------------------------------------------------------------------ контакты
function contactsBody(lang: Lang) {
  return (c: Ctx) => {
    const R = lang === 'ru';
    if (!c.cfg.repoUrl) {
      return `${head(R ? 'Контакты' : 'Contacts', R ? 'Контакты' : 'Contacts', R ? 'Вопросы и предложения — автору проекта, Sukharev Engineering Lab.' : 'Questions and suggestions go to the project author, Sukharev Engineering Lab.')}
<section class="section"><div class="container grid grid--2">
  <article class="card"><h3>${R ? 'Исходный код' : 'Source code'}</h3><p>${R ? 'Исходный код и документация передаются вместе с проектом.' : 'The source code and documentation are supplied with the project.'}</p></article>
  <article class="card"><h3>${R ? 'Уязвимости' : 'Vulnerabilities'}</h3><p>${R ? 'Порядок сообщения об уязвимостях описан в файле SECURITY.md в исходном коде.' : 'The vulnerability reporting procedure is in SECURITY.md in the source code.'}</p></article>
</div></section>`;
    }
    return `${head(R ? 'Контакты' : 'Contacts', R ? 'Контакты' : 'Contacts', R ? 'Все вопросы, сообщения об ошибках и предложения — через репозиторий проекта на GitHub.' : 'Questions, bug reports and suggestions go through the project repository on GitHub.')}
<section class="section"><div class="container grid grid--2">
  <article class="card"><h3>${R ? 'Репозиторий' : 'Repository'}</h3><p>${R ? 'Исходный код, документация, релизы.' : 'Source code, documentation, releases.'}</p><p>${ext(lang, c.cfg.repoUrl, esc(c.cfg.repoUrl.replace(/^https?:\/\//, '')))}</p></article>
  <article class="card"><h3>Issues</h3><p>${R ? 'Ошибки и предложения. Перед созданием проверьте, нет ли такой задачи. Укажите версию, ОС, браузер и шаги воспроизведения.' : 'Bugs and suggestions. Check for an existing issue first. Include the version, OS, browser and steps to reproduce.'}</p><p>${ext(lang, c.cfg.issuesUrl, R ? 'Открыть Issues' : 'Open Issues')}</p></article>
  <article class="card"><h3>${R ? 'Уязвимости' : 'Vulnerabilities'}</h3><p>${R ? 'Не публикуйте описание уязвимости в открытой задаче до исправления. Порядок сообщения — в SECURITY.md.' : 'Do not publish vulnerability details in a public issue before a fix. The reporting procedure is in SECURITY.md.'}</p><p>${ext(lang, c.cfg.repoFile('SECURITY.md'), 'SECURITY.md')}</p></article>
</div></section>`;
  };
}

const contacts: PageDef = {
  path: 'contacts/',
  section: 'contacts',
  title: { ru: 'Контакты', en: 'Contacts' },
  description: { ru: 'Связь с командой BlockCode AI: репозиторий GitHub и Issues.', en: 'Contact the BlockCode AI team: GitHub repository and Issues.' },
  body: { ru: contactsBody('ru'), en: contactsBody('en') },
};

// ------------------------------------------------------------------ лицензии
function licensesBody(lang: Lang) {
  return (c: Ctx) => {
    const R = lang === 'ru';
    return `${head(R ? 'Лицензии' : 'Licenses', R ? 'Лицензии' : 'Licenses', R ? 'Лицензионный статус продукта и сторонних компонентов.' : 'License status of the product and third-party components.')}
<section class="section"><div class="container prose">
  <h2>BlockCode AI 2.0</h2>
  <div class="note note--warn">${R
    ? 'Лицензия продукта <strong>владельцем не выбрана</strong>. Файла LICENSE в репозитории нет. Пока лицензия не выбрана, права на использование, копирование и распространение определяет владелец проекта; по вопросам — через Issues репозитория.'
    : 'The product license <strong>has not been chosen by the owner</strong>. There is no LICENSE file in the repository. Until a license is chosen, the rights to use, copy and distribute are determined by the project owner; ask via repository Issues.'}</div>
  <h2>${R ? 'Сторонние компоненты' : 'Third-party components'}</h2>
  <p>${R ? 'Продукт использует открытые библиотеки (Python и JavaScript). Их список и лицензии — в файле THIRD_PARTY_NOTICES.md репозитория:' : 'The product uses open-source libraries (Python and JavaScript). Their list and licenses are in THIRD_PARTY_NOTICES.md in the repository:'}
  ${ext(lang, c.cfg.repoFile('THIRD_PARTY_NOTICES.md'), 'THIRD_PARTY_NOTICES.md')}.</p>
  <h2>${R ? 'Этот сайт' : 'This website'}</h2>
  <ul>
    <li>${R ? 'Шрифты IBM Plex Sans и JetBrains Mono — SIL Open Font License 1.1 (пакеты @fontsource, встроены в сайт, загружаются с того же адреса).' : 'IBM Plex Sans and JetBrains Mono fonts — SIL Open Font License 1.1 (@fontsource packages, bundled with the site and served from the same address).'}</li>
    <li>${R ? 'Сборка — Vite (MIT) и TypeScript (Apache-2.0); в итоговые файлы сайта они не входят.' : 'Built with Vite (MIT) and TypeScript (Apache-2.0); they are not part of the shipped site files.'}</li>
  </ul>
</div></section>`;
  };
}

const licenses: PageDef = {
  path: 'licenses/',
  section: 'legal',
  title: { ru: 'Лицензии', en: 'Licenses' },
  description: { ru: 'Лицензия BlockCode AI 2.0 не выбрана владельцем; сторонние компоненты — THIRD_PARTY_NOTICES.md.', en: 'The BlockCode AI 2.0 license has not been chosen by the owner; third-party components — THIRD_PARTY_NOTICES.md.' },
  body: { ru: licensesBody('ru'), en: licensesBody('en') },
};

// ------------------------------------------------------------------ конфиденциальность
const privacy: PageDef = {
  path: 'privacy/',
  section: 'legal',
  title: { ru: 'Политика конфиденциальности', en: 'Privacy policy' },
  description: { ru: 'Какие данные обрабатывает BlockCode AI 2.0 в режимах LOCAL и CLOUD и куда уходят AI-запросы.', en: 'What data BlockCode AI 2.0 processes in LOCAL and CLOUD modes and where AI requests go.' },
  body: {
    ru: (c) => `${head('Правовая информация', 'Политика конфиденциальности', 'Как BlockCode AI обращается с данными пользователя.')}
<section class="section"><div class="container prose">
  ${draftNote('ru')}
  <h2>Режим LOCAL (локальная установка)</h2>
  <ul>
    <li>Проекты, файлы, история, настройки и запуски хранятся на компьютере пользователя: в каталоге <code>~/.blockcode</code> или <code>BLOCKCODE_DATA_DIR</code>.</li>
    <li>Backend по умолчанию слушает только <code>127.0.0.1</code>; данные не передаются разработчикам BlockCode.</li>
    <li><strong>Телеметрии нет</strong> (решение ADR-006): приложение не отправляет статистику использования и отчёты о сбоях.</li>
  </ul>
  <h2>Режим CLOUD (развёртывание на сервере)</h2>
  <ul>
    <li>Данные пользователей хранятся на сервере стороны, которая развернула BlockCode, и обрабатываются по её правилам. Разработчики BlockCode доступа к такому серверу не имеют, если сами его не развёртывали.</li>
    <li>В версии ${c.cfg.version} режима CLOUD нет; он вводится в цикле подготовки 2.0.0.</li>
  </ul>
  <h2>AI-запросы</h2>
  <ul>
    <li>AI выключен по умолчанию. До включения приложение не обращается к AI-провайдерам.</li>
    <li>После включения запросы (сообщения и выбранный контекст: фрагменты кода, файлы, сведения о проекте) уходят <strong>провайдеру, которого выбрал пользователь</strong>, и обрабатываются по условиям этого провайдера. Перед отправкой виден состав контекста; отдельные файлы можно запретить к отправке.</li>
    <li>API-ключ хранится по выбору пользователя: только на время сеанса, зашифрованно на сервере или зашифрованно в браузере. Ключи не попадают в ответы API, журналы и экспорт проектов.</li>
    <li>Передача другому внешнему сервису (резервный профиль) — только с разрешения пользователя.</li>
  </ul>
  <h2>Этот сайт</h2>
  <p>Сайт статический: без счётчиков, cookie и внешних шрифтов. В браузере сохраняется только выбранная тема (localStorage, ключ <code>bc-site-theme</code>).</p>
  <h2>Вопросы</h2>
  <p>Через <a href="${c.link('contacts/')}">Issues репозитория</a>.</p>
</div></section>`,
    en: (c) => `${head('Legal', 'Privacy policy', 'How BlockCode AI handles user data.')}
<section class="section"><div class="container prose">
  ${draftNote('en')}
  <h2>LOCAL mode (local installation)</h2>
  <ul>
    <li>Projects, files, history, settings and runs are stored on the user’s computer: in <code>~/.blockcode</code> or <code>BLOCKCODE_DATA_DIR</code>.</li>
    <li>By default the backend listens on <code>127.0.0.1</code> only; data is not sent to the BlockCode developers.</li>
    <li><strong>There is no telemetry</strong> (decision ADR-006): the app sends no usage statistics or crash reports.</li>
  </ul>
  <h2>CLOUD mode (server deployment)</h2>
  <ul>
    <li>User data is stored on the server of whoever deployed BlockCode and is processed under their rules. The BlockCode developers have no access to such a server unless they deployed it themselves.</li>
    <li>Version ${c.cfg.version} has no CLOUD mode; it is being introduced while preparing 2.0.0.</li>
  </ul>
  <h2>AI requests</h2>
  <ul>
    <li>AI is off by default. Until it is enabled, the app does not contact AI providers.</li>
    <li>Once enabled, requests (messages and the selected context: code fragments, files, project details) go to <strong>the provider chosen by the user</strong> and are processed under that provider’s terms. The context is shown before sending; individual files can be excluded.</li>
    <li>The API key is stored as the user chooses: for the session only, encrypted on the server, or encrypted in the browser. Keys never appear in API responses, logs or project exports.</li>
    <li>Sending to another external service (a fallback profile) happens only with the user’s permission.</li>
  </ul>
  <h2>This website</h2>
  <p>The site is static: no trackers, cookies or third-party fonts. The browser stores only the chosen theme (localStorage, key <code>bc-site-theme</code>).</p>
  <h2>Questions</h2>
  <p>Via <a href="${c.link('contacts/')}">repository Issues</a>.</p>
</div></section>`,
  },
};

// ------------------------------------------------------------------ условия использования
const terms: PageDef = {
  path: 'terms/',
  section: 'legal',
  title: { ru: 'Условия использования', en: 'Terms of use' },
  description: { ru: 'Условия использования BlockCode AI 2.0 (черновик).', en: 'BlockCode AI 2.0 terms of use (draft).' },
  body: {
    ru: (c) => `${head('Правовая информация', 'Условия использования', 'Основные условия работы с BlockCode AI 2.0.')}
<section class="section"><div class="container prose">
  ${draftNote('ru')}
  <h2>Статус продукта</h2>
  <p>Версия ${c.cfg.version} — release candidate. Продукт предоставляется «как есть», без гарантий пригодности для конкретной цели. Известные ограничения перечислены в <a href="${c.link('docs/limitations/')}">документации</a>.</p>
  <h2>Лицензия</h2>
  <p>Лицензия продукта владельцем не выбрана. Права на использование, копирование и распространение определяет владелец проекта — см. <a href="${c.link('licenses/')}">«Лицензии»</a>.</p>
  <h2>Ответственность пользователя</h2>
  <ul>
    <li>Не открывайте локальный backend в сеть: в режиме LOCAL нет аутентификации (SECURITY.md).</li>
    <li>Делайте резервные копии каталога данных.</li>
    <li>AI-провайдер выбирается пользователем; запросы к нему выполняются по условиям провайдера и могут быть платными.</li>
    <li>Код, сгенерированный AI или App Builder, проверяйте перед использованием.</li>
  </ul>
  <h2>Развёртывание третьими лицами</h2>
  <p>Если BlockCode развёрнут на сервере другой организацией (режим CLOUD), условия обработки данных на этом сервере определяет она.</p>
</div></section>`,
    en: (c) => `${head('Legal', 'Terms of use', 'Basic terms for using BlockCode AI 2.0.')}
<section class="section"><div class="container prose">
  ${draftNote('en')}
  <h2>Product status</h2>
  <p>Version ${c.cfg.version} is a release candidate. The product is provided “as is”, without warranty of fitness for a particular purpose. Known limitations are listed in the <a href="${c.link('docs/limitations/')}">documentation</a>.</p>
  <h2>License</h2>
  <p>The product license has not been chosen by the owner. Rights to use, copy and distribute are determined by the project owner — see <a href="${c.link('licenses/')}">Licenses</a>.</p>
  <h2>User responsibilities</h2>
  <ul>
    <li>Do not expose the local backend to a network: LOCAL mode has no authentication (SECURITY.md).</li>
    <li>Back up your data directory.</li>
    <li>The AI provider is chosen by the user; requests to it are made under the provider’s terms and may be paid.</li>
    <li>Review code generated by AI or App Builder before using it.</li>
  </ul>
  <h2>Third-party deployments</h2>
  <p>If BlockCode is deployed on a server by another organization (CLOUD mode), that organization sets the data processing terms for that server.</p>
</div></section>`,
  },
};

export const PROJECT_PAGES: PageDef[] = [download, examples, changelog, team, contacts, licenses, privacy, terms];
