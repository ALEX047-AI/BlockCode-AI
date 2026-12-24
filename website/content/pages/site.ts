/** Страницы продукта: главная, о продукте, возможности, студии, демонстрация, архитектура. */
import { STUDIOS, type Studio } from '../data.ts';
import { esc, ext } from '../layout.ts';
import type { Ctx, Lang, PageDef } from '../types.ts';

const studioCards = (c: Ctx) => STUDIOS.map((s) => `
  <article class="card card--link${s.id === 'agents' ? ' card--ai' : ''}">
    <span class="card__stripe stripe--${s.id}" aria-hidden="true"></span>
    <span class="card__kicker">${esc(s.hotkey)}</span>
    <h3>${esc(s.name)}</h3>
    <p>${esc(s.tagline[c.lang])}</p>
    <a class="card__link" href="${c.link(s.slug)}">${c.lang === 'ru' ? 'Подробнее' : 'Learn more'}<span class="sr-only">: ${esc(s.name)}</span></a>
  </article>`).join('');

const rcNote = (c: Ctx) => c.lang === 'ru'
  ? `<div class="note note--warn"><span class="note__title">Версия ${c.cfg.version} — release candidate</span>
     Стабильная версия 2.0.0 не выпущена. Подключение к реальным AI-провайдерам проверено только на имитации HTTP,
     установка на реальной Windows не проверялась. Полный список — в разделе
     <a href="${c.link('docs/limitations/')}">«Известные ограничения»</a>.</div>`
  : `<div class="note note--warn"><span class="note__title">Version ${c.cfg.version} is a release candidate</span>
     The stable 2.0.0 release is not out yet. Real AI providers were tested only against simulated HTTP,
     and installation on a real Windows machine has not been verified. See
     <a href="${c.link('docs/limitations/')}">Known limitations</a> for the full list.</div>`;

