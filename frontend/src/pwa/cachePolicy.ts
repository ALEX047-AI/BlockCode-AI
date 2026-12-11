/**
 * Политика кеширования service worker IDE (используется только в sw.ts и тестах).
 *
 * Кешируются ТОЛЬКО статические файлы сборки: хешированные ассеты (`assets/*-<hash>.*`: JS, CSS, шрифты,
 * изображения), иконки и manifest, offline-страница, медиа Blockly. НИКОГДА не кешируются: `/api/*`,
 * запросы не GET, запросы к другим источникам, ответы с `Cache-Control: no-store|private`,
 * ответы со статусом ≠ 200 и непрозрачные (`opaque`) ответы, а также HTML (кроме offline.html).
 */

export interface RequestLike {
  url: string;
  method: string;
  mode?: string;
}

export interface ResponseLike {
  status: number;
  type: string;
  headers: { get(name: string): string | null };
}

export interface PolicyContext {
  /** Источник приложения (location.origin service worker). */
  origin: string;
  /** Базовый путь IDE, например «/» или «/app/». */
  base: string;
  /** Префиксы путей, навигацию по которым SW не обрабатывает (API, встроенный сайт). */
  excludedPrefixes?: readonly string[];
}

export const OFFLINE_PAGE = 'offline.html';
export const MANIFEST_FILE = 'manifest.webmanifest';
export const DEFAULT_EXCLUDED: readonly string[] = ['/api/', '/site/'];

/** Хешированный файл сборки Vite: assets/<имя>-<хеш 8+ символов>.<расширение>. */
const HASHED_ASSET = /^assets\/[^/]+-[A-Za-z0-9_-]{8,}\.(?:js|mjs|css|woff2?|ttf|otf|svg|png|webp|jpe?g|gif|wasm|json)$/;
const STATIC_FILES = new Set([OFFLINE_PAGE, MANIFEST_FILE, 'favicon.svg']);
const STATIC_DIRS = /^(?:icons\/[\w.-]+\.(?:png|svg)|blockly-media\/[\w.-]+\.(?:png|svg|gif|cur|mp3|ogg|wav))$/;

/** Путь API? Проверяется по абсолютному пути независимо от базового пути IDE. */
export function isApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/') || /\/api\/v\d+\//.test(pathname);
}

/** Путь файла относительно базового пути IDE или null, если файл вне приложения. */
export function relativeToBase(pathname: string, base: string): string | null {
  if (!pathname.startsWith(base)) return null;
  return pathname.slice(base.length);
}

/** Можно ли отвечать на запрос из кеша и класть его ответ в кеш. */
export function shouldCacheRequest(req: RequestLike, ctx: PolicyContext): boolean {
  if (req.method.toUpperCase() !== 'GET') return false;
  if (req.mode === 'navigate') return false;
  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    return false;
  }
  if (url.origin !== ctx.origin) return false;
  if (url.search) return false; // статические файлы сборки запрашиваются без параметров
  if (isApiPath(url.pathname)) return false;
  const rel = relativeToBase(url.pathname, ctx.base);
  if (rel === null) return false;
  return HASHED_ASSET.test(rel) || STATIC_FILES.has(rel) || STATIC_DIRS.test(rel);
}

/** Можно ли сохранить ответ: только полный успешный ответ своего источника без запрета кеширования. */
export function shouldStoreResponse(res: ResponseLike): boolean {
  if (res.status !== 200 || res.type !== 'basic') return false;
  const cc = (res.headers.get('cache-control') ?? '').toLowerCase();
  if (/\b(no-store|private)\b/.test(cc)) return false;
  if (res.headers.get('set-cookie')) return false;
  const vary = (res.headers.get('vary') ?? '').toLowerCase();
  if (vary.includes('cookie') || vary.includes('authorization')) return false;
  return true;
}

/** Обрабатывает ли SW навигацию (для подмены offline-страницей при отсутствии сети). */
export function isAppNavigation(urlString: string, ctx: PolicyContext): boolean {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    return false;
  }
  if (url.origin !== ctx.origin) return false;
  if (isApiPath(url.pathname)) return false;
  if (relativeToBase(url.pathname, ctx.base) === null && url.pathname !== ctx.base.replace(/\/$/, '')) return false;
  const excluded = ctx.excludedPrefixes ?? DEFAULT_EXCLUDED;
  return !excluded.some((p) => url.pathname === p.replace(/\/$/, '') || url.pathname.startsWith(p));
}

/** Список файлов для предварительного кеша (из списка файлов сборки). */
export function precacheList(buildFiles: readonly string[]): string[] {
  return buildFiles.filter((f) => STATIC_FILES.has(f) || /^icons\/[\w.-]+\.(?:png|svg)$/.test(f)).sort();
}

/** Имя кеша версии сборки; старые кеши с тем же префиксом удаляются при активации. */
export const CACHE_PREFIX = 'bc-ide-static-';
export function cacheName(version: string): string {
  return CACHE_PREFIX + version;
}
export function isStaleCache(name: string, current: string): boolean {
  return name.startsWith(CACHE_PREFIX) && name !== current;
}
