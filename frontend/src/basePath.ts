/**
 * Базовый путь IDE (VITE_BASE при сборке → vite `base` → import.meta.env.BASE_URL).
 * По умолчанию `/`. При размещении на одном домене с сайтом: сайт `/`, IDE `/app/`, API `/api/`.
 * Маршрутизатор получает basename; пути window.location приводятся к пути внутри приложения.
 */

import { normalizeBase } from './normalizeBase';

export { normalizeBase };

export const BASE_URL: string = normalizeBase(import.meta.env.BASE_URL);

/** basename для react-router: undefined для корня, иначе «/app». */
export function routerBasename(base: string = BASE_URL): string | undefined {
  return base === '/' ? undefined : base.replace(/\/$/, '');
}

/** Путь внутри приложения: «/app/p/x/code» → «/p/x/code» (при base «/app/»). */
export function stripBase(pathname: string, base: string = BASE_URL): string {
  if (base === '/') return pathname;
  const prefix = base.replace(/\/$/, '');
  if (pathname === prefix) return '/';
  return pathname.startsWith(base) ? pathname.slice(prefix.length) : pathname;
}

/** Текущий путь внутри приложения (без basename). */
export function appPathname(): string {
  return stripBase(window.location.pathname);
}

/** Адрес файла из public/ с учётом базового пути («blockly-media/» → «/app/blockly-media/»). */
export function publicUrl(path: string, base: string = BASE_URL): string {
  return base + path.replace(/^\/+/, '');
}

/** Адрес Developer Center (VITE_DOCS_URL), по умолчанию — сайт, встроенный в backend: /site/docs/. */
export const DOCS_URL: string = ((import.meta.env.VITE_DOCS_URL as string | undefined) ?? '').trim() || '/site/docs/';

/**
 * Адрес документации для языка интерфейса. Английская версия сайта лежит под /en/:
 * «/site/docs/» → «/site/en/docs/». Явный VITE_DOCS_URL_EN имеет приоритет.
 */
export function docsUrl(lang: string, ru: string = DOCS_URL, enOverride?: string): string {
  if (lang !== 'en') return ru;
  const explicit = (enOverride ?? (import.meta.env.VITE_DOCS_URL_EN as string | undefined) ?? '').trim();
  if (explicit) return explicit;
  return /\/docs\/?$/.test(ru) ? ru.replace(/docs\/?$/, 'en/docs/') : ru;
}

/** Открыть Developer Center в новой вкладке (без доступа новой вкладки к окну IDE). */
export function openDocs(lang: string): void {
  window.open(docsUrl(lang), '_blank', 'noopener,noreferrer');
}