// ------------------------------------------------------------------ главная
const home: PageDef = {
  path: '',
  section: 'home',
  title: { ru: 'BlockCode AI 2.0 — среда разработки: код и блоки на десяти языках, архитектура, исполнение', en: 'BlockCode AI 2.0 — a development environment: code and blocks in ten languages, architecture, execution' },
  description: {
    ru: 'BlockCode AI 2.0 — среда разработки от Sukharev Engineering Lab. Код на Python, JavaScript, TypeScript, C++, Java, C#, Go и других языках — блоками и текстом без потерь; карта архитектуры и пошаговое исполнение; AI подключается по желанию.',
    en: 'BlockCode AI 2.0 is a development environment by Sukharev Engineering Lab. Code in Python, JavaScript, TypeScript, C++, Java, C#, Go and more as blocks and as text with no loss; an architecture map and step-by-step execution; AI is optional.',
  },
  body: {
    ru: (c) => `
<section class="hero">
  <div class="container hero__grid">
    <div>
      <p class="eyebrow">Sukharev Engineering Lab · ${c.cfg.version}</p>
      <h1>Одна программа — блоки, код, архитектура и исполнение</h1>
      <p class="lead">BlockCode AI 2.0 — среда разработки, где любой код можно вести блоками: Python, JavaScript,
      TypeScript, C, C++, Java, C#, Go, Rust. Собирайте программу из блоков и своих блоков, правьте код,
      смотрите граф проекта и каждый шаг выполнения. Все представления строятся из одной модели проекта и
      согласованы между собой. AI выключен по умолчанию и ничего не меняет без вашего согласия.</p>
      <div class="btn-row">
        <a class="btn btn--primary" href="${esc(c.cfg.appUrl)}">Открыть IDE</a>
        <a class="btn" href="${c.link('download/')}">Скачать</a>
        <a class="btn btn--ghost" href="${c.link('docs/quickstart/')}">Быстрый старт</a>
      </div>
      <div class="status-row">
        <span class="badge badge--warn">release candidate</span>
        <span class="badge">Python 3.12+</span>
        <span class="badge">RU / EN</span>
        <span class="badge badge--ai">AI — по желанию</span>
      </div>
    </div>
    ${c.shot('blocks', 'Block Studio BlockCode AI: main.py демо-проекта calc_engine в блоках и сгенерированный Python', { eager: true })}
  </div>
</section>
<section class="section">
  <div class="container">
    <div class="section__head">
      <h2>Шесть студий одного проекта</h2>
      <p>Выделите функцию в коде — её увидят карта, блоки и трасса. Команды «Показать в…» открывают тот же объект в другой студии.</p>
    </div>
    <div class="grid">${studioCards(c)}</div>
  </div>
</section>
<section class="section">
  <div class="container grid grid--2">
    <div>
      <h2>Принципы</h2>
      <ul class="list-check">
        <li><strong>Проверяемое отдельно от предполагаемого.</strong> Структура и исполнение вычисляются из кода; связи, выведенные эвристикой, помечены.</li>
        <li><strong>Работает без AI.</strong> Блоки, код, карта, исполнение, агенты без LLM и App Builder доступны без подключения к модели.</li>
        <li><strong>Код выполняется в песочнице</strong> — в отдельном процессе с лимитами, без файлов, сети и системных вызовов.</li>
        <li><strong>Данные — у вас.</strong> В локальной установке проекты хранятся на вашем компьютере; телеметрии нет.</li>
      </ul>
    </div>
    <div class="card card--ai">
      <span class="card__kicker ai-text">AI</span>
      <h3>AI под контролем пользователя</h3>
      <ul class="list-check list-check--ai">
        <li>Свой провайдер: OpenRouter, Mistral, OpenAI, OpenAI-совместимый сервер, Ollama или свой адрес.</li>
        <li>Перед отправкой видно, какой контекст уйдёт модели и куда.</li>
        <li>Предложения AI — только набор изменений (changeset): вы смотрите различия и применяете выбранное.</li>
      </ul>
      <a class="card__link" href="${c.link('docs/ai/')}">Подключение AI</a>
    </div>
  </div>
</section>
<section class="section">
  <div class="container">
    ${rcNote(c)}
    <div class="btn-row">
      <a class="btn" href="${c.link('demo/')}">Пошаговая демонстрация</a>
      <a class="btn btn--ghost" href="${c.link('architecture/')}">Как устроен продукт</a>
    </div>
  </div>
</section>`,
    en: (c) => `
<section class="hero">
  <div class="container hero__grid">
    <div>
      <p class="eyebrow">Sukharev Engineering Lab · ${c.cfg.version}</p>
      <h1>One program — blocks, code, architecture and execution</h1>
      <p class="lead">BlockCode AI 2.0 is a development environment where any code can be worked on as blocks: Python,
      JavaScript, TypeScript, C, C++, Java, C#, Go, Rust. Build a program from blocks and your own blocks, edit the code, explore the project graph and every execution step. All views are built from one project model
      and stay consistent. AI is off by default and changes nothing without your consent.</p>
      <div class="btn-row">
        <a class="btn btn--primary" href="${esc(c.cfg.appUrl)}">Open IDE</a>
        <a class="btn" href="${c.link('download/')}">Download</a>
        <a class="btn btn--ghost" href="${c.link('docs/quickstart/')}">Quick start</a>
      </div>
      <div class="status-row">
        <span class="badge badge--warn">release candidate</span>
        <span class="badge">Python 3.12+</span>
        <span class="badge">RU / EN</span>
        <span class="badge badge--ai">AI — optional</span>
      </div>
    </div>
    ${c.shot('blocks', 'BlockCode AI Block Studio: main.py of the calc_engine demo project as blocks with generated Python (Russian UI)', { eager: true })}
  </div>
</section>
<section class="section">
  <div class="container">
    <div class="section__head">
      <h2>Six studios, one project</h2>
      <p>Select a function in the code and the map, blocks and trace see it too. “Show in…” commands open the same object in another studio.</p>
    </div>
    <div class="grid">${studioCards(c)}</div>
  </div>
</section>
<section class="section">
  <div class="container grid grid--2">
    <div>
      <h2>Principles</h2>
      <ul class="list-check">
        <li><strong>Verified kept apart from inferred.</strong> Structure and execution are computed from code; heuristic relations are labelled.</li>
        <li><strong>Works without AI.</strong> Blocks, code, the map, execution, agents without LLM, and App Builder are available without a model.</li>
        <li><strong>Code runs in a sandbox</strong> — a separate process with limits, no files, network or system calls.</li>
        <li><strong>Your data stays yours.</strong> In a local installation projects are stored on your computer; there is no telemetry.</li>
      </ul>
    </div>
    <div class="card card--ai">
      <span class="card__kicker ai-text">AI</span>
      <h3>AI under the user’s control</h3>
      <ul class="list-check list-check--ai">
        <li>Your provider: OpenRouter, Mistral, OpenAI, an OpenAI-compatible server, Ollama or a custom endpoint.</li>
        <li>Before sending you see what context goes to the model and where.</li>
        <li>AI suggestions are only changesets: you review the diff and apply what you choose.</li>
      </ul>
      <a class="card__link" href="${c.link('docs/ai/')}">Connecting AI</a>
    </div>
  </div>
</section>
<section class="section">
  <div class="container">
    ${rcNote(c)}
    <div class="btn-row">
      <a class="btn" href="${c.link('demo/')}">Step-by-step demo</a>
      <a class="btn btn--ghost" href="${c.link('architecture/')}">How the product works</a>
    </div>
  </div>
</section>`,
  },
};

