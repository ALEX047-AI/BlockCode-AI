/**
 * Service worker IDE. Собирается плагином pwa (vite.config.ts → pwaPlugin.ts) в `sw.js` в корне сборки;
 * версия и список предварительного кеша подставляются при сборке.
 *
 * Что делает:
 *  - кеширует только статические файлы сборки по правилам cachePolicy.ts (cache-first);
 *  - /api/*, приватные ответы и пользовательские данные НЕ кеширует и не перехватывает;
 *  - навигация — всегда из сети; если сети нет — offline-страница (offline.html);
 *  - новая версия ждёт решения пользователя: активируется по сообщению SKIP_WAITING.
 */
import {
  cacheName,
  isAppNavigation,
  isStaleCache,
  OFFLINE_PAGE,
  shouldCacheRequest,
  shouldStoreResponse,
  type PolicyContext,
} from './cachePolicy';

// Минимальные типы Service Worker API (в lib DOM их нет, а lib WebWorker конфликтует с DOM).
interface ExtendableEventLike extends Event {
  waitUntil(p: Promise<unknown>): void;
}
interface FetchEventLike extends ExtendableEventLike {
  request: Request;
  respondWith(r: Response | Promise<Response>): void;
}
interface SwScope {
  location: Location;
  registration: { scope: string };
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  addEventListener(type: 'install' | 'activate', fn: (e: ExtendableEventLike) => void): void;
  addEventListener(type: 'fetch', fn: (e: FetchEventLike) => void): void;
  addEventListener(type: 'message', fn: (e: MessageEvent) => void): void;
}

const sw = self as unknown as SwScope;
const VERSION = '__BC_SW_VERSION__';
const PRECACHE = JSON.parse('__BC_PRECACHE__') as string[];
const EXCLUDED = JSON.parse('__BC_SW_EXCLUDED__') as string[];
const CACHE = cacheName(VERSION);
const BASE = new URL(sw.registration.scope).pathname;
const ctx: PolicyContext = { origin: sw.location.origin, base: BASE, excludedPrefixes: EXCLUDED };

sw.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE.map((p) => BASE + p))));
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => isStaleCache(n, CACHE)).map((n) => caches.delete(n))))
      .then(() => sw.clients.claim()),
  );
});

sw.addEventListener('message', (event) => {
  const data = event.data as { type?: string } | null;
  if (data?.type === 'SKIP_WAITING') void sw.skipWaiting();
});

async function cacheFirst(req: Request): Promise<Response> {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (shouldStoreResponse(res)) await cache.put(req, res.clone());
  return res;
}

async function networkOrOffline(req: Request): Promise<Response> {
  try {
    return await fetch(req);
  } catch {
    const offline = await caches.match(BASE + OFFLINE_PAGE);
    return offline ?? Response.error();
  }
}

sw.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.mode === 'navigate') {
    if (req.method === 'GET' && isAppNavigation(req.url, ctx)) event.respondWith(networkOrOffline(req));
    return;
  }
  // Всё, что не прошло фильтр (в том числе /api/*), идёт в сеть без участия SW.
  if (!shouldCacheRequest({ url: req.url, method: req.method, mode: req.mode }, ctx)) return;
  event.respondWith(cacheFirst(req));
});
