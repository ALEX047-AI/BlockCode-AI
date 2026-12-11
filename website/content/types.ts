/** Модель страниц сайта: каждая страница существует на двух языках (ru — корень, en — /en/). */
import type { SiteConfig } from './config.ts';

export type Lang = 'ru' | 'en';
export const LANGS: readonly Lang[] = ['ru', 'en'];

/** Описание снимка экрана из public/screens/index.json (пишет scripts/capture-screens.mjs). */
export interface ScreenInfo {
  file: string;
  width: number;
  height: number;
}

export interface Ctx {
  lang: Lang;
  cfg: SiteConfig;
  /** Относительная ссылка на страницу сайта того же языка: path — каталог страницы ('' | 'about/' | 'docs/api/'). */
  link: (path: string, hash?: string) => string;
  /** Относительная ссылка на файл из public/ (например, 'screens/hub-dark-desktop.webp'). */
  asset: (path: string) => string;
  /** Снимок экрана IDE в двух темах (светлая/тёмная показывается по теме сайта). */
  shot: (name: string, alt: string, opts?: { mobile?: boolean; caption?: string; eager?: boolean }) => string;
}

export type Section = 'home' | 'about' | 'features' | 'studios' | 'demo' | 'architecture' | 'docs' | 'download'
  | 'examples' | 'changelog' | 'team' | 'contacts' | 'legal';

export interface PageDef {
  /** Каталог страницы без языкового префикса: '' — главная, 'about/' и т. д. */
  path: string;
  section: Section;
  /** Страница раздела документации (рисуется с боковым меню Developer Center). */
  docs?: boolean;
  title: Record<Lang, string>;
  description: Record<Lang, string>;
  body: Record<Lang, (c: Ctx) => string>;
}