// ------------------------------------------------------------------ о продукте
const about: PageDef = {
  path: 'about/',
  section: 'about',
  title: { ru: 'О продукте', en: 'About' },
  description: {
    ru: 'Что такое BlockCode AI 2.0, для кого он создан и в каком состоянии находится версия 2.0.0-rc.1.',
    en: 'What BlockCode AI 2.0 is, who it is for and the state of version 2.0.0-rc.1.',
  },
  body: {
    ru: (c) => `
<header class="page-head"><div class="container"><p class="eyebrow">О продукте</p><h1>BlockCode AI 2.0</h1>
<p class="lead">Учебная и инженерная среда для Python, в которой одна и та же программа доступна как блоки, как код,
как карта архитектуры и как пошаговое исполнение.</p></div></header>
<section class="section"><div class="container prose">
  <h2>Зачем</h2>
  <p>Переход от визуального программирования к тексту обычно означает смену инструмента и потерю программы.
  В BlockCode блоки и код — два вида одного файла: блоки генерируют Python, а код можно импортировать в блоки.
  Карта архитектуры и трасса исполнения показывают, как устроена и как работает та же программа.</p>
  <h2>Единая модель проекта</h2>
  <p>Все студии работают с Unified Project Graph (UPG) — графом сущностей проекта (модули, классы, функции, блоки,
  события исполнения, агенты, элементы приложения) и связей между ними. Идентификатор сущности общий для всех
  представлений, поэтому выделение в одной студии видно в остальных.</p>
  <h2>Проверяемое и предполагаемое</h2>
  <p>Структура программы и результаты исполнения вычисляются детерминированно — разбором AST и интерпретатором.
  Связи, найденные эвристикой, помечаются как предполагаемые. Предложения AI никогда не применяются сами: это
  набор изменений, который пользователь проверяет и применяет частично или целиком.</p>
  <h2>Для кого</h2>
  <ul>
    <li>Для учеников и преподавателей — путь от блоков к коду без потери программы.</li>
    <li>Для разработчиков — понимание чужого проекта через карту и трассу.</li>
    <li>Для тех, кто изучает AI-агентов и веб-приложения, — Agent Studio и App Builder с ограничениями и проверками.</li>
  </ul>
  <h2>Состояние версии</h2>
  <dl class="kv">
    <dt>Версия</dt><dd>${c.cfg.version} (release candidate)</dd>
    <dt>Ветка</dt><dd><code>${c.cfg.branch}</code></dd>
    <dt>Разработчик</dt><dd>Sukharev Engineering Lab</dd>
    <dt>Лицензия</dt><dd>не выбрана владельцем — см. <a href="${c.link('licenses/')}">«Лицензии»</a></dd>
  </dl>
  ${rcNote(c)}
  <p><a href="${c.link('features/')}">Возможности</a> · <a href="${c.link('studios/')}">Студии</a> · <a href="${c.link('team/')}">Команда</a></p>
</div></section>`,
    en: (c) => `
<header class="page-head"><div class="container"><p class="eyebrow">About</p><h1>BlockCode AI 2.0</h1>
<p class="lead">A learning and engineering environment for Python where the same program is available as blocks,
as code, as an architecture map and as step-by-step execution.</p></div></header>
<section class="section"><div class="container prose">
  <h2>Why</h2>
  <p>Moving from visual programming to text usually means switching tools and losing the program. In BlockCode,
  blocks and code are two views of one file: blocks generate Python, and code can be imported into blocks. The
  architecture map and the execution trace show how the same program is built and how it runs.</p>
  <h2>One project model</h2>
  <p>All studios work with the Unified Project Graph (UPG) — a graph of project entities (modules, classes,
  functions, blocks, execution events, agents, app elements) and the relations between them. An entity ID is
  shared by all views, so a selection in one studio is visible in the others.</p>
  <h2>Verified and inferred</h2>
  <p>Program structure and execution results are computed deterministically — by AST parsing and the interpreter.
  Relations found by heuristics are marked as inferred. AI suggestions are never applied automatically: they are
  changesets that the user reviews and applies in part or in full.</p>
  <h2>Who it is for</h2>
  <ul>
    <li>Students and teachers — the path from blocks to code without losing the program.</li>
    <li>Developers — understanding an unfamiliar project through the map and the trace.</li>
    <li>Anyone learning about AI agents and web apps — Agent Studio and App Builder with limits and checks.</li>
  </ul>
  <h2>Release state</h2>
  <dl class="kv">
    <dt>Version</dt><dd>${c.cfg.version} (release candidate)</dd>
    <dt>Branch</dt><dd><code>${c.cfg.branch}</code></dd>
    <dt>Developer</dt><dd>Sukharev Engineering Lab</dd>
    <dt>License</dt><dd>not chosen by the owner yet — see <a href="${c.link('licenses/')}">Licenses</a></dd>
  </dl>
  ${rcNote(c)}
  <p><a href="${c.link('features/')}">Features</a> · <a href="${c.link('studios/')}">Studios</a> · <a href="${c.link('team/')}">Team</a></p>
</div></section>`,
  },
};

