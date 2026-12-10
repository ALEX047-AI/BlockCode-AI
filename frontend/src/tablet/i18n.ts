/** Строки Tablet Workspace: пространство имён bctablet (addResourceBundle), RU — основной. */
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { i18n } from '../i18n';

export const TABLET_NS = 'bctablet';

export const tabletRu = {
  home: 'Проекты',
  palette: 'Команды и поиск (Ctrl K)',
  settings: 'Настройки',
  studios: 'Студии',
  studio: { blocks: 'Блоки', code: 'Код', map: 'Карта', exec: 'Исполнение', agents: 'Агенты', app: 'Приложение' },
  tree: 'Проект',
  workspace: 'Рабочая область',
  sidePanel: 'AI и инспектор',
  side: { ai: 'AI', inspector: 'Инспектор', inbox: 'Входящие' },
  collapseTree: 'Свернуть дерево (Ctrl B)',
  collapseSide: 'Свернуть панель (Ctrl Alt B)',
  showTree: 'Показать дерево (Ctrl B)',
  showSide: 'Показать AI и инспектор (Ctrl Alt B)',
  inspectorSheet: 'Лист-инспектор',
  expandSheet: 'Развернуть лист (Ctrl J)',
  collapseSheet: 'Свернуть лист (Ctrl J)',
  notFound: 'Проект не найден',
  toHub: 'К проектам',
  panelMissing: 'Панель недоступна',
};

export const tabletEn: typeof tabletRu = {
  home: 'Projects',
  palette: 'Commands and search (Ctrl K)',
  settings: 'Settings',
  studios: 'Studios',
  studio: { blocks: 'Blocks', code: 'Code', map: 'Map', exec: 'Execution', agents: 'Agents', app: 'App' },
  tree: 'Project',
  workspace: 'Workspace',
  sidePanel: 'AI and inspector',
  side: { ai: 'AI', inspector: 'Inspector', inbox: 'Inbox' },
  collapseTree: 'Collapse tree (Ctrl B)',
  collapseSide: 'Collapse panel (Ctrl Alt B)',
  showTree: 'Show tree (Ctrl B)',
  showSide: 'Show AI and inspector (Ctrl Alt B)',
  inspectorSheet: 'Inspector sheet',
  expandSheet: 'Expand sheet (Ctrl J)',
  collapseSheet: 'Collapse sheet (Ctrl J)',
  notFound: 'Project not found',
  toHub: 'To projects',
  panelMissing: 'Panel unavailable',
};

let added = false;

export function ensureTabletI18n(): void {
  if (added) return;
  const add = () => {
    if (added) return;
    added = true;
    i18n.addResourceBundle('ru', TABLET_NS, tabletRu, true, true);
    i18n.addResourceBundle('en', TABLET_NS, tabletEn, true, true);
  };
  if (i18n.isInitialized) add();
  else i18n.on('initialized', add);
}

ensureTabletI18n();

export function useTt(): (key: string, opts?: Record<string, unknown>) => string {
  const { t, i18n: inst } = useTranslation();
  ensureTabletI18n();
  const lang = inst.language;
  return useCallback(
    (key: string, opts?: Record<string, unknown>) => (t as unknown as (k: string, o: Record<string, unknown>) => string)(key, { ...opts, ns: TABLET_NS, lng: lang }),
    [t, lang],
  );
}
