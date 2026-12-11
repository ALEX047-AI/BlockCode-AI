/** Строки оболочки сайта (шапка, подвал, меню документации) на двух языках. */
import type { Lang, Section } from './types.ts';

export const UI = {
  ru: {
    skip: 'Перейти к содержанию',
    brandSub: 'Sukharev Engineering Lab',
    mainNav: 'Основное меню',
    menu: 'Меню',
    openIde: 'Открыть IDE',
    themeToLight: 'Включить светлую тему',
    themeToDark: 'Включить тёмную тему',
    theme: 'Тема',
    langName: 'English',
    langLabel: 'Switch to English',
    docsNav: 'Разделы документации',
    docsMenu: 'Разделы Developer Center',
    footerProduct: 'Продукт',
    footerDocs: 'Документация',
    footerProject: 'Проект',
    footerLegal: 'Правовая информация',
    footerNote: 'Версия {v} — release candidate. Сайт описывает фактическое состояние продукта; ограничения перечислены в документации.',
    repo: 'Репозиторий на GitHub',
    external: '(внешняя ссылка)',
    newTab: '(откроется в новой вкладке)',
    notFoundTitle: 'Страница не найдена',
  },
  en: {
    skip: 'Skip to content',
    brandSub: 'Sukharev Engineering Lab',
    mainNav: 'Main menu',
    menu: 'Menu',
    openIde: 'Open IDE',
    themeToLight: 'Switch to light theme',
    themeToDark: 'Switch to dark theme',
    theme: 'Theme',
    langName: 'Русский',
    langLabel: 'Перейти на русский',
    docsNav: 'Documentation sections',
    docsMenu: 'Developer Center sections',
    footerProduct: 'Product',
    footerDocs: 'Documentation',
    footerProject: 'Project',
    footerLegal: 'Legal',
    footerNote: 'Version {v} is a release candidate. This site describes the product as it actually is; limitations are listed in the documentation.',
    repo: 'GitHub repository',
    external: '(external link)',
    newTab: '(opens in a new tab)',
    notFoundTitle: 'Page not found',
  },
} as const satisfies Record<Lang, Record<string, string>>;

export interface NavItem {
  path: string;
  section: Section;
  label: Record<Lang, string>;
}

/** Основное меню шапки. */
export const MAIN_NAV: NavItem[] = [
  { path: 'about/', section: 'about', label: { ru: 'О продукте', en: 'About' } },
  { path: 'features/', section: 'features', label: { ru: 'Возможности', en: 'Features' } },
  { path: 'studios/', section: 'studios', label: { ru: 'Студии', en: 'Studios' } },
  { path: 'demo/', section: 'demo', label: { ru: 'Демонстрация', en: 'Demo' } },
  { path: 'architecture/', section: 'architecture', label: { ru: 'Архитектура', en: 'Architecture' } },
  { path: 'docs/', section: 'docs', label: { ru: 'Документация', en: 'Docs' } },
  { path: 'download/', section: 'download', label: { ru: 'Скачать', en: 'Download' } },
];

/** Меню Developer Center (порядок — порядок чтения). */
export const DOCS_NAV: { group: Record<Lang, string>; items: { path: string; label: Record<Lang, string> }[] }[] = [
  {
    group: { ru: 'Начало работы', en: 'Getting started' },
    items: [
      { path: 'docs/', label: { ru: 'Обзор Developer Center', en: 'Developer Center overview' } },
      { path: 'docs/quickstart/', label: { ru: 'Быстрый старт', en: 'Quick start' } },
      { path: 'docs/user-guide/', label: { ru: 'Руководство пользователя', en: 'User guide' } },
      { path: 'docs/requirements/', label: { ru: 'Системные требования', en: 'System requirements' } },
    ],
  },
  {
    group: { ru: 'Студии', en: 'Studios' },
    items: [
      { path: 'docs/block-studio/', label: { ru: 'Block Studio', en: 'Block Studio' } },
      { path: 'docs/code-studio/', label: { ru: 'Code Studio', en: 'Code Studio' } },
      { path: 'docs/architecture-map/', label: { ru: 'Architecture Map', en: 'Architecture Map' } },
      { path: 'docs/live-execution/', label: { ru: 'Live Execution', en: 'Live Execution' } },
      { path: 'docs/agent-studio/', label: { ru: 'AI & Agent Studio', en: 'AI & Agent Studio' } },
      { path: 'docs/app-builder/', label: { ru: 'App Builder', en: 'App Builder' } },
    ],
  },
  {
    group: { ru: 'AI', en: 'AI' },
    items: [{ path: 'docs/ai/', label: { ru: 'Подключение AI', en: 'Connecting AI' } }],
  },
  {
    group: { ru: 'Справочник', en: 'Reference' },
    items: [
      { path: 'docs/project-format/', label: { ru: 'Формат проекта', en: 'Project format' } },
      { path: 'docs/api/', label: { ru: 'API', en: 'API' } },
      { path: 'docs/hotkeys/', label: { ru: 'Горячие клавиши', en: 'Keyboard shortcuts' } },
      { path: 'docs/examples/', label: { ru: 'Примеры', en: 'Examples' } },
      { path: 'docs/troubleshooting/', label: { ru: 'Диагностика', en: 'Troubleshooting' } },
      { path: 'docs/limitations/', label: { ru: 'Известные ограничения', en: 'Known limitations' } },
    ],
  },
];

/** Подвал: группы ссылок. */
export const FOOTER: { title: 'footerProduct' | 'footerDocs' | 'footerProject' | 'footerLegal'; items: { path: string; label: Record<Lang, string> }[] }[] = [
  {
    title: 'footerProduct',
    items: [
      { path: 'about/', label: { ru: 'О продукте', en: 'About' } },
      { path: 'features/', label: { ru: 'Возможности', en: 'Features' } },
      { path: 'studios/', label: { ru: 'Студии', en: 'Studios' } },
      { path: 'demo/', label: { ru: 'Демонстрация', en: 'Demo' } },
      { path: 'architecture/', label: { ru: 'Архитектура', en: 'Architecture' } },
      { path: 'examples/', label: { ru: 'Примеры проектов', en: 'Example projects' } },
    ],
  },
  {
    title: 'footerDocs',
    items: [
      { path: 'docs/', label: { ru: 'Developer Center', en: 'Developer Center' } },
      { path: 'docs/quickstart/', label: { ru: 'Быстрый старт', en: 'Quick start' } },
      { path: 'docs/api/', label: { ru: 'API', en: 'API' } },
      { path: 'docs/limitations/', label: { ru: 'Ограничения', en: 'Limitations' } },
      { path: 'download/', label: { ru: 'Скачать', en: 'Download' } },
    ],
  },
  {
    title: 'footerProject',
    items: [
      { path: 'changelog/', label: { ru: 'История версий', en: 'Release history' } },
      { path: 'team/', label: { ru: 'Команда', en: 'Team' } },
      { path: 'contacts/', label: { ru: 'Контакты', en: 'Contacts' } },
    ],
  },
  {
    title: 'footerLegal',
    items: [
      { path: 'licenses/', label: { ru: 'Лицензии', en: 'Licenses' } },
      { path: 'privacy/', label: { ru: 'Конфиденциальность', en: 'Privacy' } },
      { path: 'terms/', label: { ru: 'Условия использования', en: 'Terms of use' } },
    ],
  },
];