// ------------------------------------------------------------------ возможности
const FEATURES: Record<Lang, { title: string; items: string[] }[]> = {
  ru: [
    { title: 'Проекты', items: ['Project Hub: 7 шаблонов и демо-проект calc_engine (помечен как демо).', 'Импорт и экспорт .bcproj.zip, импорт JSON-проектов 1.x.', 'Ревизии проекта и восстановление (создаёт новую ревизию, история не стирается), проверка целостности.', 'Первый запуск в 7 шагов: язык, тема, проект, AI (можно пропустить), инструменты.'] },
    { title: 'Студии', items: ['Block Studio, Code Studio, Architecture Map, Live Execution, AI & Agent Studio, App Builder.', 'Переходы «Показать в…» между студиями по общему идентификатору UPG.', 'Палитра команд (Ctrl+K), горячие клавиши, панели перетаскиваются и объединяются во вкладки.'] },
    { title: 'Исполнение', items: ['Ограниченный AST-интерпретатор Python в отдельном процессе.', 'Запись трассы и живой режим, воспроизведение, отмена, лимиты.', 'Детерминированность: 34 из 34 программ дали одинаковый отпечаток трассы в 20 запусках (исследование, эксперимент 6).'] },
    { title: 'AI', items: ['Выключен по умолчанию; до включения приложение не обращается к провайдерам.', '6 типов подключения, профили, назначение моделей 7 функциям, резервный профиль с политикой deny / ask / allow.', 'Три способа хранения ключа: на время сеанса, зашифрованно на сервере, зашифрованно в браузере.', 'Предпросмотр контекста, запрет отправки отдельных файлов, оценка стоимости, журнал подключений.', 'Все изменения от AI — через changeset с поханковым применением и откатом.'] },
    { title: 'Оболочки и доступность', items: ['Настольная, планшетная (768–1023 px) и мобильная (до 768 px) оболочки.', 'Тёмная и светлая темы, русский и английский интерфейс, учёт prefers-reduced-motion.', 'Плотность интерфейса: компактная, стандартная, просторная.'] },
    { title: 'Установка', items: ['Скрипты install / run / test для Linux и Windows, Docker.', 'Настольный пакет PyInstaller для Windows и Linux, установщик Windows (Inno Setup); бинарники не подписаны.', 'Данные — в каталоге ~/.blockcode (или BLOCKCODE_DATA_DIR); backend слушает только 127.0.0.1.'] },
  ],
  en: [
    { title: 'Projects', items: ['Project Hub: 7 templates and the calc_engine demo project (labelled as demo).', 'Import and export of .bcproj.zip, import of 1.x JSON projects.', 'Project revisions and restore (creates a new revision, history is kept), integrity check.', 'First-run setup in 7 steps: language, theme, project, AI (can be skipped), tools.'] },
    { title: 'Studios', items: ['Block Studio, Code Studio, Architecture Map, Live Execution, AI & Agent Studio, App Builder.', '“Show in…” navigation between studios by a shared UPG identifier.', 'Command palette (Ctrl+K), keyboard shortcuts, panels can be dragged and tabbed.'] },
    { title: 'Execution', items: ['A restricted AST interpreter for Python in a separate process.', 'Recorded and live runs, replay, cancellation, limits.', 'Determinism: 34 of 34 programs produced the same trace fingerprint in 20 runs (research, experiment 6).'] },
    { title: 'AI', items: ['Off by default; until enabled the app does not contact any provider.', '6 connection types, profiles, model assignment to 7 features, a fallback profile with a deny / ask / allow policy.', 'Three ways to store a key: for the session only, encrypted on the server, encrypted in the browser.', 'Context preview, per-file “never send”, cost estimate, connection log.', 'Every AI change goes through a changeset with per-hunk apply and rollback.'] },
    { title: 'Shells and accessibility', items: ['Desktop, tablet (768–1023 px) and mobile (below 768 px) shells.', 'Dark and light themes, Russian and English UI, respects prefers-reduced-motion.', 'Interface density: compact, standard, comfortable.'] },
    { title: 'Installation', items: ['install / run / test scripts for Linux and Windows, Docker.', 'PyInstaller desktop package for Windows and Linux, Windows installer (Inno Setup); binaries are not signed.', 'Data lives in ~/.blockcode (or BLOCKCODE_DATA_DIR); the backend listens on 127.0.0.1 only.'] },
  ],
};

