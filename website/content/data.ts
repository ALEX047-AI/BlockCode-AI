/** Общие данные страниц: шесть студий (по фактическому продукту 2.0.0-rc.3). */
import type { Lang } from './types.ts';

export interface Studio {
  id: 'blocks' | 'code' | 'map' | 'exec' | 'agents' | 'app';
  slug: string;
  docs: string;
  name: string;
  hotkey: string;
  tagline: Record<Lang, string>;
  intro: Record<Lang, string>;
  points: Record<Lang, string[]>;
  limits: Record<Lang, string[]>;
  alt: Record<Lang, string>;
}

export const STUDIOS: Studio[] = [
  {
    id: 'blocks',
    slug: 'studios/blocks/',
    docs: 'docs/block-studio/',
    name: 'Block Studio',
    hotkey: 'Alt+1',
    tagline: { ru: 'Любой код — блоками, любые блоки — кодом', en: 'Any code as blocks, any blocks as code' },
    intro: {
      ru: 'Собственный редактор блоков. Файл на Python, JavaScript, TypeScript, C, C++, Java, C#, Go или Rust сразу открывается блоками: один блок — одна инструкция, внутри — подсвеченный код. Блоки и код — один и тот же текст файла, поэтому перевод туда и обратно не теряет ни символа.',
      en: 'Our own block editor. A file in Python, JavaScript, TypeScript, C, C++, Java, C#, Go or Rust opens as blocks right away: one block per statement with highlighted code inside. Blocks and code are the same file text, so converting back and forth loses nothing.',
    },
    points: {
      ru: [
        'Десять языков: Python, JavaScript, TypeScript, C, C++, Java, C#, Go, Rust; разбор кода — tree-sitter.',
        'Виды «Блоки», «Блоки и код» (выделенный блок подсвечен в коде) и «Холст» со свободной раскладкой карточек.',
        'Свои блоки: «Сделать блоком…» из выделенного кода, шаблоны с полями, автоузнавание в любом файле, наборы .bcblocks.json.',
        'Набор «ИИ и агенты»: данные, модели, обучение, оценка, языковые модели и схема агента, которая переносится в Agent Studio.',
        'Весь проект блоками: поиск по проекту, переход к определению, переименование во всём файле; проверено на проекте из 220 файлов и 60 тысяч строк.',
      ],
      en: [
        'Ten languages: Python, JavaScript, TypeScript, C, C++, Java, C#, Go, Rust; parsing by tree-sitter.',
        'Views “Blocks”, “Blocks and code” (the selected block is highlighted in code) and “Canvas” with a free card layout.',
        'Custom blocks: “Make a block…” from selected code, templates with fields, automatic recognition in any file, .bcblocks.json packs.',
        'The “AI and agents” pack: data, models, training, evaluation, language models and an agent scheme that moves to Agent Studio.',
        'The whole project as blocks: project search, go to definition, rename in the whole file; tested on a 220-file, 60k-line project.',
      ],
    },
    limits: {
      ru: ['Запуск программы в IDE — только для Python; код на других языках показывается и правится блоками, но не исполняется.'],
      en: ['Running a program in the IDE is Python-only; code in other languages is shown and edited as blocks but not executed.'],
    },
    alt: {
      ru: 'Block Studio: файл демо-проекта блоками, справа — тот же код',
      en: 'Block Studio: a demo project file as blocks, the same code on the right',
    },
  },
  {
    id: 'code',
    slug: 'studios/code/',
    docs: 'docs/code-studio/',
    name: 'Code Studio',
    hotkey: 'Alt+2',
    tagline: { ru: 'Полноценный редактор Python', en: 'A full Python editor' },
    intro: {
      ru: 'Редактор Monaco с деревом файлов, диагностикой анализатора и историей каждого файла. Это основное место правки кода.',
      en: 'The Monaco editor with a file tree, analyzer diagnostics and per-file history. This is the main place to edit code.',
    },
    points: {
      ru: [
        'Подсветка синтаксиса, диагностика анализатора, переход к определению.',
        'Дерево файлов: создать, переименовать, удалить; несохранённые файлы отмечены.',
        'Защита от конфликтов версий: если файл изменился в другом месте, при сохранении можно сравнить и выбрать вариант.',
        'История файла — снимок после каждого сохранения. Строки, внесённые AI, отмечены на полях.',
        'Разделение редактора (Ctrl+\\), форматирование (Shift+Alt+F), сохранить всё (Ctrl+Alt+S).',
      ],
      en: [
        'Syntax highlighting, analyzer diagnostics, go to definition.',
        'File tree: create, rename, delete; unsaved files are marked.',
        'Version conflict protection: if a file changed elsewhere, you can compare and choose on save.',
        'File history with a snapshot after every save. Lines introduced by AI are marked in the gutter.',
        'Split editor (Ctrl+\\), format (Shift+Alt+F), save all (Ctrl+Alt+S).',
      ],
    },
    limits: { ru: [], en: [] },
    alt: { ru: 'Code Studio: дерево файлов демо-проекта и редактор Monaco', en: 'Code Studio: demo project file tree and the Monaco editor' },
  },
  {
    id: 'map',
    slug: 'studios/map/',
    docs: 'docs/architecture-map/',
    name: 'Architecture Map',
    hotkey: 'Alt+3',
    tagline: { ru: 'Структура проекта в виде графа', en: 'The project structure as a graph' },
    intro: {
      ru: 'Граф модулей, классов, функций и связей между ними. Строится из реального кода статическим анализом и дополняется фактическими вызовами после запусков.',
      en: 'A graph of modules, classes, functions and the relations between them. It is built from real code by static analysis and extended with actual calls after runs.',
    },
    points: {
      ru: [
        'Единая модель проекта UPG (схема upg/1.1): 19 типов сущностей, 13 типов связей.',
        'Режимы: обзор проекта, зависимости модулей, связи классов, вызовы функций, исполнение, «код на холсте» (только чтение).',
        'Связи, выведенные эвристикой, помечены как предполагаемые; их можно подтвердить или отклонить.',
        'Если файлы изменились после анализа, карта сообщает, что устарела, и предлагает обновить анализ.',
        'Экспорт графа в JSON; переход от узла к коду, блокам и событиям трассы.',
      ],
      en: [
        'One project model, UPG (schema upg/1.1): 19 entity types, 13 relation types.',
        'Modes: project overview, module dependencies, class relations, function calls, execution, and read-only “code on canvas”.',
        'Heuristic relations are marked as inferred; you can confirm or reject them.',
        'If files changed after the analysis, the map says it is stale and offers to re-run the analysis.',
        'Graph export to JSON; jump from a node to code, blocks and trace events.',
      ],
    },
    limits: {
      ru: ['Статический анализ находит не все вызовы: полнота рёбер CALLS на размеченных проектах — 0,6222. Фактические вызовы добавляются после запуска.'],
      en: ['Static analysis does not find every call: CALLS edge recall on labelled projects is 0.6222. Actual calls are added after a run.'],
    },
    alt: { ru: 'Architecture Map: граф зависимостей модулей демо-проекта calc_engine', en: 'Architecture Map: module dependency graph of the calc_engine demo project' },
  },
  {
    id: 'exec',
    slug: 'studios/exec/',
    docs: 'docs/live-execution/',
    name: 'Live Execution',
    hotkey: 'Alt+4',
    tagline: { ru: 'Видно, как программа выполняется', en: 'See how the program runs' },
    intro: {
      ru: 'Программа выполняется в изолированной песочнице, а каждый шаг записывается: строка, переменные, стек вызовов, вывод и ошибки.',
      en: 'The program runs in an isolated sandbox and every step is recorded: the line, variables, call stack, output and errors.',
    },
    points: {
      ru: [
        'Два режима: запуск с записью (трасса сохраняется) и живой режим (события приходят по мере выполнения, SSE).',
        'Текущая строка, переменные, стек вызовов, вывод программы, traceback.',
        'Воспроизведение по шагам после завершения, переход от события к строке кода и к ошибке.',
        'Остановка запуска; лимиты по умолчанию — 5 секунд, 200 000 шагов, 5000 событий, 65 536 символов вывода (меняются в настройках проекта).',
        'Фактические вызовы из трассы дополняют Architecture Map.',
      ],
      en: [
        'Two modes: recorded runs (the trace is saved) and live mode (events stream in while the program runs, SSE).',
        'Current line, variables, call stack, program output, traceback.',
        'Step-by-step replay after the run, jump from an event to its code line and to the error.',
        'Stopping a run; default limits are 5 seconds, 200,000 steps, 5,000 events, 65,536 output characters (configurable per project).',
        'Actual calls from the trace extend the Architecture Map.',
      ],
    },
    limits: {
      ru: [
        'Пауза живого исполнения не реализована: кнопка отключена и объясняет причину.',
        'Исполняется подмножество Python: импорт только math, random, statistics, string; str.format и format() недоступны; файлы, сеть и системные вызовы недоступны.',
      ],
      en: [
        'Pausing a live run is not implemented: the button is disabled and explains why.',
        'A subset of Python runs: only math, random, statistics, string can be imported; str.format and format() are unavailable; files, network and system calls are unavailable.',
      ],
    },
    alt: { ru: 'Live Execution: записанная трасса демо-проекта, переход к ошибке ZeroDivisionError', en: 'Live Execution: recorded trace of the demo project, jumped to the ZeroDivisionError' },
  },
  {
    id: 'agents',
    slug: 'studios/agents/',
    docs: 'docs/agent-studio/',
    name: 'AI & Agent Studio',
    hotkey: 'Alt+5',
    tagline: { ru: 'Workflow агентов с ограничениями и одобрением человеком', en: 'Agent workflows with limits and human approval' },
    intro: {
      ru: 'Холст, на котором из узлов собирается workflow агента. Каждый запуск ограничен по шагам, времени и обращениям к модели, а опасные шаги требуют одобрения.',
      en: 'A canvas where an agent workflow is assembled from nodes. Every run is limited in steps, time and model calls, and sensitive steps require approval.',
    },
    points: {
      ru: [
        '14 типов узлов: Trigger, Input, Prompt, LLM, Tool, Memory, Condition, Router, Transform, Structured Output, API Request, Restricted Code, Human Approval, Output.',
        'Проверка workflow: известные типы, порты, отсутствие циклов, разрешения на LLM, инструменты, API и код.',
        'Лимиты запуска: 100 шагов, 30 секунд, 5 обращений к модели. Human Approval останавливает запуск до решения пользователя.',
        'Журнал событий, вход и выход каждого узла, история запусков.',
        'Демо-workflows помечены как демо. Узлы, которым нужен AI, без подключённого AI получают статус «заблокировано», а не имитацию ответа.',
      ],
      en: [
        '14 node types: Trigger, Input, Prompt, LLM, Tool, Memory, Condition, Router, Transform, Structured Output, API Request, Restricted Code, Human Approval, Output.',
        'Workflow validation: known types, ports, no cycles, permissions for LLM, tools, APIs and code.',
        'Run limits: 100 steps, 30 seconds, 5 model calls. Human Approval pauses the run until you decide.',
        'Event log, input and output of every node, run history.',
        'Demo workflows are labelled as demo. Nodes that need AI get the “blocked” status without a connected AI instead of a simulated answer.',
      ],
    },
    limits: {
      ru: ['Узел API Request проверяет хост по списку, но не проверяет IP-адрес после DNS-разрешения.'],
      en: ['The API Request node checks the host against a list but does not check the IP address after DNS resolution.'],
    },
    alt: { ru: 'AI & Agent Studio: демо-workflow Structured Text Analysis на холсте', en: 'AI & Agent Studio: the Structured Text Analysis demo workflow on the canvas' },
  },
  {
    id: 'app',
    slug: 'studios/app/',
    docs: 'docs/app-builder/',
    name: 'App Builder',
    hotkey: 'Alt+6',
    tagline: { ru: 'Веб-приложение из модели: UI, API, данные, логика', en: 'A web app from a model: UI, API, data, logic' },
    intro: {
      ru: 'Конструктор веб-приложений: интерфейс, API, база данных и backend-логика описываются моделью, а BlockCode генерирует настоящие исходники.',
      en: 'A web app builder: the interface, API, database and backend logic are described by a model, and BlockCode generates real source code.',
    },
    points: {
      ru: [
        'Дизайнеры: интерфейс (13 типов элементов), API (маршруты, параметры, ошибки), база данных (сущности и поля), backend-логика.',
        'Генерация 14 файлов: FastAPI + SQLite + HTML/CSS/JS, спецификация OpenAPI 3.1.',
        'Preview приложения в защищённой рамке (iframe sandbox, CSP) для настольной, планшетной и мобильной ширины.',
        'Проверки перед экспортом; экспорт архива приложения или запись файлов в проект через changeset.',
        'Демо-шаблон calc_web — веб-калькулятор.',
      ],
      en: [
        'Designers: interface (13 element types), API (routes, parameters, errors), database (entities and fields), backend logic.',
        'Generates 14 files: FastAPI + SQLite + HTML/CSS/JS, plus an OpenAPI 3.1 specification.',
        'App preview in a protected frame (iframe sandbox, CSP) at desktop, tablet and mobile widths.',
        'Pre-export checks; export as an archive or write the files into the project through a changeset.',
        'Demo template calc_web — a web calculator.',
      ],
    },
    limits: {
      ru: ['Экспортированное приложение запускается отдельно в пределах сгенерированного стека (FastAPI + SQLite + HTML/CSS/JS); логика сервисов задаётся ограниченным языком шагов LogicSpec, а не произвольным Python.'],
      en: ['An exported app runs on its own within the generated stack (FastAPI + SQLite + HTML/CSS/JS); service logic uses the restricted LogicSpec step language, not arbitrary Python.'],
    },
    alt: { ru: 'App Builder: интерфейс приложения calc_web, созданного из шаблона', en: 'App Builder: the interface of the calc_web app created from the template' },
  },
];