const features: PageDef = {
  path: 'features/',
  section: 'features',
  title: { ru: 'Возможности', en: 'Features' },
  description: { ru: 'Возможности BlockCode AI 2.0.0-rc.1: проекты, шесть студий, исполнение, AI, оболочки, установка.', en: 'Features of BlockCode AI 2.0.0-rc.1: projects, six studios, execution, AI, shells, installation.' },
  body: {
    ru: (c) => `
<header class="page-head"><div class="container"><p class="eyebrow">Возможности</p><h1>Что умеет BlockCode AI 2.0</h1>
<p class="lead">Список составлен по фактическому продукту версии ${c.cfg.version}. Ограничения перечислены рядом и в
<a href="${c.link('docs/limitations/')}">отдельном разделе</a>.</p></div></header>
<section class="section"><div class="container"><div class="grid grid--2">${FEATURES.ru.map((g) => `
<article class="card"><h3>${esc(g.title)}</h3><ul class="list-check">${g.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></article>`).join('')}
</div></div></section>
<section class="section"><div class="container">
  <div class="section__head"><h2>Мобильная оболочка</h2><p>Отдельное рабочее пространство с нижней навигацией: проекты, входящие, код, карта, AI. Проверено эмуляцией в браузере, не на реальных устройствах.</p></div>
  <div class="shots-row">${c.shot('hub', 'Мобильная оболочка: список проектов', { mobile: true })}${c.shot('code', 'Мобильная оболочка: код', { mobile: true })}${c.shot('map', 'Мобильная оболочка: карта в виде списка', { mobile: true })}${c.shot('exec', 'Мобильная оболочка: управление исполнением', { mobile: true })}</div>
</div></section>`,
    en: (c) => `
<header class="page-head"><div class="container"><p class="eyebrow">Features</p><h1>What BlockCode AI 2.0 does</h1>
<p class="lead">This list reflects the actual product in version ${c.cfg.version}. Limitations are listed alongside and in a
<a href="${c.link('docs/limitations/')}">dedicated section</a>.</p></div></header>
<section class="section"><div class="container"><div class="grid grid--2">${FEATURES.en.map((g) => `
<article class="card"><h3>${esc(g.title)}</h3><ul class="list-check">${g.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></article>`).join('')}
</div></div></section>
<section class="section"><div class="container">
  <div class="section__head"><h2>Mobile shell</h2><p>A separate workspace with bottom navigation: projects, inbox, code, map, AI. Tested by browser emulation, not on real devices. Screenshots show the Russian UI.</p></div>
  <div class="shots-row">${c.shot('hub', 'Mobile shell: project list', { mobile: true })}${c.shot('code', 'Mobile shell: code', { mobile: true })}${c.shot('map', 'Mobile shell: the map as a list', { mobile: true })}${c.shot('exec', 'Mobile shell: execution controls', { mobile: true })}</div>
</div></section>`,
  },
};

// ------------------------------------------------------------------ студии
const studiosIndex: PageDef = {
  path: 'studios/',
  section: 'studios',
  title: { ru: 'Шесть студий', en: 'Six studios' },
  description: { ru: 'Block Studio, Code Studio, Architecture Map, Live Execution, AI & Agent Studio и App Builder — шесть представлений одного проекта.', en: 'Block Studio, Code Studio, Architecture Map, Live Execution, AI & Agent Studio and App Builder — six views of one project.' },
  body: {
    ru: (c) => `
<header class="page-head"><div class="container"><p class="eyebrow">Студии</p><h1>Шесть студий одного проекта</h1>
<p class="lead">Каждая студия — отдельное представление того же проекта. Переключение — вкладками в шапке IDE или клавишами Alt+1…Alt+6.</p></div></header>
<section class="section"><div class="container"><div class="grid">${studioCards(c)}</div></div></section>`,
    en: (c) => `
<header class="page-head"><div class="container"><p class="eyebrow">Studios</p><h1>Six studios, one project</h1>
<p class="lead">Each studio is a separate view of the same project. Switch with the tabs in the IDE header or with Alt+1…Alt+6.</p></div></header>
<section class="section"><div class="container"><div class="grid">${studioCards(c)}</div></div></section>`,
  },
};

function studioPage(s: Studio, i: number): PageDef {
  const prev = STUDIOS[i - 1];
  const next = STUDIOS[i + 1];
  const body = (lang: Lang) => (c: Ctx) => {
    const L = lang === 'ru'
      ? { kicker: 'Студия', what: 'Что умеет', lim: 'Ограничения версии', docs: 'Документация студии', all: 'Все студии', hot: 'Открыть: ', ui: '' }
      : { kicker: 'Studio', what: 'What it does', lim: 'Limitations in this version', docs: 'Studio documentation', all: 'All studios', hot: 'Open with ', ui: ' Screenshot shows the Russian UI.' };
    const nav = [prev ? `<a href="${c.link(prev.slug)}">← ${esc(prev.name)}</a>` : '', `<a href="${c.link('studios/')}">${L.all}</a>`, next ? `<a href="${c.link(next.slug)}">${esc(next.name)} →</a>` : ''].filter(Boolean).join(' · ');
    return `
<header class="page-head"><div class="container"><p class="eyebrow">${L.kicker} · ${L.hot}<kbd>${esc(s.hotkey)}</kbd></p><h1>${esc(s.name)}</h1>
<p class="lead">${esc(s.intro[lang])}</p></div></header>
<section class="section"><div class="container split">
  <div class="prose">
    <h2>${L.what}</h2>
    <ul>${s.points[lang].map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
    ${s.limits[lang].length ? `<div class="note note--warn"><span class="note__title">${L.lim}</span><ul>${s.limits[lang].map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>` : ''}
    <p><a class="btn btn--sm" href="${c.link(s.docs)}">${L.docs}</a></p>
  </div>
  ${c.shot(s.id, s.alt[lang], { caption: esc(s.alt[lang]) + '.' + L.ui })}
</div></section>
<section class="section"><div class="container"><p>${nav}</p></div></section>`;
  };
  return {
    path: s.slug,
    section: 'studios',
    title: { ru: s.name, en: s.name },
    description: { ru: `${s.name}: ${s.tagline.ru}.`, en: `${s.name}: ${s.tagline.en}.` },
    body: { ru: body('ru'), en: body('en') },
  };
}

// ------------------------------------------------------------------ демонстрация
const TOUR: { shot: string; title: Record<Lang, string>; text: Record<Lang, string> }[] = [
  { shot: 'hub', title: { ru: 'Project Hub', en: 'Project Hub' }, text: { ru: 'Главный экран: проекты, шаблоны, импорт и экспорт. Демо-проект calc_engine помечен как демо. Справа — инспектор проекта со сводкой UPG.', en: 'The home screen: projects, templates, import and export. The calc_engine demo project is labelled as demo. On the right is the project inspector with a UPG summary.' } },
  { shot: 'blocks', title: { ru: 'Блоки', en: 'Blocks' }, text: { ru: 'Файл main.py импортирован в блоки. Справа — Python, который генерируют блоки; неподдерживаемые конструкции сохраняются как блок «Python-код».', en: 'main.py has been imported into blocks. On the right is the Python generated from the blocks; unsupported constructs are kept as a “Python code” block.' } },
  { shot: 'code', title: { ru: 'Код', en: 'Code' }, text: { ru: 'Code Studio — редактор Monaco с деревом файлов и диагностикой. Здесь код правится вручную; блоки сообщат о расхождении.', en: 'Code Studio — the Monaco editor with a file tree and diagnostics. Code is edited by hand here; blocks will report the divergence.' } },
  { shot: 'map', title: { ru: 'Карта архитектуры', en: 'Architecture map' }, text: { ru: 'Граф зависимостей модулей, построенный анализатором из кода проекта. Легенда различает подтверждённые, предполагаемые и динамические связи.', en: 'The module dependency graph built by the analyzer from the project code. The legend distinguishes confirmed, inferred and dynamic relations.' } },
  { shot: 'exec', title: { ru: 'Исполнение', en: 'Execution' }, text: { ru: 'Настоящий записанный запуск демо-программы. Последнее выражение делит на ноль — трасса показывает строку, переменные, стек вызовов и traceback ZeroDivisionError.', en: 'A real recorded run of the demo program. The last expression divides by zero — the trace shows the line, variables, call stack and the ZeroDivisionError traceback.' } },
  { shot: 'agents', title: { ru: 'Агенты', en: 'Agents' }, text: { ru: 'Демо-workflow Structured Text Analysis (помечен как демо): 9 узлов, проверка пройдена. Он выполняется без AI; узлы LLM без подключения получают статус «заблокировано».', en: 'The Structured Text Analysis demo workflow (labelled demo): 9 nodes, validation passed. It runs without AI; LLM nodes without a connection get the “blocked” status.' } },
  { shot: 'app', title: { ru: 'App Builder', en: 'App Builder' }, text: { ru: 'Приложение calc_web, созданное из шаблона: дерево элементов, холст интерфейса, разделы Backend, API, Preview, База данных, Export.', en: 'The calc_web app created from the template: element tree, UI canvas, and the Backend, API, Preview, Database and Export sections.' } },
  { shot: 'aicm', title: { ru: 'AI Connection Manager', en: 'AI Connection Manager' }, text: { ru: 'Окно подключения AI. AI ещё не подключён: видно, куда уйдут данные (внешний сервис), способы хранения ключа и этапы проверки подключения.', en: 'The AI connection window. AI is not connected yet: it shows where data would go (an external service), key storage options and the connection test stages.' } },
];

const demo: PageDef = {
  path: 'demo/',
  section: 'demo',
  title: { ru: 'Демонстрация', en: 'Demo' },
  description: { ru: 'Пошаговый тур по BlockCode AI 2.0 на реальных снимках экрана работающей IDE.', en: 'A step-by-step tour of BlockCode AI 2.0 using real screenshots of the running IDE.' },
  body: {
    ru: (c) => `
<header class="page-head"><div class="container"><p class="eyebrow">Демонстрация</p><h1>Тур по IDE на демо-проекте</h1>
<p class="lead">Восемь шагов по реальным снимкам production-сборки IDE с демо-проектом calc_engine. Это снимки экрана, а не
работающая копия IDE: чтобы попробовать самому, откройте IDE.</p>
<div class="btn-row"><a class="btn btn--primary" href="${esc(c.cfg.appUrl)}">Открыть IDE</a><a class="btn" href="${c.link('docs/quickstart/')}">Как установить</a></div></div></header>
<section class="section"><div class="container">${tour(c, 'ru')}</div></section>`,
    en: (c) => `
<header class="page-head"><div class="container"><p class="eyebrow">Demo</p><h1>A tour of the IDE with the demo project</h1>
<p class="lead">Eight steps through real screenshots of the production IDE build with the calc_engine demo project. These are
screenshots, not a running copy of the IDE (and they show the Russian UI): open the IDE to try it yourself.</p>
<div class="btn-row"><a class="btn btn--primary" href="${esc(c.cfg.appUrl)}">Open IDE</a><a class="btn" href="${c.link('docs/quickstart/')}">How to install</a></div></div></header>
<section class="section"><div class="container">${tour(c, 'en')}</div></section>`,
  },
};

function tour(c: Ctx, lang: Lang): string {
  const L = lang === 'ru'
    ? { prev: 'Назад', next: 'Далее', status: 'Шаг {n} из {total}', dot: 'Шаг {n}', label: 'Тур по IDE', step: 'Шаг' }
    : { prev: 'Previous', next: 'Next', status: 'Step {n} of {total}', dot: 'Step {n}', label: 'IDE tour', step: 'Step' };
  return `<div class="tour" data-tour role="region" aria-label="${L.label}" data-status-format="${L.status}" data-dot-label="${L.dot}">
  <div class="tour__bar">
    <button class="btn btn--sm" type="button" data-tour-prev>${L.prev}</button>
    <div class="tour__dots"></div>
    <button class="btn btn--sm btn--primary" type="button" data-tour-next>${L.next}</button>
    <span class="tour__status" aria-live="polite"></span>
  </div>
  <ol class="tour__steps">${TOUR.map((t, i) => `
    <li class="tour__step"><div><span class="tour__num">${L.step} ${i + 1} / ${TOUR.length}</span><h3>${esc(t.title[lang])}</h3><p>${esc(t.text[lang])}</p></div>
    ${c.shot(t.shot, `${t.title[lang]}: ${t.text[lang]}`)}</li>`).join('')}
  </ol>
</div>`;
}

// ------------------------------------------------------------------ архитектура
function diagram(lang: Lang): string {
  const T = lang === 'ru'
    ? { site: 'Сайт', siteS: 'статический, /', ide: 'IDE (SPA)', ideS: 'React, /app/ или /', api: 'API backend', apiS: 'FastAPI, /api/v2', gw: 'AI Gateway', gwS: 'профили, ключи, политика', exec: 'Исполнение', execS: 'песочница, отдельный процесс', store: 'Хранилище', storeS: 'SQLite: проекты, ревизии', prov: 'AI-провайдер', provS: 'выбирает пользователь', browser: 'БРАУЗЕР', server: 'СЕРВЕР BLOCKCODE', ext: 'ВНЕШНИЙ СЕРВИС', label: 'Схема архитектуры BlockCode AI' }
    : { site: 'Website', siteS: 'static, /', ide: 'IDE (SPA)', ideS: 'React, /app/ or /', api: 'Backend API', apiS: 'FastAPI, /api/v2', gw: 'AI Gateway', gwS: 'profiles, keys, policy', exec: 'Execution', execS: 'sandbox, separate process', store: 'Storage', storeS: 'SQLite: projects, revisions', prov: 'AI provider', provS: 'chosen by the user', browser: 'BROWSER', server: 'BLOCKCODE SERVER', ext: 'EXTERNAL SERVICE', label: 'BlockCode AI architecture diagram' };
  const box = (x: number, y: number, w: number, t: string, s: string, cls = '') =>
    `<rect class="box ${cls}" x="${x}" y="${y}" width="${w}" height="64" rx="8"/><text class="t" x="${x + 16}" y="${y + 27}">${esc(t)}</text><text class="s" x="${x + 16}" y="${y + 48}">${esc(s)}</text>`;
  const arrow = (x1: number, y1: number, x2: number, y2: number, ai = false) =>
    `<path class="edge${ai ? ' edge--ai' : ''}" d="M${x1} ${y1} L${x2} ${y2}" marker-end="url(#${ai ? 'ah-ai' : 'ah'})"/>`;
  return `<svg class="diagram" viewBox="0 0 940 430" role="img" aria-labelledby="arch-title">
<title id="arch-title">${T.label}</title>
<defs>
<marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="arrow" d="M0 0 L10 5 L0 10 z"/></marker>
<marker id="ah-ai" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="arrow arrow--ai" d="M0 0 L10 5 L0 10 z"/></marker>
</defs>
<rect class="box box--zone" x="10" y="10" width="250" height="410" rx="10"/><text class="z" x="26" y="36">${T.browser}</text>
<rect class="box box--zone" x="290" y="10" width="400" height="410" rx="10"/><text class="z" x="306" y="36">${T.server}</text>
<rect class="box box--zone" x="720" y="10" width="210" height="410" rx="10"/><text class="z" x="736" y="36">${T.ext}</text>
${box(30, 70, 210, T.site, T.siteS)}
${box(30, 200, 210, T.ide, T.ideS, 'box--acc')}
${box(320, 200, 200, T.api, T.apiS, 'box--acc')}
${box(320, 70, 200, T.gw, T.gwS, 'box--ai')}
${box(320, 330, 200, T.store, T.storeS)}
${box(545, 280, 135, T.exec, '')}<text class="s" x="561" y="328">${esc(T.execS.split(',')[0])}</text>
${box(735, 70, 180, T.prov, '')}<text class="s" x="751" y="118">${esc(T.provS)}</text>
${arrow(135, 134, 135, 196)}
${arrow(240, 232, 316, 232)}
${arrow(420, 200, 420, 138, true)}
${arrow(520, 102, 731, 102, true)}
${arrow(420, 264, 420, 326)}
${arrow(520, 240, 600, 276)}
</svg>`;
}

const architecture: PageDef = {
  path: 'architecture/',
  section: 'architecture',
  title: { ru: 'Архитектура продукта', en: 'Product architecture' },
  description: { ru: 'Как устроен BlockCode AI 2.0: сайт, IDE, API, AI Gateway, исполнение, хранилище; режимы LOCAL и CLOUD.', en: 'How BlockCode AI 2.0 works: website, IDE, API, AI Gateway, execution, storage; LOCAL and CLOUD modes.' },
  body: {
    ru: (c) => `
<header class="page-head"><div class="container"><p class="eyebrow">Архитектура</p><h1>Как устроен BlockCode AI</h1>
<p class="lead">Браузерный клиент, HTTP API, доменные сервисы и хранилище. Компоненты обмениваются данными через единую
модель проекта UPG и API v2.</p></div></header>
<section class="section"><div class="container">
  <div class="diagram-wrap">${diagram('ru')}</div>
  <p class="faint">Сплошные стрелки — запросы внутри BlockCode; пунктир лавандового цвета — путь AI-запроса к провайдеру, выбранному пользователем.</p>
</div></section>
<section class="section"><div class="container prose">
  <h2>Компоненты</h2>
  <dl>
    <dt>Сайт</dt><dd>Этот статический сайт с Developer Center. Не обращается к API и не собирает данные.</dd>
    <dt>IDE</dt><dd>Одностраничное приложение React + TypeScript: оболочки (настольная, планшетная, мобильная), шесть студий, Project Hub, настройки. Может работать как PWA: статические файлы кешируются, данные — нет.</dd>
    <dt>API</dt><dd>FastAPI, базовый путь <code>/api/v2</code>, совместимые маршруты <code>/api/health</code>, <code>/api/analyze</code>, <code>/api/execute</code>. Защита входа: проверка Host, Origin изменяющих запросов, лимит размера тела.</dd>
    <dt>AI Gateway</dt><dd>Единственная точка обращения к моделям: профили, ключи, сетевая политика (запрет частных сетей и адресов метаданных), назначение функций, резерв, журнал. Изменения файлов от AI — только через changeset.</dd>
    <dt>Исполнение</dt><dd>Ограниченный AST-интерпретатор в отдельном процессе с лимитами времени, шагов и памяти; без файлов, сети и системных вызовов.</dd>
    <dt>Хранилище</dt><dd>SQLite: проекты, файлы и их снимки, ревизии, блоки, графы UPG, запуски, workflows, модели приложений, changesets, настройки, профили AI.</dd>
  </dl>
  <h2>Размещение на одном домене</h2>
  <p>Адреса задаются конфигурацией сборки. Рекомендуемая схема: сайт — <code>/</code>, IDE — <code>/app/</code>, API — <code>/api/</code>.
  В локальной установке backend раздаёт IDE по <code>/</code> и этот сайт по <code>/site/</code>.</p>
  <h2>Режимы LOCAL и CLOUD</h2>
  <div class="table-wrap"><table>
    <thead><tr><th>Режим</th><th>Пользователи</th><th>Где данные</th><th>Состояние</th></tr></thead>
    <tbody>
      <tr><td><strong>LOCAL</strong> (по умолчанию)</td><td>Один неявный пользователь, без входа</td><td>На компьютере пользователя: <code>~/.blockcode</code> или <code>BLOCKCODE_DATA_DIR</code></td><td>Есть в ${c.cfg.version}</td></tr>
      <tr><td><strong>CLOUD</strong> (<code>BLOCKCODE_MODE=cloud</code>)</td><td>Вход обязателен; проверки доступа на сервере</td><td>На сервере стороны, которая развернула BlockCode</td><td>В ${c.cfg.version} отсутствует; вводится в цикле подготовки 2.0.0. Состояние — в документации репозитория</td></tr>
    </tbody>
  </table></div>
  <p>Подробнее — <a href="${c.link('docs/api/')}">API</a>, <a href="${c.link('docs/requirements/')}">системные требования</a>, ${ext('ru', c.cfg.repoFile('ARCHITECTURE.md'), 'ARCHITECTURE.md в репозитории')}.</p>
</div></section>`,
    en: (c) => `
<header class="page-head"><div class="container"><p class="eyebrow">Architecture</p><h1>How BlockCode AI works</h1>
<p class="lead">A browser client, an HTTP API, domain services and storage. Components exchange data through the shared
UPG project model and API v2.</p></div></header>
<section class="section"><div class="container">
  <div class="diagram-wrap">${diagram('en')}</div>
  <p class="faint">Solid arrows are requests inside BlockCode; the dashed lavender path is an AI request to the provider chosen by the user.</p>
</div></section>
<section class="section"><div class="container prose">
  <h2>Components</h2>
  <dl>
    <dt>Website</dt><dd>This static site with the Developer Center. It does not call the API and collects no data.</dd>
    <dt>IDE</dt><dd>A React + TypeScript single-page app: desktop, tablet and mobile shells, six studios, Project Hub, settings. It can work as a PWA: static files are cached, data is not.</dd>
    <dt>API</dt><dd>FastAPI, base path <code>/api/v2</code>, compatible routes <code>/api/health</code>, <code>/api/analyze</code>, <code>/api/execute</code>. Input protection: Host check, Origin check for state-changing requests, body size limit.</dd>
    <dt>AI Gateway</dt><dd>The only path to models: profiles, keys, network policy (private networks and metadata addresses are blocked), feature assignment, fallback, log. File changes from AI go only through changesets.</dd>
    <dt>Execution</dt><dd>A restricted AST interpreter in a separate process with time, step and memory limits; no files, network or system calls.</dd>
    <dt>Storage</dt><dd>SQLite: projects, files and snapshots, revisions, blocks, UPG graphs, runs, workflows, app models, changesets, settings, AI profiles.</dd>
  </dl>
  <h2>Single-domain layout</h2>
  <p>Addresses come from the build configuration. The recommended layout is: website at <code>/</code>, IDE at <code>/app/</code>, API at <code>/api/</code>.
  In a local installation the backend serves the IDE at <code>/</code> and this site at <code>/site/</code>.</p>
  <h2>LOCAL and CLOUD modes</h2>
  <div class="table-wrap"><table>
    <thead><tr><th>Mode</th><th>Users</th><th>Where data lives</th><th>State</th></tr></thead>
    <tbody>
      <tr><td><strong>LOCAL</strong> (default)</td><td>One implicit user, no sign-in</td><td>On the user’s computer: <code>~/.blockcode</code> or <code>BLOCKCODE_DATA_DIR</code></td><td>Available in ${c.cfg.version}</td></tr>
      <tr><td><strong>CLOUD</strong> (<code>BLOCKCODE_MODE=cloud</code>)</td><td>Sign-in required; access checks on the server</td><td>On the server of whoever deployed BlockCode</td><td>Not in ${c.cfg.version}; being introduced while preparing 2.0.0. See the repository documentation for its state</td></tr>
    </tbody>
  </table></div>
  <p>More: <a href="${c.link('docs/api/')}">API</a>, <a href="${c.link('docs/requirements/')}">system requirements</a>, ${ext('en', c.cfg.repoFile('ARCHITECTURE.md'), 'ARCHITECTURE.md in the repository')}.</p>
</div></section>`,
  },
};

export const SITE_PAGES: PageDef[] = [home, about, features, studiosIndex, ...STUDIOS.map(studioPage), demo, architecture];
